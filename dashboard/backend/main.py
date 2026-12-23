from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, StreamingResponse, JSONResponse

from .factors import clear_factor_cache, discover_factors, get_factor_detail
from .schemas import (
    EventStudyRequest,
    FactorDetail,
    FactorSummary,
    RunCreated,
    RunRequest,
    RunState,
)


def _manager():
    from .runs import manager

    return manager


def _eventstudy():
    from .eventstudy_dashboard import discover_event_files, run_event_study

    return discover_event_files, run_event_study


def _allocation():
    from . import allocation

    return allocation


@asynccontextmanager
async def lifespan(app):
    from . import runs
    if runs.manager.charts.closed:
        runs.manager = runs.RunManager()
    yield
    runs.manager.close()


app = FastAPI(title="betalens dashboard", version="3.0.0", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/allocation/configs")
def allocation_configs():
    return _allocation().configs()


@app.post("/api/allocation/runs")
def create_allocation_run(payload: dict):
    try:
        return _allocation().create(str(payload.get("config", ""))).state()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/allocation/runs/{run_id}")
def allocation_run_state(run_id: str):
    try:
        return _allocation().get(run_id).state()
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="allocation run not found") from exc


@app.get("/api/allocation/runs/{run_id}/summary")
def allocation_run_summary(run_id: str):
    try:
        return _allocation().summary(run_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="allocation run not found") from exc


@app.get("/api/factors", response_model=list[FactorSummary])
def list_factors(refresh: bool = False):
    if refresh:
        clear_factor_cache()
    return list(discover_factors())


@app.get("/api/eventstudy/files")
def eventstudy_files():
    discover_event_files, _run_event_study = _eventstudy()
    return discover_event_files()


@app.post("/api/eventstudy/run")
def eventstudy_run(request: EventStudyRequest):
    _discover_event_files, run_event_study = _eventstudy()
    try:
        return run_event_study(request.model_dump())
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/factors/{factor_class}/{name}", response_model=FactorDetail)
def factor_detail(factor_class: str, name: str):
    try:
        return get_factor_detail(factor_class, name)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/runs", response_model=RunCreated)
def create_run(request: RunRequest):
    try:
        run = _manager().create(request)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return RunCreated(run_id=run.run_id)


@app.delete("/api/runs")
def clear_runs():
    return _manager().clear()


@app.get("/api/runs/{run_id}", response_model=RunState)
def run_state(run_id: str):
    try:
        return _manager().get(run_id).to_state()
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="run not found") from exc


@app.get("/api/runs/{run_id}/summary")
def run_summary(run_id: str):
    try:
        run = _manager().get(run_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="run not found") from exc
    if run.status != "completed":
        raise HTTPException(status_code=409, detail=f"run is {run.status}")
    try:
        return _manager().summary_result(run_id)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/runs/{run_id}/charts/{chart_id}")
def run_chart(request: Request, run_id: str, chart_id: str,
              date_from: str | None = None, date_to: str | None = None,
              width: int = Query(1200, ge=100, le=10000), page: int = Query(1, ge=1),
              size: int = Query(50, ge=1, le=500), date: str | None = None):
    from betalens.analyst.chart_resources import resource_response, CHARTS, validate_dates
    if chart_id not in CHARTS:
        raise HTTPException(status_code=404, detail="unknown chart")
    try:
        validate_dates(date_from, date_to, date)
        body = _manager().chart(run_id, chart_id, date_from=date_from, date_to=date_to,
            width=width, page=page, size=size, date=date)
        return resource_response(body, request)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="run not found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/runs/{run_id}/table/{kind}")
def run_table(
    run_id: str,
    kind: str,
    request: Request,
    page: int = Query(1, ge=1),
    size: int = Query(50, ge=1, le=500),
    query: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
):
    if kind not in ("trades", "positions"):
        raise HTTPException(status_code=404, detail="unknown table kind")
    # 形如 ?filter.direction=buy&filter.date=2024-01-02 的列过滤
    filters = {
        key[len("filter.") :]: value
        for key, value in request.query_params.items()
        if key.startswith("filter.") and value
    }
    from betalens.analyst.chart_resources import validate_dates
    try:
        validate_dates(date_from, date_to)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        return _manager().table_page(
            run_id,
            kind,
            page=page,
            size=size,
            query=query,
            filters=filters or None,
            date_from=date_from,
            date_to=date_to,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="run not found") from exc
    except ValueError as exc:
        return JSONResponse({"state": "pending", "detail": str(exc)}, status_code=202, headers={"Retry-After": "0.2"})
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/runs/{run_id}/logs")
async def run_logs(run_id: str):
    try:
        run = _manager().get(run_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="run not found") from exc

    async def event_stream():
        cursor = 0
        while True:
            current = run.log
            if len(current) > cursor:
                chunk = current[cursor:]
                cursor = len(current)
                payload = json.dumps({"chunk": chunk}, ensure_ascii=False)
                yield f"event: log\ndata: {payload}\n\n"
            if run.status in ("completed", "failed") and cursor >= len(run.log):
                break
            await asyncio.sleep(0.5)
        payload = json.dumps({"status": run.status}, ensure_ascii=False)
        yield f"event: close\ndata: {payload}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@app.get("/api/runs/{run_id}/download/{kind}")
def download(run_id: str, kind: str):
    try:
        run = _manager().get(run_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="run not found") from exc
    if not run.factor_dir:
        raise HTTPException(status_code=404, detail="no output directory for this run")
    from .serialization import build_downloads

    downloads = build_downloads(Path(run.output_dir or run.factor_dir), run.name)
    item = downloads.get(kind)
    if item is None:
        raise HTTPException(status_code=404, detail="unknown download kind")
    path = Path(item["path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"{kind} file not found")
    return FileResponse(path, filename=path.name)

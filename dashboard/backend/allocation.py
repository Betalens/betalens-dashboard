from __future__ import annotations

import os
import json
import threading
import traceback
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
import pandas as pd

from betalens.allocation import run_allocation
from betalens.paths import runtime_directory


ALLOCATION_ROOT = Path(os.environ.get("BETALENS_ALLOCATION_ROOT", runtime_directory() / "betalens-allocation")).expanduser().resolve()


class AllocationRun:
    def __init__(self, config: Path):
        self.run_id = uuid.uuid4().hex
        self.config = config
        self.status = "queued"
        self.started_at: datetime | None = None
        self.finished_at: datetime | None = None
        self.error: str | None = None
        self.result: Any = None

    def state(self) -> dict[str, Any]:
        return {"run_id": self.run_id, "status": self.status, "config": str(self.config),
                "started_at": self.started_at.isoformat() if self.started_at else None,
                "finished_at": self.finished_at.isoformat() if self.finished_at else None,
                "error": self.error}


_runs: dict[str, AllocationRun] = {}
_lock = threading.Lock()


def configs() -> list[dict[str, str]]:
    if not ALLOCATION_ROOT.is_dir():
        return []
    return [{"name": str(path.relative_to(ALLOCATION_ROOT)), "path": str(path)}
            for path in sorted(ALLOCATION_ROOT.rglob("*.yaml"))]


def _execute(run: AllocationRun) -> None:
    run.status = "running"
    run.started_at = datetime.now(timezone.utc)
    try:
        run.result = run_allocation(run.config, run_id=run.run_id)
        run.status = "completed"
    except Exception as exc:
        run.error = f"{exc}\n{traceback.format_exc()}"
        run.status = "failed"
    finally:
        run.finished_at = datetime.now(timezone.utc)


def create(config_name: str) -> AllocationRun:
    path = (ALLOCATION_ROOT / config_name).resolve()
    if ALLOCATION_ROOT not in path.parents or path.suffix not in {".yaml", ".yml"} or not path.is_file():
        raise FileNotFoundError(config_name)
    run = AllocationRun(path)
    with _lock:
        _runs[run.run_id] = run
    threading.Thread(target=_execute, args=(run,), name=f"allocation-{run.run_id[:8]}", daemon=True).start()
    return run


def get(run_id: str) -> AllocationRun:
    with _lock:
        if run_id not in _runs:
            raise KeyError(run_id)
        return _runs[run_id]


def summary(run_id: str) -> dict[str, Any]:
    run = get(run_id)
    if run.status != "completed":
        return run.state()
    result = run.result

    def records(frame):
        if not isinstance(frame, (pd.DataFrame, pd.Series)):
            return []
        frame = frame.to_frame() if isinstance(frame, pd.Series) else frame.copy()
        if isinstance(frame.index, pd.MultiIndex):
            frame = frame.reset_index()
        elif frame.index.name in frame.columns:
            frame = frame.reset_index(drop=True)
        else:
            frame = frame.reset_index()
        # pandas converts NaN/Inf/NaT to JSON null and preserves timestamps as
        # ISO UTC instants; FastAPI must never receive non-finite floats.
        return json.loads(frame.to_json(orient="records", date_format="iso"))

    return {**run.state(), "pit": {"mode": result.metadata.get("pit_mode"),
            "warnings": [notice.__dict__ for notice in result.pit_notices]},
            "strategies": list(result.strategy_results),
            "strategy_capital_weights": result.strategy_capital_weights.reset_index().to_dict(orient="records"),
            "final_asset_weights": result.final_asset_weights.reset_index().to_dict(orient="records"),
            "model_diagnostics": records(result.artifacts.get("portfolio/model/diagnostics")),
            "model_variance_risk_contribution": records(result.artifacts.get("portfolio/model/variance_risk_contribution")),
            "lineage": result.metadata.get("lineage", [])}

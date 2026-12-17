from __future__ import annotations

import contextlib
import copy
import io
import shutil
import sys
import threading
import traceback
import uuid
import time

from betalens.analyst.chart_resources import (MemorySource, FileSource, SourceRef, ResourceCache,
    chart_catalog, live_metrics, build_resource, encode, source_table_page)
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from betalens.factor.config import section, write_yaml_config, experiment_export_settings as export_settings
from betalens.paths import runtime_directory

from .factors import get_factor_config, load_factor_module
from .schemas import RunRequest, RunState, RunStatus

RUNTIME_ROOT = runtime_directory()


MAX_RUNS = 20  # 内存里最多保留最近 N 次回测,超出按 LRU 淘汰
TABLE_KINDS = ("trades", "positions")
_CACHE_ROOT = RUNTIME_ROOT / "cache" / "dashboard"


def _presentation_factor_values(values: Any) -> Any:
    """Select one alias per field before passing research output to presentation.

    Research annotations retain the original Chinese fields alongside canonical
    columns. Renaming all aliases at once would create duplicate column labels.
    Keep canonical research columns first and preserve other timing/audit fields.
    """
    if values is None:
        return None
    if not values.columns.is_unique:
        raise ValueError("factor_values contains duplicate column names")
    aliases = {
        "signal_date": ("signal_date", "信号日", "input_ts", "date", "datetime"),
        "code": ("code", "股票代码"),
        "factor_value": ("factor_value", "因子值"),
        "group": ("group", "分组"),
    }
    result = values.copy(deep=False)
    for canonical, candidates in aliases.items():
        source = next((name for name in candidates if name in values.columns), None)
        if source is None:
            continue
        result = result.drop(columns=[name for name in candidates if name != source], errors="ignore")
        result = result.rename(columns={source: canonical})
    return result


def _normalize_group_list(value: Any) -> list[Any] | None:
    if value is None:
        return None
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        raw = [part for part in text.replace("，", ",").replace("；", ",").replace(";", ",").split(",") if part.strip()]
    elif isinstance(value, (list, tuple)):
        raw = list(value)
    else:
        raw = [value]

    groups: list[Any] = []
    for item in raw:
        if item is None or item == "":
            continue
        parsed = int(item) if str(item).strip().lstrip("-").isdigit() else item
        groups.append(parsed)
    return groups if groups else None


class LogBuffer(io.TextIOBase):
    def __init__(self, run: "DashboardRun"):
        self.run = run

    def writable(self) -> bool:
        return True

    def write(self, s: str) -> int:
        if s:
            self.run.append_log(s)
        return len(s)

    def flush(self) -> None:
        return None


class DashboardRun:
    def __init__(self, request: RunRequest):
        self.run_id = uuid.uuid4().hex
        self.factor_class = request.factor_class
        self.name = request.name
        self.parameters = dict(request.parameters)
        self.compute_kwargs = dict(request.compute_kwargs)
        self.status: RunStatus = "queued"
        self.started_at: datetime | None = None
        self.finished_at: datetime | None = None
        self.error: str | None = None
        self.result: Any = None
        self.experiment_export: dict[str, Any] = {"status": "disabled"}
        self.backtest: Any = None
        self.analyst: Analyst | None = None
        self.factor_dir: str = ""
        self.output_dir: str = ""
        # 巨表落 parquet 后释放 bt,这里缓存可 JSON 化的结果与各表元数据/路径
        self.summary: dict[str, Any] | None = None
        self.source_ready = False
        self.export_pending = True
        self.presentation_error: str | None = None
        self.cancelled = threading.Event()
        self.source_ref = SourceRef("snapshot", str(_CACHE_ROOT / self.run_id), self.run_id)
        self.cache_dir: Path = _CACHE_ROOT / self.run_id
        self._log_parts: list[str] = []
        self._log_len = 0
        self._lock = threading.Lock()

    def append_log(self, text: str) -> None:
        with self._lock:
            self._log_parts.append(text)
            self._log_len += len(text)

    @property
    def log(self) -> str:
        with self._lock:
            return "".join(self._log_parts)

    def factor_values_path(self) -> Path:
        return self.cache_dir / "factor_values.parquet"

    def cleanup(self) -> None:
        # LRU 淘汰时调用,删掉该 run 的 parquet 临时目录
        self.cancelled.set()
        shutil.rmtree(self.cache_dir, ignore_errors=True)

    def mark_started(self) -> None:
        self.status = "running"
        self.started_at = datetime.now(timezone.utc)
        self.append_log(f"[dashboard] run {self.run_id} started\n")

    def mark_completed(self) -> None:
        self.status = "completed"
        self.finished_at = datetime.now(timezone.utc)
        self.append_log(f"[dashboard] run {self.run_id} completed\n")

    def mark_failed(self, exc: BaseException) -> None:
        self.status = "failed"
        self.finished_at = datetime.now(timezone.utc)
        self.error = str(exc)
        self.append_log("\n[dashboard] run failed\n")
        self.append_log(traceback.format_exc())

    def elapsed_seconds(self) -> float:
        if self.started_at is None:
            return 0.0
        end = self.finished_at or datetime.now(timezone.utc)
        return round((end - self.started_at).total_seconds(), 3)

    def to_state(self) -> RunState:
        return RunState(
            run_id=self.run_id,
            status=self.status,
            factor_class=self.factor_class,
            name=self.name,
            started_at=self.started_at.isoformat() if self.started_at else None,
            finished_at=self.finished_at.isoformat() if self.finished_at else None,
            elapsed_seconds=self.elapsed_seconds(),
            error=self.error,
            log_size=self._log_len,
            experiment_export=self.experiment_export,
        )


class RunManager:
    def __init__(self):
        self._runs: "OrderedDict[str, DashboardRun]" = OrderedDict()
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="dashboard-run")
        # dump_to_excel 较慢,放到独立后台线程,不阻塞回测线程出结果
        self._dump_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="dashboard-dump")
        self._presentation_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="dashboard-snapshot")
        self.charts = ResourceCache()

    def create(self, request: RunRequest) -> DashboardRun:
        run = DashboardRun(request)
        with self._lock:
            self._runs[run.run_id] = run
            self._runs.move_to_end(run.run_id)
            evicted = []
            while len(self._runs) > MAX_RUNS:
                _, old = self._runs.popitem(last=False)
                evicted.append(old)
        for old in evicted:
            self.charts.invalidate(old.source_ref)
            old.cleanup()
        self._executor.submit(self._execute, run)
        return run

    def clear(self) -> dict[str, int]:
        with self._lock:
            runs = list(self._runs.values())
            self._runs.clear()
        cleared = 0
        for run in runs:
            if run.status in ("queued", "running"):
                run.status = "failed"
                run.finished_at = datetime.now(timezone.utc)
                run.error = "run cleared"
                run.append_log("\n[dashboard] run cleared\n")
            self.charts.invalidate(run.source_ref)
            run.cleanup()
            cleared += 1

        # 丢弃排队任务。正在执行的线程无法安全强杀，但它已不再阻塞新的 executor。
        self._executor.shutdown(wait=False, cancel_futures=True)
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="dashboard-run")
        return {"cleared": cleared}

    def get(self, run_id: str) -> DashboardRun:
        with self._lock:
            run = self._runs.get(run_id)
            if run is not None:
                self._runs.move_to_end(run_id)
        if run is None:
            raise KeyError(run_id)
        return run

    def _execute(self, run: DashboardRun) -> None:
        if run.cancelled.is_set():
            return
        run.mark_started()
        try:
            run.append_log("[dashboard] resolving factor config\n")
            script, _spec_data, factor_cfg = get_factor_config(run.factor_class, run.name)
            run.factor_dir = str(script.parent)
            output_dir = RUNTIME_ROOT / "runs" / run.factor_class / run.name / run.run_id
            output_dir.mkdir(parents=True, exist_ok=True)
            run.output_dir = str(output_dir)
            run_config = self._build_run_config(factor_cfg, run, output_dir)
            run_config_path = write_yaml_config(output_dir / "run_config.yaml", run_config)
            run.parameters = self._flat_parameters(run_config)
            run.compute_kwargs = dict(section(run_config, "factor_spec").get("compute_kwargs") or {})
            run.append_log(f"[dashboard] wrote run YAML: {run_config_path}\n")
            run.append_log(f"[dashboard] loading factor module: {script}\n")
            mod = load_factor_module(script)
            run.append_log("[dashboard] factor module loaded\n")

            class_dir = script.parent.parent
            for p in (class_dir.parent, class_dir):
                if str(p) not in sys.path:
                    sys.path.insert(0, str(p))
            # FactorPipeline 取自因子模块本身（已 import 各自类模板的 re-export），
            # 与因子类解耦：tdx 走 factor_template_tdx，alpha101 走 factor_template_alpha101。
            FactorPipeline = getattr(mod, "FactorPipeline")
            run.append_log(f"[dashboard] pipeline: {FactorPipeline.__name__}\n")

            start_date = run.parameters.get("start_date")
            end_date = run.parameters.get("end_date")
            if not start_date or not end_date:
                raise ValueError("start_date and end_date are required")

            log_writer = LogBuffer(run)
            with contextlib.redirect_stdout(log_writer), contextlib.redirect_stderr(log_writer):
                from .fonts import configure_matplotlib_fonts

                font_family = configure_matplotlib_fonts()
                if font_family:
                    run.append_log(f"[dashboard] plotting font: {font_family}\n")
                entrypoint = getattr(mod, "run_from_config", None)
                if entrypoint is None:
                    raise ValueError("Factor must expose run_from_config(config_path, *, run_id, output_dir)")
                result = entrypoint(run_config_path, run_id=run.run_id, output_dir=output_dir)
            if run.cancelled.is_set():
                return
            run.experiment_export = result.experiment_export or {"status": "disabled"}
            run.append_log("[dashboard] pipeline returned, serializing result\n")
            run.result = result
            run.backtest = result.backtest
            factor_values = _presentation_factor_values(getattr(result, "factor_values", None))
            run.append_log("[dashboard] resolving analyst\n")
            if result.analyst is not None:
                run.analyst = result.analyst
            else:
                from betalens.analyst import Analyst

                run.analyst = Analyst.from_backtest(
                    result.backtest,
                    name=run.name,
                    benchmark_code=run.parameters.get("benchmark_code"),
                    benchmark_metric=run.parameters.get("backtest_metric", "close"),
                    factor_values=factor_values,
                )
            run.append_log("[dashboard] analyst ready\n")

            started = time.perf_counter()
            source = MemorySource(run.backtest, factor_values, getattr(result, "chart_data", None),
                getattr(run.analyst, "_name_map", None),
                {key: getattr(result, key, None) for key in ("pit_validation", "neutralize_stats")},
                analyst=run.analyst, config=run_config)
            strategy = str(section(run_config, "meta").get("strategy_type", "cross_sectional"))
            run.summary = {
                "schemaVersion": 1, "run": run.to_state().model_dump(),
                "factor": {"class": run.factor_class, "name": run.name,
                    "parameters": run.parameters, "compute_kwargs": run.compute_kwargs},
                "metrics": live_metrics(run.analyst), "chartCatalog": chart_catalog(strategy),
                "executionPolicy": getattr(run.backtest, "execution_policy", None),
                "calculationVersion": getattr(run.backtest, "calculation_version", None),
                "availability": {"raw": True},
                "tables": {kind: {"total": 0, "columns": []} for kind in TABLE_KINDS},
            }
            # Prime the tiny first chart before background snapshot/table work.
            options = dict(date_from=None, date_to=None, width=1200, page=1, size=50, date=None)
            self.charts.put(self.charts.key(run.source_ref, "timingNav" if strategy == "timing" else "nav", options),
                encode(build_resource(source, "timingNav" if strategy == "timing" else "nav", **options)))
            if run.cancelled.is_set():
                self.charts.invalidate(run.source_ref)
                run.backtest = run.result = run.analyst = None
                return
            run.mark_completed()
            run.summary["run"] = run.to_state().model_dump()
            run.append_log(f"[presentation] summary ready in {time.perf_counter() - started:.3f}s\n")
            self._presentation_executor.submit(self._prepare_source, run, source, result)
        except Exception as exc:
            if not run.cancelled.is_set():
                run.mark_failed(exc)

    @staticmethod
    def _build_run_config(factor_cfg: dict[str, Any], run: DashboardRun, output_dir: Path) -> dict[str, Any]:
        config = copy.deepcopy(factor_cfg)
        meta = section(config, "meta")
        factor_spec = section(config, "factor_spec")
        weight = section(config, "weight")
        run_section = section(config, "run")
        strategy_type = str(meta.get("strategy_type") or "cross_sectional").strip()

        for key in (
            "direction",
            "index_code",
            "use_industry",
            "use_mktcap",
            "winsorize_method",
            "winsorize_n",
            "standardize_method",
            "neutralize",
            "industry_scheme",
            "backtest_metric",
        ):
            if key in run.parameters:
                factor_spec[key] = run.parameters[key]
        if run.compute_kwargs:
            factor_spec["compute_kwargs"] = dict(run.compute_kwargs)

        weight_mapping = {
            "weight_mode": "mode",
            "long_groups": "long_groups",
            "short_groups": "short_groups",
            "group_weights": "group_weights",
            "intra_group_allocation": "intra_group_allocation",
        }
        for source, target in weight_mapping.items():
            if source in run.parameters:
                value = run.parameters[source]
                if source in ("long_groups", "short_groups"):
                    value = _normalize_group_list(value)
                weight[target] = value
        if weight.get("mode") == "freeplay":
            long_groups = _normalize_group_list(weight.get("long_groups"))
            short_groups = _normalize_group_list(weight.get("short_groups"))
            weight["long_groups"] = long_groups
            weight["short_groups"] = short_groups
            if strategy_type != "timing" and not long_groups and not short_groups:
                raise ValueError("freeplay 模式必须至少设置 long_groups 或 short_groups")

            grouping_mode = str(run.parameters.get(
                "grouping_mode", run_section.get("grouping_mode", "equal_count")
            )).strip().lower().replace("-", "_")
            if strategy_type != "timing" and grouping_mode in {"value", "strict_value", "unequal"}:
                selectors = (long_groups or []) + (short_groups or [])
                if any(not isinstance(value, str) or value.lower() not in {"max", "min"} for value in selectors):
                    raise ValueError("value 分组的 freeplay 模式只能使用 max/min 分组选择器")

        for key in (
            "start_date",
            "end_date",
            "rebal_freq",
            "n_quantiles",
            "grouping_mode",
            "initial_amount",
            "risk",
            "price_time_map",
            "ftc",
            "ptc",
            "benchmark_code",
            "include_profiling",
            "warmup_days",
            "pretom_only",
            "pretom_lo",
            "pretom_hi",
            "universe",
        ):
            if key in run.parameters:
                run_section[key] = run.parameters[key]
        run_section["dump_excel"] = False
        run_section["output_dir"] = str(output_dir.resolve())
        export = dict(config.get("experiment_export") or {})
        if "experiment_export_enabled" in run.parameters:
            export["enabled"] = run.parameters["experiment_export_enabled"]
        config["experiment_export"] = export
        export_settings(config)  # strict validation, never bool("false")
        return config

    @staticmethod
    def _flat_parameters(config: dict[str, Any]) -> dict[str, Any]:
        factor_spec = section(config, "factor_spec")
        weight = section(config, "weight")
        run_section = section(config, "run")
        flat = dict(run_section)
        flat["experiment_export_enabled"] = export_settings(config)["enabled"]
        flat.update(
            {
                "direction": factor_spec.get("direction"),
                "index_code": factor_spec.get("index_code"),
                "use_industry": factor_spec.get("use_industry"),
                "use_mktcap": factor_spec.get("use_mktcap"),
                "winsorize_method": factor_spec.get("winsorize_method"),
                "winsorize_n": factor_spec.get("winsorize_n"),
                "standardize_method": factor_spec.get("standardize_method"),
                "neutralize": factor_spec.get("neutralize"),
                "industry_scheme": factor_spec.get("industry_scheme"),
                "backtest_metric": factor_spec.get("backtest_metric"),
                "weight_mode": weight.get("mode"),
                "long_groups": weight.get("long_groups"),
                "short_groups": weight.get("short_groups"),
                "group_weights": weight.get("group_weights", {}),
                "intra_group_allocation": weight.get("intra_group_allocation", {}),
            }
        )
        return flat

    @staticmethod
    def _dump_excel(
        bt: Any,
        output_dir: Path,
        name: str,
        factor_values: Any = None,
        pit_validation: Any = None,
        neutralize_stats: Any = None,
    ) -> None:
        try:
            dump_path = f"{output_dir}/{name}_dump.xlsx"
            for key, value in [('factor_values', factor_values), ('pit_validation', pit_validation),
                               ('neutralize_stats', neutralize_stats)]:
                if value is not None:
                    setattr(bt, key, value)
            bt.dump_to_excel(dump_path)
            from betalens.backtest.exports import bundle_dump
            bundle_dump(dump_path)
        except Exception:
            import logging
            logging.getLogger(__name__).exception('回测明细导出失败: %s', name)

    def _prepare_source(self, run, source, result):
        started = time.perf_counter()
        bt = run.backtest
        try:
            if source.save(run.cache_dir, run.cancelled.is_set) and not run.cancelled.is_set():
                run.source_ready = True
                run.append_log(f"[presentation] snapshot ready in {time.perf_counter() - started:.3f}s\n")
                self._dump_executor.submit(self._prepare_download, run, bt, Path(run.output_dir), run.name,
                    source.factor_values, getattr(result, "pit_validation", None), getattr(result, "neutralize_stats", None))
        except Exception as exc:
            run.presentation_error = str(exc)
            run.export_pending = False
            run.append_log(f"[presentation] snapshot failed: {exc}\n")
        finally:
            run.backtest = run.result = run.analyst = None
            if run.cancelled.is_set():
                shutil.rmtree(run.cache_dir, ignore_errors=True)

    def _prepare_download(self, run, *args):
        try:
            if not run.cancelled.is_set():
                self._dump_excel(*args)
        finally:
            run.export_pending = False

    def summary_result(self, run_id):
        from .serialization import build_downloads
        run = self.get(run_id)
        if run.summary is None:
            raise ValueError(f"run is {run.status}")
        return {**run.summary, "downloads": build_downloads(Path(run.output_dir or run.factor_dir), run.name),
                "presentation": {"ready": run.source_ready, "error": run.presentation_error, "exportPending": run.export_pending}}

    def chart(self, run_id, chart_id, **options):
        run = self.get(run_id)
        key = self.charts.key(run.source_ref, chart_id, options)
        with self.charts.lock:
            primed = self.charts.entries.get(key)
        if primed is not None:
            return primed
        if run.presentation_error:
            raise RuntimeError(run.presentation_error)
        if not run.source_ready:
            return None
        return self.charts.get(run.source_ref, chart_id, **options)

    def table_page(self, run_id, kind, page, size, query=None, filters=None, date_from=None, date_to=None):
        run = self.get(run_id)
        if run.presentation_error:
            raise RuntimeError(run.presentation_error)
        if not run.source_ready:
            raise ValueError("presentation snapshot is preparing")
        source = FileSource(run.source_ref)
        try:
            return source_table_page(source, kind, page=page, size=size, query=query,
                filters=filters, date_from=date_from, date_to=date_to)
        finally:
            source.close()

    def close(self):
        self._executor.shutdown(wait=True, cancel_futures=True)
        self._presentation_executor.shutdown(wait=True, cancel_futures=True)
        self._dump_executor.shutdown(wait=True, cancel_futures=True)
        self.charts.close()


manager = RunManager()

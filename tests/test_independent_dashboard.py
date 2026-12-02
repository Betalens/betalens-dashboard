import copy
import time
from pathlib import Path
import runpy
from types import SimpleNamespace

from fastapi.testclient import TestClient
import pandas as pd
import pytest
import yaml

from dashboard.backend import factors, runs
from dashboard.backend.main import app
from dashboard.backend.schemas import RunRequest


@pytest.fixture
def research(tmp_path, monkeypatch):
    root = tmp_path / "a-separate-research-checkout"
    folder = root / "demo/SAMPLE"
    folder.mkdir(parents=True)
    (root / "demo/class_demo.yaml").write_text("meta: {class: demo, name: demo}\n")
    config = {
        "meta": {"class": "demo", "name": "SAMPLE", "formula": "synthetic"},
        "factor_spec": {"inputs": {"close": "close"}, "compute_kwargs": {}, "direction": "positive",
                        "table_name": "market_daily_post_adjusted", "index_code": "000906.SH",
                        "use_industry": False, "use_mktcap": False, "backtest_metric": "close"},
        "weight": {"mode": "classic-long-short", "long_groups": None, "short_groups": None},
        "run": {"start_date": "2025-01-01", "end_date": "2025-01-10", "rebal_freq": "D",
                "n_quantiles": 2, "initial_amount": 100000, "include_profiling": False,
                "dump_excel": False, "output_dir": "${BETALENS_RUNTIME_DIR}/runs/demo/SAMPLE"},
        "experiment_export": {"enabled": False},
    }
    (folder / "factor_SAMPLE.yaml").write_text(yaml.safe_dump(config))
    (folder / "factor_SAMPLE.py").write_text('"""Independent synthetic factor."""\n')
    monkeypatch.setattr(factors, "FACTOR_ROOT", root)
    monkeypatch.setattr(runs, "RUNTIME_ROOT", tmp_path / "runtime")
    monkeypatch.setattr(runs, "_CACHE_ROOT", tmp_path / "runtime/cache")
    factors.clear_factor_cache()
    yield folder, config
    factors.clear_factor_cache()


def test_api_discovers_explicit_external_checkout(research):
    with TestClient(app) as client:
        assert client.get("/api/health").json() == {"status": "ok"}
        response = client.get("/api/factors?refresh=true")
        assert response.status_code == 200
        assert [(item["factor_class"], item["name"]) for item in response.json()] == [("demo", "SAMPLE")]
        assert client.get("/api/factors/demo/SAMPLE").json()["formula"] == "synthetic"


@pytest.mark.parametrize("with_research_values", [False, True])
def test_execution_delegates_with_matching_identity_and_absolute_outputs(research, tmp_path, monkeypatch, with_research_values):
    from betalens.analyst import Analyst
    folder, config = research
    fixtures = runpy.run_path(str(Path(__file__).parent / "fixtures/experiments.py"))
    backtest = fixtures["bt"]()
    analyst = Analyst.from_backtest(backtest)
    analyst._name_map = {"000001.SZ": "测试证券"}
    factor_values = None
    if with_research_values:
        from betalens.factor.research import annotate_factor_values, build_rebalance_schedule

        days = backtest.actual_weight.index
        factor_values = annotate_factor_values(pd.DataFrame({
            "信号日": days, "股票代码": "000001.SZ", "因子值": range(len(days)), "分组": 0,
            "目标仓位": .8,
        }), build_rebalance_schedule(days, days + pd.Timedelta(days=1)))
        assert {"信号日", "signal_date", "signal_ts", "target_ts"}.issubset(factor_values.columns)
    result = SimpleNamespace(backtest=backtest, analyst=analyst, factor_values=factor_values,
                             experiment_export={"status": "disabled"})
    calls = []
    def execute(config_path, *, run_id, output_dir):
        effective = yaml.safe_load(Path(config_path).read_text())
        calls.append((run_id, Path(output_dir), effective))
        return result
    monkeypatch.setattr(runs, "load_factor_module", lambda _: SimpleNamespace(FactorPipeline=object, run_from_config=execute))
    manager = runs.RunManager()
    monkeypatch.setattr(manager, "_dump_excel", lambda *_: None)
    run = runs.DashboardRun(RunRequest(factor_class="demo", name="SAMPLE"))
    try:
        manager._execute(run)
        assert run.status == "completed", run.error
        identity, output, effective = calls[0]
        assert identity == run.run_id
        assert output == tmp_path / "runtime/runs/demo/SAMPLE" / run.run_id
        assert effective["run"]["output_dir"] == str(output)
        assert (output / "run_config.yaml").is_file()
        deadline = time.monotonic() + 10
        while not run.source_ready and not run.presentation_error and time.monotonic() < deadline:
            time.sleep(.01)
        assert run.source_ready, run.presentation_error
        assert run.summary["chartCatalog"]
        if with_research_values:
            stored = pd.read_parquet(run.factor_values_path())
            assert stored.columns.is_unique
            assert len(stored) == len(factor_values)
            assert stored["factor_value"].tolist() == factor_values["因子值"].tolist()
            from betalens.analyst.chart_resources import FileSource, build_resource
            profile = build_resource(FileSource(run.source_ref), "profiling")
            assert profile["profile"]["summary"]["count"] == len(factor_values)
            assert "信号日" in factor_values  # The pipeline's research output is not mutated.
    finally:
        manager.close()


def test_factor_value_alias_selection_preserves_research_and_timing_fields():
    values = pd.DataFrame({
        "signal_date": pd.to_datetime(["2025-01-02"]),
        "信号日": pd.to_datetime(["2025-01-02 15:00"]),
        "code": ["000001.SZ"], "股票代码": ["000001.SZ"],
        "factor_value": [1.5], "因子值": [1.5], "group": [0], "分组": [0],
        "signal_ts": pd.to_datetime(["2025-01-02 18:00"]),
        "target_ts": pd.to_datetime(["2025-01-03 00:10"]),
        "目标仓位": [.5], "是否触发": [True],
    })
    result = runs._presentation_factor_values(values)
    assert result.columns.is_unique
    assert not {"信号日", "股票代码", "因子值", "分组"}.intersection(result.columns)
    pd.testing.assert_frame_equal(result, values.drop(columns=["信号日", "股票代码", "因子值", "分组"]))
    assert runs._presentation_factor_values(None) is None


def test_ambiguous_physical_duplicate_columns_are_rejected():
    values = pd.DataFrame([[1, 2]], columns=["factor_value", "factor_value"])
    with pytest.raises(ValueError, match="duplicate column names"):
        runs._presentation_factor_values(values)


def test_missing_checkout_has_explicit_configuration_error(tmp_path, monkeypatch):
    from betalens.factor.config import ConfigError
    monkeypatch.setattr(factors, "FACTOR_ROOT", tmp_path / "missing")
    factors.clear_factor_cache()
    with pytest.raises(ConfigError, match="BETALENS_FACTOR_ROOT"):
        factors.discover_factors()
    factors.clear_factor_cache()


def test_summary_and_first_chart_are_ready_while_snapshot_is_pending(research, monkeypatch):
    from concurrent.futures import Future
    from betalens.analyst import Analyst
    fixtures = runpy.run_path(str(Path(__file__).parent / "fixtures/experiments.py"))
    bt = fixtures["bt"]()
    result = SimpleNamespace(backtest=bt, analyst=Analyst.from_backtest(bt),
        factor_values=None, experiment_export={"status": "disabled"})
    monkeypatch.setattr(runs, "load_factor_module", lambda _: SimpleNamespace(FactorPipeline=object,
        run_from_config=lambda *a, **kw: result))
    manager = runs.RunManager()
    executor = manager._presentation_executor
    queued = []
    monkeypatch.setattr(manager, "_presentation_executor", SimpleNamespace(
        submit=lambda *args: queued.append(args) or Future(), shutdown=lambda **kw: None))
    run = runs.DashboardRun(RunRequest(factor_class="demo", name="SAMPLE"))
    manager._runs[run.run_id] = run
    try:
        manager._execute(run)
        assert run.status == "completed", run.error
        assert manager.summary_result(run.run_id)["presentation"]["ready"] is False
        options = dict(date_from=None, date_to=None, width=1200, page=1, size=50, date=None)
        import json
        assert json.loads(manager.chart(run.run_id, "nav", **options))["columns"]["nav"] == bt.nav.tolist()
        assert not run.cache_dir.exists()
        assert len(queued) == 1
        manager.clear()
        # An already queued snapshot cannot recreate files after clear.
        callback, *args = queued[0]
        callback(*args)
        assert not run.cache_dir.exists()
        assert not manager.charts.entries
        assert run.backtest is None and run.result is None
    finally:
        executor.shutdown(wait=True)
        manager.close()

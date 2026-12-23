"""Live allocation UI/API contract for native model diagnostics."""
import time

from fastapi.testclient import TestClient
import pandas as pd
import pytest
import yaml

from betalens.allocation import AllocationRunResult
from dashboard.backend import allocation
from dashboard.backend.main import app


def test_model_diagnostics_serializes_warmup_and_timezone(tmp_path, monkeypatch):
    times = pd.date_range("2024-01-01 09:30", periods=2, tz="Asia/Shanghai", name="execution_ts")
    diagnostics = pd.DataFrame({"execution_ts": times,
        "decision_ts": times - pd.Timedelta(minutes=30),
        "history_end": [pd.NaT, times[0] - pd.Timedelta(days=1)],
        "estimated_variance": [float("nan"), 0.01],
        "covariance_condition_number": [float("inf"), 2.0],
        "status": ["warmup_cash", "native_returned_weights"]}, index=times)
    capital = pd.DataFrame({"s": [0.0, 1.0]}, index=times)
    weights = pd.DataFrame({"A": [0., 1.], "cash": [1., 0.]}, index=times)
    contributions = pd.DataFrame({"fraction": [1.0]},
        index=pd.MultiIndex.from_tuples([(times[-1], "s")], names=["execution_ts", "native_row"]))
    result = AllocationRunResult("model-run", {}, capital, weights,
        artifacts={"portfolio/model/diagnostics": diagnostics,
                   "portfolio/model/variance_risk_contribution": contributions},
        metadata={"pit_mode": "research"})
    run = allocation.AllocationRun(tmp_path / "config.yaml")
    run.result, run.status = result, "completed"
    monkeypatch.setitem(allocation._runs, run.run_id, run)
    with TestClient(app) as client:
        response = client.get(f"/api/allocation/runs/{run.run_id}/summary")
    assert response.status_code == 200, response.text
    data = response.json()
    first = data["model_diagnostics"][0]
    assert first["history_end"] is None
    assert first["estimated_variance"] is None
    assert first["covariance_condition_number"] is None
    assert pd.Timestamp(first["execution_ts"]) == times[0]
    assert pd.Timestamp(first["decision_ts"]) == times[0] - pd.Timedelta(minutes=30)
    assert data["model_variance_risk_contribution"][0]["native_row"] == "s"


def test_dynamic_yaml_runs_riskfolio_and_exposes_native_diagnostics(tmp_path, monkeypatch):
    pytest.importorskip("riskfolio")
    (tmp_path / "nodes.py").write_text('''
import numpy as np
import pandas as pd
from betalens.allocation import StrategyResult
def source(inputs, ctx):
    times = pd.bdate_range("2024-01-01 15:00", periods=90, tz="Asia/Shanghai")
    r = pd.DataFrame(np.random.default_rng(42).normal(size=(90, 2)) * [.01, .02], index=times, columns=["a", "b"])
    return r
def strategy(inputs, ctx, strategy_id, asset):
    decisions = inputs["returns"].index[[50, 70]] + pd.Timedelta(hours=18)
    execution = decisions + pd.Timedelta(minutes=30)
    return StrategyResult(strategy_id, pd.DataFrame({asset: [1., 1.]}, index=execution),
        decision_ts=pd.Series(decisions, index=execution), execution_ts=pd.Series(execution, index=execution))
''', encoding="utf-8")
    config = {"nodes": [{"id": "returns", "entrypoint": "nodes.py:source"}],
        "strategies": [{"id": name, "entrypoint": "nodes.py:strategy",
                        "params": {"strategy_id": name, "asset": "ETF_" + name}} for name in ("a", "b")],
        "portfolio": {"strategy_returns_input": "returns",
            "model": {"name": "riskfolio", "method": "rp", "window": 30},
            "normalize_capital": True}}
    (tmp_path / "native.yaml").write_text(yaml.safe_dump(config), encoding="utf-8")
    monkeypatch.setattr(allocation, "ALLOCATION_ROOT", tmp_path)
    with TestClient(app) as client:
        assert client.get("/api/allocation/configs").json()[0]["name"] == "native.yaml"
        response = client.post("/api/allocation/runs", json={"config": "native.yaml"})
        assert response.status_code == 200, response.text
        run_id = response.json()["run_id"]
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            state = client.get(f"/api/allocation/runs/{run_id}").json()
            if state["status"] in {"completed", "failed"}:
                break
            time.sleep(.05)
        assert state["status"] == "completed", state
        response = client.get(f"/api/allocation/runs/{run_id}/summary")
        assert response.status_code == 200, response.text
    summary = response.json()
    assert len(summary["model_diagnostics"]) == 2
    assert {row["native_method"] for row in summary["model_diagnostics"]} == {"rp_optimization"}
    assert len(summary["model_variance_risk_contribution"]) == 4
    for row in summary["final_asset_weights"]:
        assert row["ETF_a"] + row["ETF_b"] + row["cash"] == pytest.approx(1.)

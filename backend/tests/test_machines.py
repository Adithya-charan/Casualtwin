"""Several simulated machines: independent runtimes sharing one trained model; honest errors."""

from __future__ import annotations

import warnings

import pytest
from fastapi.testclient import TestClient

from causaltwin.api.main import create_app
from causaltwin.api.service import TwinService

pytestmark = pytest.mark.slow


@pytest.fixture(scope="module")
def client(tmp_path_factory: pytest.TempPathFactory) -> TestClient:
    warnings.filterwarnings("ignore")
    svc = TwinService()
    svc.memory_path = tmp_path_factory.mktemp("memory") / "fingerprints.duckdb"
    svc.train()
    app = create_app(service=svc, train=False)
    with TestClient(app) as c:
        yield c  # type: ignore[misc]


def test_machines_start_on_demand_and_unknown_ones_are_refused(client: TestClient) -> None:
    rows = {m["id"]: m for m in client.get("/machines").json()["machines"]}
    assert rows["M-01"]["started"] and not rows["M-02"]["started"] and not rows["M-03"]["started"]
    assert client.get("/status?machine=M-02").status_code == 409  # never falls back to M-01
    assert client.get("/status?machine=M-77").status_code == 404
    assert client.post("/machines/M-77/start").status_code == 404
    assert client.post("/machines/M-03/stop").status_code == 409  # cannot stop what never started


def test_second_machine_is_independent_and_has_its_own_model(client: TestClient) -> None:
    started = client.post("/machines/M-02/start").json()
    assert started["started"] and started["running"] and client.post("/machines/M-02/start").status_code == 200
    s1, s2 = client.get("/status").json(), client.get("/status?machine=M-02").json()
    assert s1["machine"] == "M-01" and s2["machine"] == "M-02"
    f1 = client.get("/frames?n=5").json()["frames"]
    f2 = client.get("/frames?n=5&machine=M-02").json()["frames"]
    assert f1 != f2  # different simulator seed, different readings
    primary, second = client.app.state.machines["M-01"], client.app.state.machines["M-02"]  # type: ignore[attr-defined]
    assert second.twin is not primary.twin and second.baseline is not primary.baseline  # its own model
    assert second.llm is primary.llm  # but the language models are shared
    assert second.cfg.history_seed != primary.cfg.history_seed
    r = client.post("/simulate/fault?machine=M-02", json={"kind": "coolant_degradation", "severity": 0.8})
    assert r.status_code == 200
    assert client.get("/status?machine=M-02").json()["faults"]
    assert client.get("/status").json()["faults"] == []  # the fault stayed on M-02
    assert client.post("/machines/M-02/stop").json()["running"] is False


def test_assistant_and_diagnosis_answer_for_the_selected_machine(client: TestClient) -> None:
    client.post("/machines/M-02/start")
    own = client.post("/ask?machine=M-02", json={"question": "Why is motor current high?"}).json()
    assert own["intent"]["machine"] == "M-02"
    other = client.post("/ask?machine=M-02", json={"question": "Why is machine M-01 overheating?"}).json()
    assert other["kind"] == "clarify" and "M-02" in other["text"]  # never answers about the wrong machine
    d = client.get("/diagnosis?machine=M-02&llm=false")
    assert d.status_code == 200 and d.json()["machine"] == "M-02"
    client.post("/machines/M-02/stop")


def test_fleet_keeps_its_own_machine_parameter(client: TestClient) -> None:
    """Regression: ``/fleet?machine=M-3`` names the perturbed comparison machine, not a live machine."""
    r = client.get("/fleet?machine=M-3&gain=1")
    assert r.status_code == 200 and r.json()["flags"] == []
    assert client.get("/fleet?machine=M-9&gain=1").status_code == 422


def test_ingest_rejects_unsafe_table_names_with_422(client: TestClient) -> None:
    csv = b"a,b,c\n" + b"\n".join(f"{i},{i * 2},{i % 7}".encode() for i in range(300))
    for bad in ("x; DROP TABLE y", "1abc", "a-b", "a" * 65):
        r = client.post(f"/ingest?name={bad}", files={"file": ("d.csv", csv, "text/csv")})
        assert r.status_code == 422, bad

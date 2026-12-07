"""End-to-end API test: train, break the machine, recommend, verify, explain."""

from __future__ import annotations

import asyncio
import warnings
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from causaltwin.api.config import load_config
from causaltwin.api.main import create_app
from causaltwin.api.service import TwinService

pytestmark = pytest.mark.slow


@pytest.fixture(scope="module")
def client(tmp_path_factory: pytest.TempPathFactory) -> TestClient:
    warnings.filterwarnings("ignore")
    svc = TwinService()
    svc.memory_path = tmp_path_factory.mktemp("memory") / "fingerprints.duckdb"  # never touch the real library
    svc.train()
    app = create_app(service=svc, train=False)
    with TestClient(app) as c:
        c.svc = svc  # type: ignore[attr-defined]
        yield c  # type: ignore[misc]


def test_health_graph_and_truth(client: TestClient) -> None:
    assert client.get("/health").status_code == 200
    graph = client.get("/graph").json()
    assert graph["edges"]
    assert client.get("/graph/truth").json()["edges"]


def test_whatif(client: TestClient) -> None:
    body = client.post("/whatif", json={"var": "coolant_pressure", "delta_pct": 7}).json()
    assert 0.0 <= body["risk"]["value"] <= 1.0


def test_incident_recommend_verify_explain(client: TestClient) -> None:
    svc = client.svc  # type: ignore[attr-defined]
    assert client.post("/simulate/fault", json={"kind": "coolant_degradation", "severity": 0.8}).status_code == 200
    for _ in range(80):
        events = svc.advance(5)
        if any(e["type"] == "fault_detected" for e in events):
            svc.incident = svc.analyse()
            break
    assert svc.incident is not None
    rec = client.get("/recommend").json()
    top = rec["result"]["recommendations"][0]
    assert top["actions"]
    assert client.get(f"/explain/{top['rec_id']}").json()["text"]
    verdict = client.post("/verify", json={"rec_id": top["rec_id"]}).json()
    assert {"no_action", "causaltwin", "baseline"} <= set(verdict)
    assert client.get("/report/latest.pdf").status_code == 200
    answer = client.post("/ask", json={"question": "Why is motor current high?"}).json()
    assert answer["text"]


def test_graph_updates_carry_full_nodes(client: TestClient) -> None:
    # the dashboard replaces its graph with each update, so nodes must keep their metadata
    svc = client.svc  # type: ignore[attr-defined]
    for _ in range(60):
        updates = [e for e in svc.advance(25) if e["type"] == "graph_diff"]
        if updates:
            break
    assert updates, "no graph update was produced"
    nodes = updates[-1]["graph"]["nodes"]
    assert any(n["actionable"] for n in nodes) and all("label" in n for n in nodes)


def test_websocket_hello(client: TestClient) -> None:
    with client.websocket_connect("/ws/stream") as ws:
        assert ws.receive_json()["type"] == "hello"


def test_safety_limits_and_guardian_gate(client: TestClient) -> None:
    svc = client.svc  # type: ignore[attr-defined]
    limits = client.get("/safety/limits").json()
    assert limits["limits"]["min_throughput"] == limits["defaults"]["min_throughput"]
    assert client.post("/safety/limits", json={"warp_speed": 9}).status_code == 422
    rec = client.get("/recommend").json()["result"]
    assert all("safety" in r and "executable" in r for r in rec["recommendations"])
    assert rec["verdict"] in {"feasible", "human_review_required", "no_safe_intervention", "no_action_needed"}
    # a rejected recommendation can never be applied or verified through the API
    top = svc.incident.result.recommendations[0]
    top.safety.decision = type(top.safety.decision)("REJECTED")
    top.executable = False
    resp = client.post("/verify", json={"rec_id": top.rec_id})
    assert resp.status_code == 409 and "Safety Guardian" in resp.json()["detail"]


def test_uncertainty_radar_model_state_and_time_machine(client: TestClient) -> None:
    radar = client.get("/uncertainty?graph=trained").json()
    assert radar["edges"] and radar["assumptions"] and set(radar["counts"]) == {"high", "medium", "low"}
    assert all(e["evidence"] in {"high", "medium", "low"} for e in radar["edges"])
    state = client.get("/model/versions").json()
    assert state["active_version"] == 1 and state["drift"]["status"] in {"insufficient_evidence", "no_drift", "drift_suspected"}
    refit = client.post("/model/refit").json()
    assert refit["refit"] is False  # no evidence of drift: nothing changes
    tm = client.get("/timemachine").json()
    assert tm["series"]["t"] and "early_warnings" in tm and tm["claim"]


def test_lab_endpoints(client: TestClient) -> None:
    cfg = client.get("/lab/config").json()
    assert cfg["experiments"] and cfg["hypotheses"]
    r = client.post("/lab/analyse", json={"hypotheses": ["nonsense", "load_spike"]})
    assert r.status_code in (409, 422)
    r = client.post("/lab/run", json={"analysis_id": "nope", "experiment": "x"})
    assert r.status_code == 404


def test_preventability_and_multiverse_endpoints(client: TestClient) -> None:
    r = client.get("/preventability/live")
    assert r.status_code in (200, 409)
    if r.status_code == 200:
        assert r.json()["status"] in {"no_failure_projected", "too_late", "preventable_until", "preventable_throughout", "already_late"}
    assert client.get("/preventability/inc-999").status_code in (404, 409)
    r = client.post("/multiverse", json={})
    assert r.status_code in (200, 409)
    if r.status_code == 200:
        body = r.json()
        assert body["label"] == "Counterfactual (model)" and body["actual"]["series"]


def test_integrity_and_sensor_fault_endpoints(client: TestClient) -> None:
    r = client.get("/integrity")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] in {"ready", "insufficient_data"}
    if body["status"] == "ready":
        assert {s["status"] for s in body["sensors"]} <= {"ok", "real_change", "sensor_fault_suspected", "ambiguous"}
    assert client.post("/simulate/sensor-fault", json={"var": "temperature", "kind": "melted"}).status_code == 400
    assert client.post("/simulate/sensor-fault", json={"var": "failure_prob", "kind": "offset"}).status_code == 400
    ok = client.post("/simulate/sensor-fault", json={"var": "temperature", "kind": "offset", "magnitude": 0.3})
    assert ok.status_code == 200 and ok.json()["var"] == "temperature"
    assert client.get("/integrity").json()["injected_sensor_faults"][0]["var"] == "temperature"


def test_recommend_robust_mode(client: TestClient) -> None:
    assert client.get("/recommend?mode=bogus").status_code == 422
    r = client.get("/recommend?mode=robust")
    assert r.status_code in (200, 409)
    if r.status_code == 200:
        body = r.json()
        assert body["mode"] == "robust" and body["label"] == "Predicted (model)" and body["n_variants"] >= 1


def test_fingerprint_endpoints(client: TestClient) -> None:
    lib = client.get("/fingerprints")
    assert lib.status_code == 200 and lib.json()["entries"]
    first = lib.json()["entries"][0]
    assert {"x", "y", "kind", "fingerprint", "fix_label"} <= set(first)
    assert client.get(f"/fingerprints/{first['id']}").json()["id"] == first["id"]
    assert client.get("/fingerprints/nope").status_code == 404
    m = client.get("/fingerprints/match")
    assert m.status_code == 200 and m.json()["status"] in {"no_anomaly", "match", "uncertain", "empty_library"}


def test_hypothesis_court_endpoints(client: TestClient) -> None:
    assert client.post("/hypothesis", json={"text": "hello there"}).status_code == 422
    assert client.post("/hypothesis", json={"source": "failure_prob", "target": "rpm"}).status_code == 422
    r = client.post("/hypothesis", json={"text": "coolant pressure causes motor current"})
    assert r.status_code == 200
    body = r.json()
    assert body["verdict"] in {"supported", "contradicted", "insufficient_evidence"} and body["evidence"]
    bad = client.post("/hypothesis/experiment", json={"source": "bearing_wear", "target": "vibration", "delta_pct": 5})
    assert bad.status_code == 409
    exp = client.post("/hypothesis/experiment", json={"source": "coolant_pressure", "target": "motor_current", "delta_pct": 5})
    assert exp.status_code in (200, 409)
    assert client.post("/hypothesis/accept", json={"source": "failure_prob", "target": "rpm", "lag": 1}).status_code == 422


def test_fleet(client: TestClient) -> None:
    body = client.get("/fleet", params={"gain": 1.0}).json()
    assert len(body["machines"]) == 5 and body["edges"] and body["injected"] is None
    assert client.get("/fleet", params={"source": "vibration", "target": "rpm"}).status_code == 422


def test_diagnosis_and_operator_questions(client: TestClient) -> None:
    body = client.get("/diagnosis", params={"llm": False}).json()
    assert body["why_failing"] and body["preventability"] and body["summary"]["source"] == "template"
    for question, kind in [
        ("Explain the causal graph in simple language", "explain_graph"),
        ("What happens if coolant pressure increases by 5%?", "what_if"),
        ("What happens if coolant pressure increases?", "clarify"),
        ("Compare the standard and robust recommendations", "robust_comparison"),
        ("Which sensor is potentially unreliable?", "sensor_integrity"),
    ]:
        assert client.post("/ask", json={"question": question}).json()["kind"] == kind


def test_no_robust_plan_is_never_presented_as_meeting_the_target(client: TestClient) -> None:
    from causaltwin.recommender.robust import build_variants, robust_recommend

    svc = client.svc  # type: ignore[attr-defined]
    history = svc.history()
    # a threshold nothing can meet forces the fallback branch of the real search
    out = robust_recommend(svc.twin, history, build_variants(svc.twin), 0.0, svc.limits)
    assert out["no_plan_robust_everywhere"]
    if out["robust"] is not None:
        assert not out["robust"]["meets_threshold_in_all"]
        original = svc.robust
        svc.robust = lambda threshold=None: out
        try:
            api = client.get("/recommend", params={"mode": "robust"}).json()
            text = client.post("/ask", json={"question": "Compare the standard and robust recommendations"}).json()["text"]
        finally:
            svc.robust = original
        assert api["no_plan_robust_everywhere"] and "No plan works" in api["message"]
        assert text.startswith("No plan clears the threshold") and "The robust recommendation" not in text


def test_diagnosis_uses_current_readings_not_the_alarm_snapshot(client: TestClient) -> None:
    svc = client.svc  # type: ignore[attr-defined]
    current = svc.analyse(count=False).result.risk_now.value
    original = svc.incident
    svc.incident = object()  # a stale card must not be consulted at all
    try:
        body = client.get("/diagnosis", params={"llm": False}).json()
    finally:
        svc.incident = original
    assert f"{round(100 * current)}%" in body["why_failing"] and "readings up to t=" in body["label"]


def test_oversized_upload_is_refused(client: TestClient) -> None:
    big = b"a" * 20_000_001
    assert client.post("/ingest", files={"file": ("big.csv", big)}).status_code == 413


def test_public_demo_locks_the_actions_that_change_the_engine() -> None:
    app = create_app(replace(load_config(), lock_admin=True), train=False)
    client = TestClient(app)
    for path in ("/constraints", "/safety/limits", "/model/refit", "/hypothesis/accept", "/ingest"):
        res = client.post(path, json={})
        assert res.status_code == 403, path
        assert "public demo" in res.json()["detail"]
    # ordinary controls are not locked: here they only wait for the model
    assert client.post("/simulate/fault", json={"kind": "coolant_degradation"}).status_code == 503


def test_machine_is_created_on_demand_when_instances_do_not_share_state(client: TestClient) -> None:
    app = create_app(replace(client.svc.cfg, autostart_machines=True), service=client.svc, train=False)  # type: ignore[attr-defined]
    res = TestClient(app).get("/status?machine=M-02")
    assert res.status_code == 200
    assert res.json()["machine"] == "M-02"


def test_hosted_demo_holds_the_machine_while_analysing(client: TestClient) -> None:
    host = replace(client.svc.cfg, hold_during_analysis=True)  # type: ignore[attr-defined]
    twin = TwinService(host, share_from=client.svc, machine_id="M-01")  # type: ignore[attr-defined]
    twin.twin, twin.baseline, twin.background = client.svc.twin, client.svc.baseline, client.svc.background  # type: ignore[attr-defined]
    twin.train_graph = client.svc.train_graph  # type: ignore[attr-defined]
    twin._start_machine()

    async def run(analysing: bool) -> int:
        twin._analysing = analysing
        before = int(twin.rows[-1]["t"])
        twin.start(speed=40)
        await asyncio.sleep(1.0)
        twin.stop()
        await asyncio.sleep(0.5)
        return int(twin.rows[-1]["t"]) - before

    assert asyncio.run(run(True)) == 0
    assert asyncio.run(run(False)) > 0

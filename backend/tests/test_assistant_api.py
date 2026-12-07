"""The assistant through the real HTTP API: wording variety, routing to the right engine, follow-ups, ambiguity, honesty.

Every question goes through ``POST /ask`` on a trained service (no classifier-only shortcuts). Evidence-dependent questions are asked
twice in spirit: before any incident (information unavailable, must say so) and during a simulated coolant incident.
"""

from __future__ import annotations

import warnings
from typing import Any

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
        c.svc = svc  # type: ignore[attr-defined]
        yield c  # type: ignore[misc]


@pytest.fixture(scope="module")
def incident(client: TestClient) -> TestClient:
    svc = client.svc  # type: ignore[attr-defined]
    assert client.post("/simulate/fault", json={"kind": "coolant_degradation", "severity": 0.8}).status_code == 200
    for _ in range(80):
        if any(e["type"] == "fault_detected" for e in svc.advance(5)):
            svc.incident = svc.analyse()
            break
    assert svc.incident is not None
    return client


def ask(client: TestClient, question: str, context: dict[str, Any] | None = None, machine: str | None = None) -> dict[str, Any]:
    url = "/ask" + (f"?machine={machine}" if machine else "")
    r = client.post(url, json={"question": question, "context": context})
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    assert body["text"] and body["kind"] and body["source"] and body["source_label"]
    assert body["llm_used"] is False
    return body


# ----------------------------------------------------------------------------------------- unavailable information
def test_no_incident_is_reported_not_invented(client: TestClient) -> None:
    for q in ("Which intervention has the lowest cost?", "Which intervention is safest?", "Why was this intervention recommended?", "Compare available fixes"):
        a = ask(client, q)
        assert a["kind"] == "no_incident", (q, a["kind"])
        assert "no active incident" in a["text"]
    g = ask(client, "Is this recommendation approved?")
    assert "no active recommendation" in g["text"] and g["source"] == "safety_guardian"


# --------------------------------------------------------------------- causal, what-if, graph, equipment (no incident needed)
ROUTES: list[tuple[str, str, str]] = [
    # question, kind, source
    ("Why is the machine overheating?", "why", "causal_engine"),
    ("What is causing the temperature to increase?", "why", "causal_engine"),
    ("Why is vibration abnormal?", "why", "causal_engine"),
    ("Explain the root cause.", "root_cause", "causal_engine"),
    ("What's the underlying cause of this problem?", "root_cause", "causal_engine"),
    ("Which variables contribute to this failure?", "contributing", "causal_engine"),
    ("What happens if coolant pressure increases by 5%?", "what_if", "whatif_engine"),
    ("What if I reduce the machine load by 10%?", "what_if", "whatif_engine"),
    ("What happens if temperature decreases by 10%?", "what_if", "whatif_engine"),
    ("what if i raised the shaft speed by 3 percent", "what_if", "whatif_engine"),
    ("Explain the causal graph.", "explain_graph", "causal_engine"),
    ("What does this arrow mean?", "graph_arrow", "causal_engine"),
    ("Explain the relationship between temperature and pressure.", "graph_relationship", "causal_engine"),
    ("Why are coolant pressure and motor current connected?", "graph_relationship", "causal_engine"),
    ("Which sensor is potentially unreliable?", "sensor_integrity", "sensor_integrity"),
    ("Why is this sensor suspicious?", "sensor_integrity", "sensor_integrity"),
    ("Is the temperature reading consistent with other sensors?", "sensor_consistency", "sensor_integrity"),
    ("What is a robotic arm?", "equipment", "equipment_docs"),
    ("How does a robotic arm work?", "equipment", "equipment_docs"),
    ("What is a gripper?", "equipment", "equipment_docs"),
    ("How does the CNC machine work?", "equipment", "equipment_docs"),
    ("What does the conveyor do?", "equipment", "equipment_docs"),
    ("What are the functions of robot joints?", "equipment", "equipment_docs"),
    ("How does the inspection station work?", "equipment", "equipment_docs"),
    ("What is coolant pressure?", "variable_definition", "equipment_docs"),
    ("Why is Machine M-01 overheating?", "why", "causal_engine"),
    ("What is happening with Machine M-01?", "machine_status", "machine_state"),
    ("Why is the robot stopping?", "robot_stopping", "machine_state"),
    ("What can you do?", "capabilities", "assistant"),
    ("Until when can this failure be prevented?", "preventability", "preventability_engine"),
    ("When is the point of no return?", "preventability", "preventability_engine"),
    ("Can this failure still be prevented?", "preventability", "preventability_engine"),
]


@pytest.mark.parametrize(("question", "kind", "source"), ROUTES)
def test_routing_by_meaning_not_by_example(client: TestClient, question: str, kind: str, source: str) -> None:
    a = ask(client, question)
    assert a["kind"] not in ("unknown", "unsupported"), (question, a["text"])
    assert (a["kind"], a["source"]) == (kind, source), (question, a)


def test_equipment_answers_are_labelled_documentation_and_carry_no_machine_numbers(client: TestClient) -> None:
    a = ask(client, "How does a robotic arm work?")
    assert a["source"] == "equipment_docs" and "not a reading from a real plant" in a["text"]
    assert "Equipment documentation" in a["source_label"] and a["facts"]["topic"] == "robot_arm"
    assert "%" not in a["text"]  # no risk or measurement presented in documentation


def test_robot_question_does_not_pretend_to_know_the_robot_state(client: TestClient) -> None:
    a = ask(client, "Why is the robot stopping?")
    assert a["facts"]["robot_state_available"] is False and "visual simulation" in a["text"]


# ----------------------------------------------------------------------------------------------- what-if numbers
def test_what_if_numbers_come_from_the_whatif_engine(client: TestClient) -> None:
    a = ask(client, "What happens if coolant pressure increases by 5%?")
    direct = client.post("/whatif", json={"var": "coolant_pressure", "delta_pct": 5}).json()
    assert a["facts"]["change_pct"] == 5 and a["facts"]["variable"] == "coolant_pressure"
    assert int(a["facts"]["failure_probability_after_pct"]) == round(100 * direct["risk"]["value"])
    assert "model prediction" in a["text"] and "not a measurement" in a["text"]
    down = ask(client, "What if I reduce the machine load by 10%?")
    assert down["facts"]["change_pct"] == -10 and down["intent"]["delta_pct"] == -10


@pytest.mark.parametrize(
    ("question", "needle"),
    [
        ("What if I reduce the machine load?", "By how much"),
        ("Predict the impact of changing this variable.", "Which parameter"),
        ("What happens if coolant increases by 5%?", "coolant pressure or coolant flow"),
        ("What happens if motor current is reduced by 5%?", "not something an operator can set"),
        ("What happens if coolant pressure increases by 50%?", "up to ±20%"),
    ],
)
def test_incomplete_or_invalid_what_if_asks_instead_of_guessing(client: TestClient, question: str, needle: str) -> None:
    a = ask(client, question)
    assert a["kind"] == "clarify" and needle in a["text"] and a["needs_clarification"] is True, a


# -------------------------------------------------------------------------------- recommendations and guardian (incident)
def test_recommendation_questions(incident: TestClient) -> None:
    svc = incident.svc  # type: ignore[attr-defined]
    recs = svc.incident.result.recommendations
    cheapest = min(recs, key=lambda r: r.cost)
    a = ask(incident, "Which intervention has the lowest cost?")
    assert (a["kind"], a["source"]) == ("lowest_cost", "recommendation_engine")
    assert a["facts"]["rec_id"] == cheapest.rec_id and a["facts"]["cost"] == cheapest.cost
    assert "cost units, not money" in a["text"]
    s = ask(incident, "Which intervention is safest?")
    assert (s["kind"], s["source"]) == ("safest", "safety_guardian") and s["facts"]["decision"] in ("APPROVED", "WARNING", "HUMAN_REVIEW", "REJECTED")
    c = ask(incident, "Compare available fixes")
    assert c["kind"] == "compare_fixes" and len(c["facts"]["options"]) >= 1
    w = ask(incident, "Why was this intervention recommended?")
    assert w["kind"] == "why_recommended" and "Causal path used" in w["text"]
    r = ask(incident, "What do you recommend?")
    assert r["kind"] == "why_recommended" and r["text"].startswith("Recommended:")


@pytest.mark.parametrize(
    "question",
    ["Is this recommendation approved?", "Why did the Safety Guardian reject this fix?", "Can this recommendation be executed?", "Is the recommended fix approved by the Safety Guardian?"],
)
def test_guardian_verdict_is_quoted_and_never_upgraded(incident: TestClient, question: str) -> None:
    svc = incident.svc  # type: ignore[attr-defined]
    lead = next((r for r in svc.incident.result.recommendations if r.executable), svc.incident.result.recommendations[0])
    a = ask(incident, question)
    assert a["source"] == "safety_guardian" and a["kind"] == "guardian"
    decision = lead.safety.decision.value
    assert a["facts"]["decision"] == decision and a["facts"]["executable"] == bool(lead.safety.executable)
    if decision != "APPROVED":
        assert "'APPROVED'" not in a["text"]
    if not lead.safety.executable:
        assert "not executable" in a["text"] or "did not reject" in a["text"]


def test_guardian_limits_are_the_backends_violations(incident: TestClient) -> None:
    svc = incident.svc  # type: ignore[attr-defined]
    lead = next((r for r in svc.incident.result.recommendations if r.executable), svc.incident.result.recommendations[0])
    a = ask(incident, "What limits were violated?")
    assert a["kind"] == "guardian_limits" and a["facts"]["violated"] == [str(v) for v in lead.safety.violated]


def test_preventability_text_is_labelled_as_a_model_estimate(incident: TestClient) -> None:
    a = ask(incident, "Can this failure still be prevented?")
    assert a["source"] == "preventability_engine" and "model estimate" in a["text"].lower()


# ----------------------------------------------------------------------------------------------- machines
def test_machine_questions(client: TestClient) -> None:
    assert client.post("/machines/M-02/start").status_code == 200
    try:
        cmp_ = ask(client, "Compare M-01 and M-02")
        assert cmp_["kind"] == "machine_compare" and set(cmp_["facts"]["machines"]) == {"M-01", "M-02"}
        assert "prediction, not a measurement" in cmp_["text"]
        top = ask(client, "Which machine has the highest risk?")
        assert top["kind"] == "machine_highest" and top["facts"]["machine"] in ("M-01", "M-02")
        other = ask(client, "What is happening with Machine M-02?")
        assert other["kind"] == "machine_status" and "M-02" in other["text"]
        wrong = ask(client, "Why is machine M-01 overheating?", machine="M-02")
        assert wrong["kind"] == "clarify" and "M-02" in wrong["text"]
        own = ask(client, "Why is motor current high?", machine="M-02")
        assert own["intent"]["machine"] == "M-02"
        ghost = ask(client, "What is happening with Machine M-07?")
        assert ghost["kind"] == "clarify" and "M-07" in ghost["text"]
    finally:
        client.post("/machines/M-02/stop")


# --------------------------------------------------------------------------- follow-ups, ambiguity, refusals, unknowns
def test_follow_up_questions_use_the_previous_turn(client: TestClient) -> None:
    first = ask(client, "What happens if coolant pressure increases by 5%?")
    again = ask(client, "And for 10%?", first["context"])
    assert again["kind"] == "what_if" and again["facts"]["change_pct"] == 10 and again["facts"]["variable"] == "coolant_pressure" and again["intent"]["follow_up"]
    why = ask(client, "Why is vibration abnormal?")
    other = ask(client, "What about temperature?", why["context"])
    assert other["kind"] == "why" and other["facts"]["variable"] == "temperature"
    bare = ask(client, "why?", why["context"])
    assert bare["kind"] == "why" and bare["facts"]["variable"] == "vibration"


def test_without_context_a_bare_follow_up_is_not_guessed(client: TestClient) -> None:
    a = ask(client, "And for 10%?")
    assert a["kind"] in ("unknown", "clarify") and a["needs_clarification"] is True


def test_ambiguous_questions_ask_for_clarification(client: TestClient) -> None:
    a = ask(client, "temperature")
    assert a["kind"] == "clarify" and a["follow_ups"] and a["facts"]["variable"] == "temperature"
    b = ask(client, "tell me about M-01")
    assert b["kind"] in ("machine_status", "clarify")


def test_actions_are_refused_and_nonsense_is_not_answered(client: TestClient) -> None:
    a = ask(client, "Apply a 10% increase to coolant pressure")
    assert a["kind"] == "refuse_action" and "never change the machine" in a["text"]
    n = ask(client, "qwerty zxcv blorp")
    assert n["kind"] == "unknown" and n["needs_clarification"] is True and n["follow_ups"]
    assert "could not tell what you are asking" in n["text"]


def test_every_answer_has_a_truthful_source_label(client: TestClient) -> None:
    for question, _, source in ROUTES[:12]:
        a = ask(client, question)
        assert a["source"] == source
        assert a["source"] != "equipment_docs" or a["facts"].get("topic")


def test_graph_relationship_reports_only_learned_links(client: TestClient) -> None:
    svc = client.svc  # type: ignore[attr-defined]
    a = ask(client, "Explain the relationship between coolant pressure and motor current")
    learned = {(e.source, e.target) for e in svc.twin.graph.cross_edges()}
    for link in a["facts"].get("direct_links", []):
        assert (link["from"], link["to"]) in learned
    if not a["facts"].get("direct_links") and not a["facts"].get("path"):
        assert "no learned link" in a["text"] and "does not prove" in a["text"]


def test_nonsense_after_a_real_answer_does_not_inherit_its_intent(client: TestClient) -> None:
    graph = ask(client, "Explain the causal graph")
    junk = ask(client, "qwerty zxcv blorp", graph["context"])
    assert junk["kind"] == "unknown" and junk["source"] == "assistant" and junk["needs_clarification"] is True


def test_bare_coolant_stays_ambiguous_even_after_a_what_if(client: TestClient) -> None:
    first = ask(client, "What happens if coolant pressure increases by 5%?")
    again = ask(client, "coolant", first["context"])
    assert again["kind"] == "clarify" and "coolant pressure or coolant flow" in again["text"]

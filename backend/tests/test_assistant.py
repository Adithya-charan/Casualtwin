"""Operator intents, LLM fallback and acceptance checks."""

from __future__ import annotations

import sys
import types
from typing import Any

import pytest

from causaltwin.explain.intents import parse_intent
from causaltwin.explain.narrator import Narrator, check, narrate
from causaltwin.explain.templates import render

FACTS: dict[str, Any] = {
    "failure_probability_now_pct": 80, "target_probability_pct": 30,
    "recommendation": {
        "kind": "single", "summary": "raise coolant pressure by 7%",
        "actions": [{"variable": "coolant_pressure", "label": "Coolant Pressure", "change_pct": 7.0, "unit": "bar"}],
        "predicted_failure_probability_pct": 20, "interval_low_pct": 10, "interval_high_pct": 30,
        "risk_reduction_pct": 60, "meets_target": True, "cost": 7.0, "safe": True,
    },
    "causal_path": [], "ineffective": [], "side_effects": [],
    "confidence": {"score_pct": 90, "stability_floor_pct": 60, "refutations": {}},
    "low_confidence_reasons": [],
}


@pytest.mark.parametrize(("text", "name", "variable"), [
    ("Why is Machine M-01 overheating?", "why", "temperature"),
    ("What is causing the increase in vibration?", "why", "vibration"),
    ("What happens if coolant pressure increases?", "clarify", "coolant_pressure"),
    ("What happens if coolant pressure increases by 5%?", "what_if", "coolant_pressure"),
    ("Why is machine M-03 overheating?", "clarify", None),
    ("What happens if coolant rises by 5%?", "clarify", None),
    ("Increase coolant pressure by 10%", "refuse_action", None),
    ("Explain the causal graph in simple language.", "explain_graph", None),
    ("Which intervention has the lowest cost?", "other", None),
])
def test_intents(text: str, name: str, variable: str | None) -> None:
    intent = parse_intent(text)
    assert (intent.name, intent.variable) == (name, variable)


class _Fake(Narrator):
    def __init__(self, reply: str | None) -> None:
        super().__init__(None)
        self.error = ""
        self.reply = reply

    def generate(self, facts: dict[str, Any]) -> str | None:
        return self.reply


def test_narration_accepts_grounded_text_and_rejects_invented_numbers() -> None:
    good = "Raise Coolant Pressure by 7%; risk falls from 80% to 20%."
    assert narrate(FACTS, _Fake(good))["status"] == "accepted"
    bad = narrate(FACTS, _Fake("Raise Coolant Pressure by 7%; risk falls to 3%."))
    assert (bad["status"], bad["source"]) == ("rejected", "template")
    assert not check("Everything looks fine.", FACTS)[0]
    for wrong in ("**Coolant Pressure** by 7%, risk 20%.", "Raise Coolant Pressure by 7 bar; risk 20%.",
                  "Raise Coolant Pressure by 7% at $7; risk 20%.", "Raise Coolant Pressure by 7%; risk 20%"):
        assert not check(wrong, FACTS)[0], wrong


def test_missing_model_falls_back_to_template() -> None:
    out = narrate(FACTS, Narrator("no/such/dir"))
    assert (out["status"], out["source"]) == ("unavailable", "template") and out["text"] and out["reason"]
    assert narrate(FACTS, _Fake(None))["status"] == "failed"


def test_robust_answer_does_not_call_a_fallback_plan_robust() -> None:
    import numpy as np

    from causaltwin.explain.qa import ask_with_context

    context = {"robust": {"no_plan_robust_everywhere": True, "n_variants": 10, "standard": None,
                          "robust": {"label": "coolant_pressure +16%", "worst_risk": 0.45, "robustness": 0.7}}}

    class _Twin:
        names = ("coolant_pressure",)

    text = ask_with_context("Compare the standard and robust recommendations", _Twin(), np.ones((1, 1)), context).text
    assert text.startswith("No plan clears the threshold") and "70%" in text and "45%" in text


def test_timeout_falls_back_even_if_the_partial_text_looks_valid() -> None:
    slow = _Fake("Raise Coolant Pressure by 7%; risk falls from 80% to 20%.")
    slow.timed_out = True
    out = narrate(FACTS, slow)
    assert (out["status"], out["source"]) == ("timeout", "template")


def test_a_failed_call_does_not_disable_the_model(monkeypatch: pytest.MonkeyPatch) -> None:
    # the model never loads here, so a stand-in keeps this test running where torch is not installed (CI)
    monkeypatch.setitem(sys.modules, "torch", types.ModuleType("torch"))
    class _Flaky(Narrator):
        def __init__(self) -> None:
            super().__init__(None)
            self.error = ""
            self.calls = 0

        def _load(self) -> None:
            self.calls += 1
            raise RuntimeError("out of memory")

    flaky = _Flaky()
    for _ in range(2):
        out = narrate(FACTS, flaky)
        assert (out["status"], out["source"]) == ("failed", "template") and "out of memory" in out["reason"]
    assert flaky.calls == 2 and flaky.available


@pytest.mark.parametrize(("reply", "status"), [
    ("", "failed"),  # empty output
    ('{"summary": ', "rejected"),  # malformed output
    ("Raise Coolant Pressure by 7%; risk falls from 80% to", "rejected"),  # cut off
    ("Raise Flux Capacitor by 7%; risk falls from 80% to 20%.", "rejected"),  # action not named
])
def test_unusable_output_shows_exactly_the_template(reply: str, status: str) -> None:
    out = narrate(FACTS, _Fake(reply))
    assert (out["status"], out["source"]) == (status, "template")
    assert out["text"] == render(FACTS, 0) and out["reason"]


# --- Safety Guardian consistency: the Assistant must restate the backend verdict, never upgrade it ---

_REVIEW_REASON = "the upper uncertainty bound of the predicted risk is still above the threshold"


def _review_facts() -> dict[str, Any]:
    from copy import deepcopy

    facts = deepcopy(FACTS)
    facts["recommendation"].update(predicted_failure_probability_pct=27, interval_low_pct=23, interval_high_pct=32)
    facts["guardian"] = {"decision": "HUMAN_REVIEW", "executable": False, "reasons": [_REVIEW_REASON]}
    return facts


def test_facts_carry_the_backend_guardian_verdict() -> None:
    from types import SimpleNamespace as NS

    from causaltwin.explain.facts import build_facts
    from causaltwin.safety.guardian import Decision, SafetyReport

    band = NS(value=0.27, low=0.23, high=0.32)
    rec = NS(kind="single", plan=(), risk_after=band, reduction=NS(value=0.5), meets_threshold=True, cost=7.0, safe=True,
             causal_path=[], side_effects=[], confidence=0.8, refutations=[], low_confidence=[],
             safety=SafetyReport(Decision.HUMAN_REVIEW, [], [_REVIEW_REASON], [], False))
    result = NS(risk_now=NS(value=0.8), threshold=0.3, ineffective=[])
    facts = build_facts(result, rec)  # type: ignore[arg-type]
    assert facts["guardian"] == {"decision": "HUMAN_REVIEW", "executable": False, "reasons": [_REVIEW_REASON]}
    rec.safety = None
    assert "guardian" not in build_facts(result, rec)  # type: ignore[arg-type]


def test_diagnosis_never_calls_a_human_review_plan_safe() -> None:
    from causaltwin.explain.diagnosis import build_diagnosis

    d = build_diagnosis(_review_facts(), 80, [], {}, {"text": "", "source": "template", "model": "none", "status": "x", "reason": "", "latency_ms": 0})
    text = f"{d.why_preferred} {d.recommendation}".lower()
    assert "human review" in text and "not approved" in text
    assert "within the declared" not in text and "within safe" not in text and "approved, every" not in text
    assert _REVIEW_REASON in d.why_preferred
    assert any("23–32%" in u and "30% target" in u for u in d.uncertainty)  # the bound comes from the backend facts


def test_template_and_rejected_llm_text_state_the_guardian_verdict() -> None:
    facts = _review_facts()
    assert "human review required" in render(facts, 0)
    claim = "Raise Coolant Pressure by 7%; risk falls to 27%. This is within safe operating ranges."
    out = narrate(facts, _Fake(claim))
    assert (out["status"], out["source"]) == ("rejected", "template")
    assert out["text"] == render(facts, 0)
    assert "Safety Guardian: human review required" in out["text"]
    honest = "Raise Coolant Pressure by 7%; risk falls from 80% to 27%, but a person must review it first."
    assert narrate(facts, _Fake(honest))["status"] == "accepted"


def test_approved_plan_may_still_be_called_safe() -> None:
    facts = _review_facts()
    facts["guardian"] = {"decision": "APPROVED", "executable": True, "reasons": ["every checked constraint holds"]}
    assert narrate(facts, _Fake("Raise Coolant Pressure by 7%; risk falls to 27%, within safe operating ranges."))["status"] == "accepted"


def test_guardian_question_quotes_the_backend_verdict_and_never_upgrades_it() -> None:
    """Regression: the assistant reported 'unsupported' for Guardian questions; it must quote the verdict."""
    from types import SimpleNamespace

    import numpy as np

    from causaltwin.explain.qa import ask_with_context

    def lead(executable: bool, decision: str, reasons: list[str]) -> SimpleNamespace:
        iv = SimpleNamespace(var="coolant_pressure", delta_pct=5.0, delay=0)
        report = SimpleNamespace(decision=SimpleNamespace(value=decision), executable=executable, reasons=reasons)
        return SimpleNamespace(rec_id="r1", plan=(iv,), executable=executable, safety=report)

    class _Twin:
        names = ("coolant_pressure",)

    for executable, decision, reasons in ((True, "approved", []), (False, "human_review", ["rate limit exceeded"])):
        inc = SimpleNamespace(result=SimpleNamespace(recommendations=[lead(executable, decision, reasons)]))
        ans = ask_with_context("Is the recommended fix approved by the Safety Guardian?", _Twin(), np.ones((1, 1)), {"incident": inc})  # type: ignore[arg-type]
        assert ans.kind == "guardian"
        assert decision in ans.text
        assert ("not executable" in ans.text) == (not executable)
    # no incident: say so instead of inventing a verdict
    none = ask_with_context("Is it approved by the guardian?", _Twin(), np.ones((1, 1)), {})  # type: ignore[arg-type]
    assert none.kind == "guardian" and "no active recommendation" in none.text.lower()

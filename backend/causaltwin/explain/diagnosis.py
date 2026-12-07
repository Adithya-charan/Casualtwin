"""Structured diagnosis: ten operator questions answered from engine results only."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel

from causaltwin.explain.facts import Facts
from causaltwin.explain.templates import guardian_sentence


class Summary(BaseModel):
    """The prose paragraph and how it was produced."""

    text: str
    source: str
    model: str
    status: str
    reason: str
    latency_ms: int


class Diagnosis(BaseModel):
    """Everything shown on the diagnosis view; numbers come from the backend, never the LLM."""

    machine: str = "M-01"
    label: str = "Predicted (model), simulated machine"
    why_failing: str
    causal_links: list[str]
    evidence: list[str]
    root_cause: str
    recommendation: str
    why_preferred: str
    alternatives: list[str]
    counterfactual: str
    uncertainty: list[str]
    preventability: str
    summary: Summary


LIMITATIONS = (
    "Causal links are learned from simulated observational data; hidden confounders cannot be ruled out.",
    "Intervention outcomes are model predictions until verified in the simulator.",
)


def build_diagnosis(
    facts: Facts | None,
    risk_pct: int,
    readings: list[str],
    preventability: dict[str, Any],
    summary: dict[str, Any],
) -> Diagnosis:
    """Assemble the report; ``facts`` is ``None`` when the engine proposes no intervention."""
    point = preventability.get("point_of_no_return") or {}
    if point.get("seconds_before_failure") is not None:
        window = f"Model point of no return: {point['seconds_before_failure']:g} s before the projected failure."
    else:
        window = str(preventability.get("message") or preventability.get("status") or "Not available.")
    if facts is None:
        return Diagnosis(
            why_failing=f"Current failure probability is {risk_pct}%. No intervention is proposed.",
            causal_links=[], evidence=readings, root_cause="No upstream cause is attributed right now.",
            recommendation="None.", why_preferred="Not applicable.", alternatives=[],
            counterfactual="No intervention to simulate.", uncertainty=list(LIMITATIONS),
            preventability=window, summary=Summary(**summary),
        )
    rec = facts["recommendation"]
    blame = facts.get("root_cause_blame", [])
    conf = facts["confidence"]
    alternatives = [
        f"{i['label']}: best change {i['best_change_pct']:+g}% reduces risk by only {i['risk_reduction_pct']} points."
        for i in facts.get("ineffective", [])
    ]
    base = facts.get("baseline")
    if base:
        alternatives.append(
            f"SHAP baseline: {base['label']} {base['change_pct']:+g}%, predicted risk "
            f"{base['predicted_failure_probability_pct']}%."
        )
    failed = [n for n, v in conf.get("refutations", {}).items() if v != "passed"]
    guardian = facts.get("guardian")
    bound = (
        [f"Predicted risk {rec['predicted_failure_probability_pct']}% (interval {rec['interval_low_pct']}–"
         f"{rec['interval_high_pct']}%) against the {facts['target_probability_pct']}% target."]
        if guardian and guardian.get("decision") == "HUMAN_REVIEW" else []
    )
    return Diagnosis(
        why_failing=(
            f"Failure probability is {facts['failure_probability_now_pct']}% "
            f"(target below {facts['target_probability_pct']}%)."
        ),
        causal_links=[
            f"{e['from_label']} → {e['to_label']} (lag {e['lag_steps']} steps, bootstrap stability {e['stability_pct']}%)"
            for e in facts.get("causal_path", [])
        ],
        evidence=readings,
        root_cause=", ".join(f"{b['label']} {b['share_pct']}%" for b in blame) or "No blame attribution available.",
        recommendation=(
            f"{rec['summary']} (cost {rec['cost']}). Advisory only: nothing is executed automatically."
            + (" Not approved for execution by the Safety Guardian." if guardian and not guardian.get("executable") else "")
        ),
        why_preferred=(
            f"Among the searched plans it reduces risk by {rec['risk_reduction_pct']} points at cost {rec['cost']}; "
            f"target {'met' if rec['meets_target'] else 'NOT met'}; "
            + (
                guardian_sentence(guardian)
                if guardian
                else f"{'within' if rec['safe'] else 'OUTSIDE'} the declared operating ranges (no Safety Guardian verdict attached)."
            )
        ),
        alternatives=alternatives,
        counterfactual=(
            f"With the change, predicted failure probability is {rec['predicted_failure_probability_pct']}% "
            f"(interval {rec['interval_low_pct']}–{rec['interval_high_pct']}%)."
        ),
        uncertainty=[
            f"Confidence score {conf['score_pct']}%.",
            *bound,
            *([f"Failed refutation checks: {', '.join(failed)}."] if failed else []),
            *[str(r) for r in facts.get("low_confidence_reasons", [])],
            *LIMITATIONS,
        ],
        preventability=window,
        summary=Summary(**summary),
    )

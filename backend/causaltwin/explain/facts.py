"""Build the strict ``facts`` JSON that every explanation (template or LLM) is generated from.

The facts object is the single source of truth: an explanation may only state numbers and name
variables that appear in it. All probabilities are expressed in percent (integers) and all
changes in percent (one decimal), so text, validator and training data share one numeric format.
"""

from __future__ import annotations

from typing import Any

from causaltwin.explain.attribution import PostMortem
from causaltwin.recommender.search import (
    MIN_EDGE_STABILITY,
    Recommendation,
    RecommendResult,
    describe,
)
from causaltwin.simulator.spec import SPEC_BY_NAME, TARGET

Facts = dict[str, Any]


def label(var: str) -> str:
    """Human-readable name of a variable."""
    spec = SPEC_BY_NAME.get(var)
    return spec.label if spec else var


def pct(p: float) -> int:
    """Probability in percent, rounded to an integer."""
    return round(100.0 * p)


def _change(x: float) -> float:
    return round(float(x), 1)


def _edge(e: Any) -> dict[str, Any]:
    return {
        "from": e.source,
        "from_label": label(e.source),
        "to": e.target,
        "to_label": label(e.target),
        "lag_steps": int(e.lag),
        "stability_pct": pct(e.confidence),
    }


def build_facts(
    result: RecommendResult,
    rec: Recommendation,
    postmortem: PostMortem | None = None,
    baseline: dict[str, Any] | None = None,
) -> Facts:
    """Facts for one recommendation (plus optional post-mortem and baseline comparison)."""
    actions = [
        {
            "variable": iv.var,
            "label": label(iv.var),
            "change_pct": _change(iv.delta_pct),
            "unit": SPEC_BY_NAME[iv.var].unit,
        }
        for iv in rec.plan
    ]
    facts: Facts = {
        "failure_probability_now_pct": pct(result.risk_now.value),
        "target_probability_pct": pct(result.threshold),
        "recommendation": {
            "kind": rec.kind,
            "summary": describe(rec.plan),
            "actions": actions,
            "predicted_failure_probability_pct": pct(rec.risk_after.value),
            "interval_low_pct": pct(rec.risk_after.low),
            "interval_high_pct": pct(rec.risk_after.high),
            "risk_reduction_pct": pct(rec.reduction.value),
            "meets_target": bool(rec.meets_threshold),
            "cost": round(rec.cost, 1),
            "safe": bool(rec.safe),
        },
        "causal_path": [_edge(e) for e in rec.causal_path],
        "ineffective": [
            {
                "variable": i.var,
                "label": label(i.var),
                "best_change_pct": _change(i.best_delta_pct),
                "risk_reduction_pct": pct(i.best_reduction),
            }
            for i in result.ineffective[:4]
        ],
        "side_effects": [
            {"variable": s.var, "label": label(s.var), "change_pct": _change(s.change_pct)}
            for s in rec.side_effects[:3]
            if abs(s.change_pct) >= 1.0 and s.var != TARGET
        ],
        "confidence": {
            "score_pct": pct(rec.confidence),
            "stability_floor_pct": pct(MIN_EDGE_STABILITY),
            "refutations": {r.name: ("passed" if r.passed else "failed") for r in rec.refutations},
        },
        "low_confidence_reasons": list(rec.low_confidence),
    }
    if rec.safety is not None:
        # the backend Safety Guardian's own verdict; explanations must never restate or recompute it
        facts["guardian"] = {
            "decision": rec.safety.decision.value,
            "executable": bool(rec.safety.executable),
            "reasons": [str(r) for r in rec.safety.reasons],
        }
    if postmortem and postmortem.blame:
        facts["root_cause_blame"] = [
            {"variable": b.var, "label": label(b.var), "share_pct": pct(b.share)}
            for b in postmortem.blame[:3]
        ]
    if baseline:
        facts["baseline"] = {
            "variable": baseline["variable"],
            "label": label(str(baseline["variable"])),
            "change_pct": _change(float(baseline["delta_pct"])),
            "predicted_failure_probability_pct": pct(float(baseline["predicted_risk"])),
        }
    return facts


def variables_in(facts: Facts) -> set[str]:
    """Every variable id mentioned anywhere in ``facts``."""
    found: set[str] = set()

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            for key, value in node.items():
                if key in {"variable", "from", "to"} and isinstance(value, str):
                    found.add(value)
                walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(facts)
    return {v for v in found if v in SPEC_BY_NAME}

"""Ask CausalTwin: narrow natural-language questions answered only from engine facts.

Supported questions: *why is <variable> high/low*, *what happens if I change <variable> by N%*,
*what is the root cause*. Matching is keyword-based and intentionally narrow: anything else gets
an explicit "I can only answer ..." reply instead of a guess. Answers are built from facts, so
every number is checkable, and (if a local LLM is configured) validated like any explanation.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.explain.facts import label, pct
from causaltwin.recommender.search import describe
from causaltwin.scm.model import Intervention
from causaltwin.simulator.spec import SPEC_BY_NAME, TARGET
from causaltwin.twin import TwinModel

Array = NDArray[np.float64]
_ALIASES = {
    "pressure": "coolant_pressure", "coolant": "coolant_pressure", "flow": "coolant_flow",
    "current": "motor_current", "speed": "rpm", "lubricant": "lubricant_level",
    "wear": "bearing_wear", "noise": "acoustic_noise", "power": "power_draw",
    "temp": "temperature", "failure": TARGET, "risk": TARGET,
}
_SUPPORTED = (
    "I can answer: 'Why is <variable> high/low?', 'What happens if I change <variable> by N%?' "
    "and 'What is the root cause?', 'Which intervention has the lowest cost?', "
    "'Which sensor is potentially unreliable?', 'Is the fix approved by the Safety Guardian?', 'Until when can this failure be prevented?', "
    "and 'Compare the standard and robust recommendations'."
)


@dataclass
class Answer:
    """A grounded answer with the facts it was built from."""

    text: str
    facts: dict[str, Any]
    kind: str

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {"text": self.text, "facts": self.facts, "kind": self.kind}


def find_variable(question: str) -> str | None:
    """The variable a question is about, by id, label or common alias."""
    q = question.lower().replace("_", " ")
    for name, spec in SPEC_BY_NAME.items():
        if name.replace("_", " ") in q or spec.label.lower() in q:
            return name
    for alias, name in _ALIASES.items():
        if re.search(rf"\b{alias}\b", q):
            return name
    return None


def ask(question: str, twin: TwinModel, history: Array) -> Answer:
    """Answer ``question`` about the machine whose recent readings are ``history``."""
    q = question.lower()
    var = find_variable(question)
    now = {n: float(history[-1, i]) for i, n in enumerate(twin.names)}
    if "root cause" in q:
        pm = twin.postmortem(history)
        facts: dict[str, Any] = pm.to_dict()
        if not pm.blame:
            return Answer("No upstream cause currently explains the failure risk.", facts, "root_cause")
        top = pm.blame[0]
        text = (
            f"The main root cause is {label(top.var)} ({pct(top.share)}% of the risk). "
            f"It is {top.observed:.2f} now versus a healthy {top.healthy:.2f}."
        )
        return Answer(text, facts, "root_cause")
    m = re.search(r"(?:by|to)\s*([-+]?\d+(?:\.\d+)?)\s*%", q)
    if m and var and ("what if" in q or "what happens" in q or "change" in q or "raise" in q
                      or "reduce" in q or "increase" in q or "lower" in q):
        delta = float(m.group(1))
        if any(w in q for w in ("reduce", "lower", "decrease", "drop")) and delta > 0:
            delta = -delta
        res = twin.whatif(history, (Intervention(var, delta),))
        facts = {
            "variable": var, "change_pct": delta,
            "failure_probability_before_pct": pct(res.baseline_risk.value),
            "failure_probability_after_pct": pct(res.risk.value),
        }
        verb = "raising" if delta > 0 else "lowering"
        text = (
            f"{verb.capitalize()} {label(var)} by {abs(delta):g}% is predicted to move the failure "
            f"probability from {facts['failure_probability_before_pct']}% to "
            f"{facts['failure_probability_after_pct']}%."
        )
        return Answer(text, facts, "what_if")
    if var and re.search(r"\bwhy\b", q):
        causes = []
        for e in twin.graph.parents(var, include_autocorrelation=False):
            causes.append(
                {
                    "variable": e.source, "lag_steps": e.lag, "strength": round(e.strength, 2),
                    "stability_pct": pct(e.confidence), "now": round(now[e.source], 2),
                    "healthy": round(twin.healthy[e.source], 2),
                }
            )
        causes.sort(key=lambda c: -abs(float(str(c["strength"]))))
        causes = causes[:3]
        facts = {
            "variable": var, "now": round(now[var], 2), "healthy": round(twin.healthy[var], 2),
            "causes": causes,
        }
        if not causes:
            return Answer(
                f"{label(var)} has no learned causes in the current causal graph.", facts, "why"
            )
        direction = "high" if now[var] > twin.healthy[var] else "low"
        parts = ", ".join(
            f"{label(str(c['variable']))} (lag {c['lag_steps']} steps, effect {c['strength']:+.2f}, "
            f"stability {c['stability_pct']}%)"
            for c in causes
        )
        text = (
            f"{label(var)} is {direction} ({facts['now']} vs healthy {facts['healthy']}). "
            f"Its learned causes are: {parts}."
        )
        return Answer(text, facts, "why")
    return Answer(_SUPPORTED, {}, "unsupported")


def ask_with_context(
    question: str,
    twin: TwinModel,
    history: Array,
    context: dict[str, Any] | None = None,
) -> Answer:
    """Answer operator questions using live service evidence where available."""
    ctx = context or {}
    q = question.lower()
    base = ask(question, twin, history)
    if base.kind != "unsupported":
        return base

    if any(term in q for term in ("guardian", "approved", "approve", "safe to", "executable", "allowed to")):
        inc = ctx.get("incident")
        recs = inc.result.recommendations if inc else []
        if not recs:
            return Answer("There is no active recommendation for the Safety Guardian to review.",
                          {"intent": "guardian"}, "guardian")
        lead = next((r for r in recs if r.executable), recs[0])
        report = lead.safety
        if report is None:
            return Answer("The Safety Guardian has not reviewed the current recommendation yet.",
                          {"intent": "guardian", "rec_id": lead.rec_id}, "guardian")
        # the verdict is the backend's own: quoted, never recomputed or upgraded to "approved"
        decision = report.decision.value
        reasons = [str(x) for x in report.reasons]
        facts = {"intent": "guardian", "rec_id": lead.rec_id, "decision": decision,
                 "executable": bool(report.executable), "reasons": reasons}
        text = f"The Safety Guardian's decision for {describe(lead.plan)} is '{decision}'"
        text += " (executable)." if report.executable else " (not executable in the simulator)."
        if reasons:
            text += " Reasons: " + "; ".join(reasons) + "."
        return Answer(text, facts, "guardian")

    if any(term in q for term in ("lowest cost", "cheapest", "least cost")):
        inc = ctx.get("incident")
        if inc:
            recommendations = inc.result.recommendations
            if recommendations:
                top = min(recommendations, key=lambda rec: rec.cost)
                facts = {
                    "intent": "lowest_cost",
                    "recommendation_id": top.rec_id,
                    "cost": top.cost,
                    "risk_before": top.risk_before,
                    "risk_after": top.risk_after.value,
                    "actions": [{"var": iv.var, "delta_pct": iv.delta_pct} for iv in top.plan],
                }
                actions = ", ".join(f"{iv.var} {iv.delta_pct:+g}% " for iv in top.plan)
                return Answer(
                    f"The lowest-cost executable recommendation is {actions.strip()}, "
                    f"with cost {top.cost:g} and predicted failure risk "
                    f"{pct(top.risk_after.value)}%.",
                    facts,
                    "lowest_cost",
                )
        return Answer("No active incident has a cost-ranked recommendation.", {"intent": "lowest_cost"}, "lowest_cost")

    if any(term in q for term in ("unreliable", "lying sensor", "sensor fault", "sensor integrity")):
        integrity = ctx.get("integrity")
        if integrity:
            suspects = [
                sensor["var"] for sensor in integrity.get("sensors", [])
                if sensor.get("status") in ("sensor_fault_suspected", "ambiguous")
            ]
            if suspects:
                facts = {"intent": "sensor_integrity", "suspected_sensors": suspects}
                return Answer(
                    f"Potentially unreliable sensors: {', '.join(suspects)}.",
                    facts,
                    "sensor_integrity",
                )
            facts = {"intent": "sensor_integrity", "suspected_sensors": []}
            return Answer("No sensor is currently classified as a probable sensor fault.", facts, "sensor_integrity")

    if "prevent" in q and any(term in q for term in ("until", "long", "point", "window")):
        preventability = ctx.get("preventability")
        if preventability:
            status = preventability.get("status")
            point = preventability.get("point_of_no_return")
            if point:
                seconds = point.get("seconds_before_failure")
                facts = {"intent": "preventability", "status": status, "point_of_no_return": point}
                return Answer(
                    f"The model estimates the point of no return is {seconds:g} seconds "
                    "before the projected failure. This is a counterfactual model estimate.",
                    facts,
                    "preventability",
                )
            facts = {"intent": "preventability", "status": status}
            return Answer(
                str(preventability.get("message") or "The preventability window is currently unavailable."),
                facts,
                "preventability",
            )

    if "robust" in q or "standard" in q or "compare" in q:
        robust = ctx.get("robust")
        if robust:
            standard = robust.get("standard")
            robust_plan = robust.get("robust")
            facts = {
                "intent": "robust_comparison",
                "standard": standard,
                "robust": robust_plan,
                "no_plan_robust_everywhere": bool(robust.get("no_plan_robust_everywhere")),
                "n_variants": robust.get("n_variants"),
            }
            if robust.get("no_action_needed"):
                return Answer(
                    "No change is needed: current failure risk is below the target in every plausible graph.",
                    facts, "robust_comparison",
                )
            if robust_plan and robust.get("no_plan_robust_everywhere"):
                text = (
                    f"No plan clears the threshold under every plausible graph. The best available, "
                    f"{robust_plan['label']}, holds in {pct(robust_plan['robustness'])}% of "
                    f"{robust.get('n_variants')} variants and its worst-case risk is {pct(robust_plan['worst_risk'])}%."
                )
            elif robust_plan:
                text = (
                    f"The robust recommendation is {robust_plan['label']} with worst-case risk "
                    f"{pct(robust_plan['worst_risk'])}% across {robust.get('n_variants')} graph variants."
                )
            else:
                text = "No robust plan currently clears the threshold under every plausible graph."
            if robust_plan:
                text += " This plan has not had the confidence and refutation review; verify it before acting."
            if standard:
                text += f" The standard plan is {standard['label']}."
            return Answer(text, facts, "robust_comparison")

    return base

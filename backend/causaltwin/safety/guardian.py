"""Safety Guardian: every recommendation is reviewed before it can be offered as an action.

Decisions
---------
``APPROVED``      all hard limits hold, no meaningful trade-off, evidence is adequate.
``WARNING``       acceptable but with a stated trade-off (near a limit, large change, costly, ...).
``REJECTED``      at least one hard limit would be violated *by the intervention*.
``HUMAN_REVIEW``  no hard violation, but the evidence is too thin to decide alone.

Hard limits are judged on the structural model's forecast of the plan against the no-action
forecast over the same horizon; a limit the fault already breaks is not blamed on the fix.
Rejected recommendations are not executable: ``executable`` is False and the API refuses to
apply them.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.recommender.search import Recommendation, RecommendResult
from causaltwin.safety.limits import DEFAULT_LIMITS, SafetyLimits, throughput
from causaltwin.scm.model import Plan, Rollout, StructuralCausalModel
from causaltwin.simulator.spec import SPEC_BY_NAME, TARGET

Array = NDArray[np.float64]
_IGNORED = frozenset({TARGET, "failure_event"})


class Decision(StrEnum):
    """Guardian verdict."""

    APPROVED = "APPROVED"
    WARNING = "WARNING"
    REJECTED = "REJECTED"
    HUMAN_REVIEW = "HUMAN_REVIEW"


@dataclass
class Check:
    """One constraint evaluated for one recommendation."""

    name: str
    kind: str  # hard | soft
    limit: float
    direction: str  # max | min
    baseline: float  # worst value over the horizon without the intervention
    predicted: float  # worst value over the horizon with the intervention
    status: str  # pass | warn | fail
    unit: str = ""
    detail: str = ""

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "name": self.name, "kind": self.kind, "limit": round(self.limit, 4),
            "direction": self.direction, "baseline": round(self.baseline, 4),
            "predicted": round(self.predicted, 4), "status": self.status,
            "unit": self.unit, "detail": self.detail,
        }


@dataclass
class SafetyReport:
    """Guardian output for one recommendation."""

    decision: Decision
    checks: list[Check]
    reasons: list[str]
    violated: list[str]
    executable: bool
    alternatives: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "decision": self.decision.value,
            "executable": self.executable,
            "reasons": self.reasons,
            "violated": self.violated,
            "checks": [c.to_dict() for c in self.checks],
            "alternatives": self.alternatives,
        }


def _worst(series: Array, direction: str) -> float:
    return float(series.max() if direction == "max" else series.min())


def _bound_check(
    name: str, kind: str, limit: float, direction: str, base: Array, plan: Array,
    margin: float, unit: str = "",
) -> Check:
    """Hard bound on a trajectory; only the intervention's *own* violations count as failures."""
    b, p = _worst(base, direction), _worst(plan, direction)
    tol = 0.01 * abs(limit)
    if direction == "max":
        broken = p > limit
        worse = p > b + tol
        near = p > limit * (1.0 - margin)
    else:
        broken = p < limit
        worse = p < b - tol
        near = p < limit * (1.0 + margin)
    if broken and worse:
        status, detail = "fail", f"{name} would reach {p:.3g}{unit}, beyond the limit {limit:.3g}{unit}"
    elif near and worse:
        status, detail = "warn", f"{name} would come within {int(100 * margin)}% of the limit {limit:.3g}{unit}"
    else:
        status, detail = "pass", ""
    return Check(name, kind, limit, direction, b, p, status, unit, detail)


def _hard_checks(roll: Rollout, limits: SafetyLimits) -> list[Check]:
    """Hard-limit checks of plan 1 against plan 0 in a two-plan rollout."""
    checks: list[Check] = []

    def series(var: str) -> tuple[Array, Array]:
        m = roll.mean(var)
        return m[:, 0], m[:, 1]

    names = set(roll.names)
    if {"rpm", "load"} <= names:
        (r0, r1), (l0, l1) = series("rpm"), series("load")
        checks.append(_bound_check("throughput", "hard", limits.min_throughput, "min",
                                   throughput(r0, l0), throughput(r1, l1), limits.soft_margin, " pu"))
    for name, limit, unit in (
        ("power_draw", limits.max_power_kw, " kW"),
        ("vibration", limits.max_vibration, " mm/s"),
        ("temperature", limits.max_temperature, " °C"),
        ("motor_current", limits.max_motor_current, " A"),
    ):
        if name in names:
            b, p = series(name)
            checks.append(_bound_check(name, "hard", limit, "max", b, p, limits.soft_margin, unit))
    # variables' declared safe operating ranges (anything not already covered above)
    covered = {"power_draw", "vibration", "temperature", "motor_current"}
    for name in roll.names:
        spec = SPEC_BY_NAME.get(name)
        if name in _IGNORED or name in covered or spec is None or spec.safe_range is None:
            continue
        b, p = series(name)
        lo, hi = spec.safe_range
        for lim, direction in ((hi, "max"), (lo, "min")):
            c = _bound_check(f"{name} {'upper' if direction == 'max' else 'lower'} range", "hard",
                             lim, direction, b, p, 0.0, f" {spec.unit}".rstrip())
            if c.status == "fail":
                checks.append(c)
    return checks


def hard_violations(
    scm: StructuralCausalModel, history: Array, plan: Plan, limits: SafetyLimits = DEFAULT_LIMITS
) -> list[str]:
    """Names of hard limits the plan would break (used to score plans that are not recommendations)."""
    roll = scm.simulate(history, [(), plan], n_samples=100, seed=2)
    return [c.name for c in _hard_checks(roll, limits) if c.status == "fail"]


def review_recommendation(
    scm: StructuralCausalModel,
    history: Array,
    rec: Recommendation,
    threshold: float,
    limits: SafetyLimits = DEFAULT_LIMITS,
) -> SafetyReport:
    """Judge one recommendation against ``limits`` using the model's forecast of the plan."""
    roll = scm.simulate(history, [(), rec.plan], n_samples=100, seed=2)
    checks = _hard_checks(roll, limits)
    # soft: action size, cost, collateral change
    biggest = max((abs(iv.delta_pct) for iv in rec.plan), default=0.0)
    checks.append(Check("action size", "soft", limits.max_action_pct, "max", 0.0, biggest,
                        "warn" if biggest > limits.max_action_pct else "pass", "%",
                        f"largest single change is {biggest:.0f}%" if biggest > limits.max_action_pct else ""))
    checks.append(Check("intervention cost", "soft", limits.max_cost, "max", 0.0, rec.cost,
                        "warn" if rec.cost > limits.max_cost else "pass", "",
                        f"cost {rec.cost:.1f} exceeds budget {limits.max_cost:.0f}" if rec.cost > limits.max_cost else ""))
    treated = {iv.var for iv in rec.plan}
    worst_side = ("", 0.0)
    for se in rec.side_effects:
        if se.var in treated or se.var in _IGNORED:
            continue
        if abs(se.change_pct) > abs(worst_side[1]):
            worst_side = (se.var, se.change_pct)
    over = abs(worst_side[1]) > limits.max_side_effect_pct
    checks.append(Check("secondary effects", "soft", limits.max_side_effect_pct, "max", 0.0, abs(worst_side[1]), "warn" if over else "pass", "%",
                        f"{worst_side[0]} changes {worst_side[1]:+.0f}%" if over else ""))

    # evidence quality
    weak: list[str] = []
    if rec.confidence < limits.min_confidence:
        weak.append(f"confidence {rec.confidence:.2f} is below {limits.min_confidence:.2f}")
    if rec.refutation_status == "failed":
        weak.append("a refutation test failed")
    if rec.meets_threshold and rec.risk_after.high >= threshold:
        weak.append("the upper uncertainty bound of the predicted risk is still above the threshold")
    weak.extend(rec.low_confidence)

    failed = [c for c in checks if c.status == "fail"]
    warned = [c for c in checks if c.status == "warn"]
    reasons = [c.detail for c in failed] or []
    if failed:
        decision = Decision.REJECTED
    elif weak:
        decision, reasons = Decision.HUMAN_REVIEW, weak
    elif warned:
        decision, reasons = Decision.WARNING, [c.detail for c in warned]
    else:
        decision, reasons = Decision.APPROVED, ["every checked constraint holds"]
    return SafetyReport(
        decision=decision, checks=checks, reasons=reasons,
        violated=[c.name for c in failed],
        executable=decision in (Decision.APPROVED, Decision.WARNING),
    )


def review_result(
    scm: StructuralCausalModel,
    history: Array,
    result: RecommendResult,
    limits: SafetyLimits = DEFAULT_LIMITS,
    keep: int | None = None,
    max_rejected_shown: int = 2,
) -> RecommendResult:
    """Attach a guardian report to every recommendation and put executable ones first.

    Rejected candidates stay visible (with their reasons) so an operator sees *why* the cheapest
    option was not chosen; at most ``max_rejected_shown`` are kept.
    """
    for rec in result.recommendations:
        rec.safety = review_recommendation(scm, history, rec, result.threshold, limits)
        rec.executable = rec.safety.executable
    order = {Decision.APPROVED: 0, Decision.WARNING: 1, Decision.HUMAN_REVIEW: 2, Decision.REJECTED: 3}
    recs = sorted(result.recommendations, key=lambda r: (order[r.safety.decision] if r.safety else 4, not r.meets_threshold, r.cost))
    usable = [r for r in recs if r.executable]
    shown = [r for r in recs if r.safety and r.safety.decision is Decision.REJECTED][:max_rejected_shown]
    rest = [r for r in recs if r not in shown]
    final = rest[: keep if keep is not None else len(rest)] + shown
    final.sort(key=lambda r: (order[r.safety.decision] if r.safety else 4, not r.meets_threshold, r.cost))
    for r in final:
        if r.safety:
            r.safety.alternatives = [u.rec_id for u in usable if u.rec_id != r.rec_id][:3]
    result.recommendations = final
    result.limits = limits.to_dict()
    return result

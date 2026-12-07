"""Preventability Window: the last moment a failure could still have been prevented.

For a failure at step ``T`` and a branch time ``t < T`` the question is: *is there a safe single
change that, applied from ``t``, keeps the failure risk below the threshold?* The answer uses real
counterfactuals (:mod:`causaltwin.counterfactual.core`): the inferred noise of the observed run is
kept, ``do(X = X_ref (1 + d))`` is applied from ``t + 1`` and the model is rolled to ``T + tail``.
Risk is the peak ``failure_prob`` over ``[T, T + tail]``.

``min_cost(t)`` is the cheapest safe candidate (same cost model, grid and hard limits as the
recommender). The point of no return is the latest ``t`` with a feasible candidate; it is found by
binary search (feasibility is assumed monotone in ``t``), then checked linearly just past the
boundary in case it is not. Bootstrapped structural models give a spread of that time.

Everything here is labelled *Counterfactual (model)*. Simulator checks live in
``causaltwin.evaluation.preventability_eval``.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.counterfactual.core import Abduction, abduct, counterfactual
from causaltwin.recommender.search import GRID, describe, plan_cost
from causaltwin.safety.guardian import _hard_checks
from causaltwin.safety.limits import DEFAULT_LIMITS, SafetyLimits
from causaltwin.scm.model import Intervention, Plan, Rollout, StructuralCausalModel
from causaltwin.simulator.spec import ACTIONABLE, STEP_SECONDS, TARGET

Array = NDArray[np.float64]
FAILURE_LEVEL = 0.8  # failure_prob at which a run counts as "failing" when no event is given
LIVE_LEVEL = 0.4  # live forecasts use zero noise and under-predict, so a lower level marks "failure projected"
TAIL = 10  # steps after T over which risk is judged


@dataclass
class Point:
    """Best safe option when acting at step ``t``."""

    t: int
    feasible: bool
    cost: float | None = None
    plan: Plan | None = None
    risk_after: float | None = None

    def to_dict(self, failure_step: int) -> dict[str, Any]:
        """JSON-friendly form (``steps_before_failure`` is the lead time at that moment)."""
        iv = self.plan[0] if self.plan else None
        return {
            "t": self.t, "steps_before_failure": failure_step - self.t, "feasible": self.feasible,
            "min_cost": None if self.cost is None else round(self.cost, 2),
            "var": iv.var if iv else None, "delta_pct": iv.delta_pct if iv else None,
            "label": describe(self.plan) if self.plan else None,
            "risk_after": None if self.risk_after is None else round(self.risk_after, 4),
        }


def candidates(actionable: Sequence[str] = ACTIONABLE, grid: Sequence[int] = GRID) -> list[Plan]:
    """All single-variable plans, cheapest first."""
    plans = [(Intervention(v, float(d)),) for v in actionable for d in grid]
    return sorted(plans, key=plan_cost)


def failure_step_of(rows: Array, names: Sequence[str], level: float = FAILURE_LEVEL) -> int:
    """First step where the monitored risk reaches ``level`` (last row if it never does)."""
    risk = rows[:, list(names).index(TARGET)]
    hit = np.nonzero(risk >= level)[0]
    return int(hit[0]) if len(hit) else len(rows) - 1


def _peak(path: Array, names: Sequence[str], k_from: int) -> Array:
    """Peak monitored risk per plan over path steps ``k_from..``."""
    j = list(names).index(TARGET)
    return np.asarray(path[max(0, k_from):, j, :].max(axis=0), dtype=np.float64)


def best_at(
    scm: StructuralCausalModel,
    ab: Abduction,
    t: int,
    plans: Sequence[Plan],
    threshold: float,
    limits: SafetyLimits = DEFAULT_LIMITS,
    tail: int = TAIL,
) -> tuple[Point, float]:
    """Cheapest safe plan acting at ``t``, and the no-action peak risk."""
    path = counterfactual(scm, ab, t, [(), *plans], extra_steps=tail)
    k_t = ab.n - 2 - t  # path index of the failure step (step t + 1 + k == n - 1)
    risk = _peak(path, scm.names, k_t)
    base = float(risk[0])
    for i in np.argsort([plan_cost(p) for p in plans], kind="stable"):
        if risk[i + 1] >= threshold:
            continue
        roll = Rollout(path[:, :, [0, i + 1], None], scm.names)
        if any(c.status == "fail" for c in _hard_checks(roll, limits)):
            continue
        return Point(t, True, plan_cost(plans[i]), plans[i], float(risk[i + 1])), base
    return Point(t, False), base


def _ponr(
    scm: StructuralCausalModel, ab: Abduction, lo: int, hi: int, plans: Sequence[Plan],
    threshold: float, limits: SafetyLimits, tail: int,
) -> int | None:
    """Latest feasible branch time in ``[lo, hi]`` (None if even ``lo`` is too late)."""
    if not best_at(scm, ab, lo, plans, threshold, limits, tail)[0].feasible:
        return None
    if best_at(scm, ab, hi, plans, threshold, limits, tail)[0].feasible:
        return hi
    a, b = lo, hi  # a feasible, b infeasible
    while b - a > 1:
        m = (a + b) // 2
        if best_at(scm, ab, m, plans, threshold, limits, tail)[0].feasible:
            a = m
        else:
            b = m
    for t in range(a + 1, min(hi, a + 4) + 1):  # monotonicity guard just past the boundary
        if best_at(scm, ab, t, plans, threshold, limits, tail)[0].feasible:
            a = t
    return a


def analyse(
    scm: StructuralCausalModel,
    rows: Array,
    failure_step: int | None = None,
    threshold: float = 0.3,
    limits: SafetyLimits = DEFAULT_LIMITS,
    models: Sequence[StructuralCausalModel] = (),
    curve_stride: int = 3,
    curve_span: int = 45,
    tail: int = TAIL,
    t_min: int | None = None,
) -> dict[str, Any]:
    """Preventability curve and point of no return for the failure at ``failure_step``.

    ``rows`` are the raw observations (model variable order) up to at least the failure step.
    ``t_min`` is the earliest branch time to consider (default: the model's lag).
    """
    names = scm.names
    T = failure_step_of(rows, names) if failure_step is None else int(failure_step)
    ab = abduct(scm, rows[: T + 1])
    plans = candidates()
    lo = max(scm.max_lag, 0 if t_min is None else t_min)
    hi = T - 1
    base = {"failure_step": T, "threshold": threshold, "label": "Counterfactual (model)", "tail": tail}
    if hi <= lo:
        return {**base, "status": "insufficient_history", "message": "Too little history before the failure.", "curve": [],
                "point_of_no_return": None}
    _first, base_risk = best_at(scm, ab, hi, plans, threshold, limits, tail)
    base["no_action_risk"] = round(base_risk, 4)
    if base_risk < threshold:
        return {**base, "status": "not_failing", "message": "Without any action the counterfactual risk stays below the threshold.",
                "curve": [], "point_of_no_return": None}
    ponr = _ponr(scm, ab, lo, hi, plans, threshold, limits, tail)
    if ponr is None:
        return {**base, "status": "too_late", "curve": [], "point_of_no_return": None,
                "message": "No safe single change would have prevented this failure even at the earliest analysed moment."}
    start = max(lo, ponr - curve_span)
    ts = sorted({*range(start, hi + 1, curve_stride), ponr, min(hi, ponr + 1)})
    curve = [best_at(scm, ab, t, plans, threshold, limits, tail)[0].to_dict(T) for t in ts]
    spread = []
    for m in models:
        try:
            ab_m = abduct(m, rows[: T + 1])
            p = _ponr(m, ab_m, max(lo, m.max_lag), hi, plans, threshold, limits, tail)
        except ValueError:
            continue
        if p is not None:
            spread.append(p)
    allp = [ponr, *spread]
    steps_before = T - ponr
    best = best_at(scm, ab, ponr, plans, threshold, limits, tail)[0]
    status = "preventable_until" if ponr < hi else "preventable_throughout"
    return {
        **base,
        "status": status,
        "message": (
            f"A safe fix still worked up to {steps_before} min before the failure; later than that, none did."
            if status == "preventable_until"
            else "A safe fix worked at every analysed moment before the failure."
        ),
        "curve": curve,
        "point_of_no_return": {
            "t": ponr, "steps_before_failure": steps_before, "seconds_before_failure": steps_before * STEP_SECONDS,
            "ci_low_t": int(np.percentile(allp, 10)), "ci_high_t": int(np.percentile(allp, 90)),
            "n_models": len(allp), "last_fix": best.to_dict(T),
        },
    }


def live_window(
    scm: StructuralCausalModel,
    rows: Array,
    threshold: float = 0.3,
    limits: SafetyLimits = DEFAULT_LIMITS,
    models: Sequence[StructuralCausalModel] = (),
    horizon: int = 90,
) -> dict[str, Any]:
    """How much longer a failure that is still developing can be prevented.

    The no-action future is forecast with zero noise; the first step where the projected risk
    reaches :data:`FAILURE_LEVEL` is the projected failure time ``T``; the window is then the
    latest branch time ``t >= now`` for which a safe fix exists, exactly as in :func:`analyse`.
    """
    ab = abduct(scm, rows)
    now = ab.n - 1
    fut = counterfactual(scm, ab, now - 1, [()], extra_steps=horizon)[:, :, 0]  # steps now..now+horizon
    j = list(scm.names).index(TARGET)
    ext = np.vstack([ab.observed[:-1], fut])  # observed up to now-1 then the forecast (zero noise)
    hit = np.nonzero(fut[:, j] >= LIVE_LEVEL)[0]
    risk_now = float(ab.observed[-1, j])
    if len(hit) == 0:
        return {"status": "no_failure_projected", "label": "Predicted", "risk_now": round(risk_now, 4),
                "message": f"No failure is projected within {horizon} minutes."}
    T = now + int(hit[0])
    ab2 = Abduction(ext[: T + 1], np.zeros((T + 1, len(scm.names))), scm.names)
    ab2.noise[: now + 1] = ab.noise[: now + 1]
    res = analyse_abducted(scm, ab2, T, now, threshold, limits, models, n_obs=now + 1)
    res.update({"now": now, "projected_failure_in": T - now, "risk_now": round(risk_now, 4), "label": "Predicted (model)"})
    return res


def analyse_abducted(
    scm: StructuralCausalModel, ab: Abduction, T: int, t_min: int, threshold: float,
    limits: SafetyLimits, models: Sequence[StructuralCausalModel], tail: int = TAIL, n_obs: int | None = None,
) -> dict[str, Any]:
    """Window of a failure at ``T`` on an already-built abduction (used for live forecasts)."""
    plans = candidates()
    n_obs = ab.n if n_obs is None else n_obs
    lo, hi = max(scm.max_lag, t_min), T - 1
    base = {"failure_step": T, "threshold": threshold, "tail": tail}
    if hi < lo:
        return {**base, "status": "already_late", "message": "Risk is already at failure level: the window has closed or can no longer be forecast. Use the current recommendations.", "point_of_no_return": None}
    ponr = _ponr(scm, ab, lo, hi, plans, threshold, limits, tail)
    if ponr is None:
        return {**base, "status": "too_late", "message": "No safe single change prevents the projected failure any more.",
                "point_of_no_return": None, "preventable_for_steps": 0}
    spread = []
    for m in models:
        try:
            p = _ponr(m, abduct_like(m, ab, n_obs), max(lo, m.max_lag), hi, plans, threshold, limits, tail)
        except ValueError:
            continue
        if p is not None:
            spread.append(p)
    allp = [ponr, *spread]
    best = best_at(scm, ab, ponr, plans, threshold, limits, tail)[0]
    wait = ponr - t_min
    return {
        **base, "status": "preventable_until" if ponr < hi else "preventable_throughout",
        "preventable_for_steps": wait, "preventable_for_seconds": wait * STEP_SECONDS,
        "ci_low_steps": int(np.percentile(allp, 10)) - t_min, "ci_high_steps": int(np.percentile(allp, 90)) - t_min,
        "message": f"Preventable for {wait} more minutes. After that, no safe single intervention works.",
        "point_of_no_return": {"t": ponr, "last_fix": best.to_dict(T), "n_models": len(allp)},
    }


def abduct_like(model: StructuralCausalModel, ab: Abduction, n_obs: int) -> Abduction:
    """Re-abduct the observed part of ``ab`` under another model (forecast rows keep zero noise)."""
    # ``ab.observed`` is already de-noised by the primary model; bootstrap models share the same
    # smoothing configuration, so re-using it as raw input would smooth twice. Use it as-is.
    obs = ab.observed
    n, v = obs.shape
    lag = model.max_lag
    if n <= lag + 1:
        raise ValueError("too few rows")
    idx = {name: i for i, name in enumerate(model.names)}
    held = set(model.config.persistent) & set(model.names)
    noise = np.zeros((n, v))
    from causaltwin.scm.model import _logit

    for name, mech in model.mechanisms.items():
        if name in held:
            continue
        feats = np.stack([obs[lag - lg : n - lg, idx[src]] for src, lg in mech.parents], axis=1)
        pred = mech.predict(feats)
        actual = obs[lag:, idx[name]]
        noise[lag:, idx[name]] = (
            _logit(actual, model.config.logit_clip) - _logit(pred, model.config.logit_clip) if mech.probability else actual - pred
        )
    noise[n_obs:] = 0.0  # forecast rows carry no noise
    return Abduction(obs, noise, model.names)

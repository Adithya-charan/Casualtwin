"""Multiverse Rewind: alternative futures of *this exact run*, branched from any past moment.

Every branch re-uses the noise inferred from the observed run (abduction), so a branch is "this day,
with one change". Branches are labelled *Counterfactual (model)*. When the branch point is the
simulator's current state, :func:`verify_branches` replays each plan on forks of the true simulator
(*Verified (simulator)*) and reports the gap between model and truth.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.counterfactual.core import abduct, counterfactual
from causaltwin.counterfactual.preventability import FAILURE_LEVEL
from causaltwin.recommender.search import describe, plan_cost
from causaltwin.scm.model import Plan, StructuralCausalModel
from causaltwin.simulator.spec import SPEC_BY_NAME, TARGET

Array = NDArray[np.float64]
SAFE_LEVEL = 0.3
MAX_BRANCHES = 6
SHOWN = ("failure_prob", "coolant_pressure", "motor_current", "temperature", "vibration", "bearing_wear", "load")


def _outcome(risk: Array, clock: Sequence[int]) -> dict[str, Any]:
    """Failure outcome of a risk path; ``clock`` gives the clock value of each step."""
    hit = np.nonzero(risk >= FAILURE_LEVEL)[0]
    peak = float(risk.max())
    return {
        # failure: risk reaches the failure level; at_risk: stays below it but above the 30 % target
        "outcome": "failure" if len(hit) else ("at_risk" if peak >= SAFE_LEVEL else "survived"),
        "failure_t": int(clock[hit[0]]) if len(hit) else None,
        "peak_risk": round(float(risk.max()), 4),
    }


def branches(
    scm: StructuralCausalModel,
    rows: Array,
    t_times: Sequence[int],
    t_branch: int,
    plans: Mapping[str, Plan],
    extra_steps: int = 10,
) -> dict[str, Any]:
    """Actual timeline and one counterfactual timeline per named plan, from index ``t_branch``.

    ``rows`` are raw observations (model variable order), ``t_times`` the matching clock values.
    ``t_branch`` is an index into ``rows`` (the last step that stays as observed).
    """
    if len(plans) > MAX_BRANCHES:
        raise ValueError(f"at most {MAX_BRANCHES} branches")
    ab = abduct(scm, rows)
    names = list(scm.names)
    keep = [n for n in SHOWN if n in names]
    cols = [names.index(n) for n in keep]
    plan_list = [(), *plans.values()]
    path = counterfactual(scm, ab, t_branch, plan_list, extra_steps=extra_steps)
    n_steps = path.shape[0]
    t_axis = [int(t_times[t_branch + 1 + k]) if t_branch + 1 + k < len(t_times)
              else int(t_times[-1]) + (t_branch + 1 + k - len(t_times) + 1) for k in range(n_steps)]
    j = names.index(TARGET)
    out: dict[str, Any] = {
        "t_branch": int(t_times[t_branch]), "t": t_axis, "variables": keep,
        "label": "Counterfactual (model)",
        "actual": {
            "label": "Observed",
            "series": {n: [round(float(x), 4) for x in rows[t_branch + 1 :, names.index(n)]] for n in keep},
            "outcome": _outcome(rows[t_branch + 1 :, j], t_axis),
        },
        "branches": [],
    }
    # replayed factual (no action) shows the model's own error on the factual run
    out["replayed_factual"] = {"series": {n: [round(float(x), 4) for x in path[:, c, 0]] for n, c in zip(keep, cols, strict=True)}}
    for i, (name, plan) in enumerate(plans.items(), start=1):
        out["branches"].append({
            "name": name, "label": describe(plan), "cost": round(plan_cost(plan), 2),
            "kind": "Counterfactual (model)",
            "series": {n: [round(float(x), 4) for x in path[:, c, i]] for n, c in zip(keep, cols, strict=True)},
            **_outcome(path[:, j, i], t_axis),
        })
    return out


def verify_branches(
    sim: Any, plans: Mapping[str, Plan], steps: int, n_rollouts: int = 48, seed: int = 3
) -> dict[str, Any]:
    """Replay each plan on forks of the *live* simulator state (branch point = now)."""
    res: dict[str, Any] = {}
    base = sim.fork(seed, n_rollouts)
    base_series = base.rollout(steps).mean_series(TARGET)
    res["do nothing"] = [round(float(x), 4) for x in base_series]
    for name, plan in plans.items():
        child = sim.fork(seed, n_rollouts)
        for iv in plan:
            child.apply_intervention(iv.var, iv.delta_pct, force=True)
        series = child.rollout(steps).mean_series(TARGET)
        res[name] = [round(float(x), 4) for x in series]
    return {"label": "Verified (simulator)", "risk": res}


def fidelity(model_risk: Sequence[float], true_risk: Sequence[float]) -> float:
    """Mean absolute error between a model branch and its simulator-verified branch."""
    n = min(len(model_risk), len(true_risk))
    return float(np.mean(np.abs(np.asarray(model_risk[:n]) - np.asarray(true_risk[:n])))) if n else float("nan")


def plan_label(var: str) -> str:
    """Human label of a variable (used in default branch names)."""
    return SPEC_BY_NAME[var].label

"""Side-effect prediction and safety limits for candidate interventions.

An intervention can fix the failure risk and still be unacceptable if it pushes some *other*
variable out of its safe operating range (e.g. raising shaft speed 20% above its rated maximum).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.scm.model import Rollout
from causaltwin.simulator.spec import SPEC_BY_NAME, TARGET

Array = NDArray[np.float64]
#: Variables that are outcomes of the failure model itself and are never reported as side effects.
_IGNORED = frozenset({TARGET, "failure_event"})


@dataclass(frozen=True)
class SideEffect:
    """Predicted collateral change of one variable under an intervention."""

    var: str
    baseline: float  # mean over the last 10 horizon steps without intervention
    predicted: float  # same, with the intervention
    change_pct: float
    outside_safe_range: bool  # pushed out of range *by the intervention*

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "var": self.var,
            "baseline": self.baseline,
            "predicted": self.predicted,
            "change_pct": self.change_pct,
            "outside_safe_range": self.outside_safe_range,
        }


def _out_of_range(var: str, values: Array) -> bool:
    safe = SPEC_BY_NAME[var].safe_range
    if safe is None:
        return False
    return bool(values.min() < safe[0] or values.max() > safe[1])


def side_effects(rollout: Rollout, plan_index: int, baseline_index: int = 0) -> list[SideEffect]:
    """Compare plan ``plan_index`` with the no-action plan at ``baseline_index``.

    A variable counts as *outside its safe range* only if the intervention moves it there
    (variables the fault already pushed out of range are not blamed on the fix).
    """
    out: list[SideEffect] = []
    for var in rollout.names:
        if var in _IGNORED:
            continue
        base = rollout.mean(var)[:, baseline_index]
        now = rollout.mean(var)[:, plan_index]
        b_end, p_end = float(base[-10:].mean()), float(now[-10:].mean())
        change = 100.0 * (p_end - b_end) / abs(b_end) if b_end else 0.0
        violated = _out_of_range(var, now) and not _out_of_range(var, base)
        out.append(SideEffect(var, b_end, p_end, change, violated))
    return sorted(out, key=lambda s: -abs(s.change_pct))


def violates_safety(effects: list[SideEffect]) -> list[str]:
    """Names of variables an intervention pushes out of their safe range."""
    return [e.var for e in effects if e.outside_safe_range]


def unsafe_plans(rollout: Rollout, baseline_index: int = 0) -> NDArray[np.bool_]:
    """Vectorised safety check over all plans of a rollout.

    A plan is unsafe when it pushes some variable (including the one it sets) out of its safe
    range, where the no-action plan at ``baseline_index`` stayed inside.
    """
    n_plans = rollout.trajectory.shape[2]
    unsafe = np.zeros(n_plans, dtype=bool)
    for var in rollout.names:
        safe = SPEC_BY_NAME[var].safe_range
        if var in _IGNORED or safe is None:
            continue
        mean = rollout.mean(var)  # (horizon, plans)
        outside = (mean.min(axis=0) < safe[0]) | (mean.max(axis=0) > safe[1])
        if not outside[baseline_index]:
            unsafe |= outside
    return unsafe

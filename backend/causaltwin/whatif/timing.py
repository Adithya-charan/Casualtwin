"""Time-to-act: when will it fail, and how long does a given fix stay effective?

A fix applied later has less time to work, so the change needed to stay under the risk threshold
grows with the delay until no change within +/-20% is enough any more.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.recommender.search import plan_cost
from causaltwin.scm.model import Intervention, Plan, StructuralCausalModel
from causaltwin.simulator.spec import HORIZON_STEPS, STEP_SECONDS

Array = NDArray[np.float64]
DEFAULT_DELAYS = (0, 5, 10, 15, 20, 30, 40)


@dataclass(frozen=True)
class DelayOption:
    """The smallest change that still works if the operator waits ``delay`` steps."""

    delay: int
    delta_pct: float | None  # None: no change within +/-20% is enough any more
    cost: float | None
    risk: float | None

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "delay_steps": self.delay,
            "delay_minutes": self.delay * STEP_SECONDS / 60.0,
            "delta_pct": self.delta_pct,
            "cost": self.cost,
            "risk": self.risk,
        }


@dataclass
class Timing:
    """Time-to-failure and the shrinking window for one candidate fix."""

    risk_now: float
    cumulative: list[float]
    ttf_p50: int | None  # steps until P(failed) reaches 50% (None: not within the horizon)
    ttf_p90: int | None
    var: str
    options: list[DelayOption] = field(default_factory=list)

    @property
    def latest_delay(self) -> int | None:
        """The longest tested delay after which the fix still works (None: not even now)."""
        ok = [o.delay for o in self.options if o.delta_pct is not None]
        return max(ok) if ok else None

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        latest = self.latest_delay
        return {
            "risk_now": self.risk_now,
            "cumulative_failure": [round(x, 4) for x in self.cumulative],
            "time_to_failure_p50_min": None if self.ttf_p50 is None else self.ttf_p50 * STEP_SECONDS / 60.0,
            "time_to_failure_p90_min": None if self.ttf_p90 is None else self.ttf_p90 * STEP_SECONDS / 60.0,
            "fix_variable": self.var,
            "options": [o.to_dict() for o in self.options],
            "latest_delay_steps": latest,
            "latest_delay_minutes": None if latest is None else latest * STEP_SECONDS / 60.0,
        }


def _first_crossing(curve: Array, level: float) -> int | None:
    hit = np.nonzero(curve >= level)[0]
    return int(hit[0]) + 1 if hit.size else None


def time_to_act(
    scm: StructuralCausalModel,
    history: Array,
    var: str,
    direction: int,
    threshold: float = 0.3,
    delays: tuple[int, ...] = DEFAULT_DELAYS,
    max_delta: int = 20,
    horizon: int = HORIZON_STEPS,
    n_samples: int = 40,
) -> Timing:
    """Time-to-failure without action, and the smallest ``direction``-signed change per delay.

    ``direction`` is +1 to raise ``var`` and -1 to lower it.
    """
    deltas = [direction * d for d in range(1, max_delta + 1)]
    plans: list[Plan] = [()]
    for delay in delays:
        plans.extend((Intervention(var, float(d), delay),) for d in deltas)
    roll = scm.simulate(history, plans, horizon=horizon, n_samples=n_samples, seed=5)
    risk = roll.failure_probability()
    cum = roll.cumulative_failure()
    options: list[DelayOption] = []
    for k, delay in enumerate(delays):
        block = risk[1 + k * len(deltas) : 1 + (k + 1) * len(deltas)]
        ok = np.nonzero(block < threshold)[0]
        if ok.size:
            j = int(ok[0])  # deltas are ordered by increasing magnitude
            plan = plans[1 + k * len(deltas) + j]
            options.append(DelayOption(delay, float(deltas[j]), plan_cost(plan), float(block[j])))
        else:
            options.append(DelayOption(delay, None, None, None))
    return Timing(
        risk_now=float(risk[0]),
        cumulative=[float(x) for x in cum[:, 0]],
        ttf_p50=_first_crossing(cum[:, 0], 0.5),
        ttf_p90=_first_crossing(cum[:, 0], 0.9),
        var=var,
        options=options,
    )

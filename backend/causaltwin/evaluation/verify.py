"""Verify recommendations in the true system by applying them to forked simulator futures."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from causaltwin.simulator.engine import FactorySimulator
from causaltwin.simulator.spec import HORIZON_STEPS, SPEC_BY_NAME, VARIABLE_NAMES

#: Fixed seed so every scenario in one comparison sees identical noise (common random numbers).
DEFAULT_SEED = 12345


@dataclass(frozen=True)
class Action:
    """One intervention: change ``var`` by ``delta_pct`` percent (``do(X = X * (1 + delta))``)."""

    var: str
    delta_pct: float

    @property
    def cost(self) -> float:
        """Operator cost of the action under the per-variable cost model."""
        return SPEC_BY_NAME[self.var].cost_per_pct * abs(self.delta_pct)


@dataclass
class Outcome:
    """Result of applying ``actions`` to the current simulator state and rolling forward."""

    label: str
    actions: tuple[Action, ...]
    failure_probability: float
    failure_rate: float
    final_state: dict[str, float]

    @property
    def cost(self) -> float:
        """Total cost of all actions."""
        return sum(a.cost for a in self.actions)


def verify(
    sim: FactorySimulator,
    actions: Sequence[Action],
    horizon: int = HORIZON_STEPS,
    n_rollouts: int = 400,
    seed: int = DEFAULT_SEED,
    label: str = "",
    force: bool = False,
) -> Outcome:
    """Apply ``actions`` now to a fork of ``sim`` and measure the failure outcome.

    ``failure_probability`` is the expected P(failure within ``horizon`` steps) (analytic over the
    hazard); ``failure_rate`` is the fraction of rollouts where a failure event was sampled.
    """
    fork = sim.fork(seed=seed, n_rollouts=n_rollouts)
    for action in actions:
        fork.apply_intervention(action.var, action.delta_pct, force=force)
    result = fork.rollout(horizon)
    final = result.trajectory[-1].mean(axis=1)
    return Outcome(
        label=label,
        actions=tuple(actions),
        failure_probability=result.failure_probability(),
        failure_rate=result.failure_rate(),
        final_state={n: float(final[i]) for i, n in enumerate(VARIABLE_NAMES)},
    )


def compare(
    sim: FactorySimulator,
    scenarios: Mapping[str, Sequence[Action]],
    horizon: int = HORIZON_STEPS,
    n_rollouts: int = 400,
    seed: int = DEFAULT_SEED,
) -> dict[str, Outcome]:
    """Verify several named action sets under identical noise so they are directly comparable."""
    return {
        name: verify(sim, actions, horizon, n_rollouts, seed, label=name)
        for name, actions in scenarios.items()
    }

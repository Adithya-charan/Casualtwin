"""Scenario and dataset generation on top of :class:`FactorySimulator`."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

import numpy as np
import pandas as pd

from causaltwin.simulator.engine import FactorySimulator
from causaltwin.simulator.faults import FAULT_KINDS

#: Relative frequency of each fault kind in a plant's *failure history*. Most past failures were
#: overload, wear and lubrication problems; coolant degradation is rare. This matters: a model
#: trained on such history has little reason to rank coolant pressure highly, which is exactly
#: the situation in which a conventional model misleads on a new coolant fault. With an equal
#: mix the baseline finds coolant pressure itself (see README, "Correlation trap sensitivity").
HISTORICAL_FAULT_MIX: dict[str, float] = {
    "coolant_degradation": 0.1,
    "bearing_wear_acceleration": 0.3,
    "load_spike": 0.4,
    "lubricant_leak": 0.2,
}


@dataclass(frozen=True)
class FaultPlan:
    """A fault to inject at a given step of an episode."""

    kind: str
    start_t: int
    severity: float


@dataclass
class Dataset:
    """Concatenated episodes: ``data`` has ``episode`` and ``t`` columns, plus the event log."""

    data: pd.DataFrame
    events: pd.DataFrame
    plans: dict[int, list[FaultPlan]]


def random_fault_plans(
    rng: np.random.Generator,
    n_steps: int,
    max_faults: int = 2,
    kinds: Sequence[str] | None = None,
    severity_range: tuple[float, float] = (0.4, 1.0),
    kind_weights: Mapping[str, float] | None = None,
) -> list[FaultPlan]:
    """Draw 0..``max_faults`` random faults for one episode (start leaves room to develop).

    ``kind_weights`` (relative frequencies) overrides the uniform choice over ``kinds``.
    """
    if kind_weights is not None:
        pool = sorted(kind_weights)
        probs = np.array([kind_weights[k] for k in pool], dtype=float)
        probs = probs / probs.sum()
    else:
        pool = list(kinds) if kinds is not None else sorted(FAULT_KINDS)
        probs = np.full(len(pool), 1.0 / len(pool))
    n_faults = int(rng.integers(0, max_faults + 1))
    plans = []
    for _ in range(n_faults):
        plans.append(
            FaultPlan(
                kind=str(rng.choice(pool, p=probs)),
                start_t=int(rng.integers(int(0.1 * n_steps), int(0.75 * n_steps))),
                severity=float(rng.uniform(*severity_range)),
            )
        )
    return sorted(plans, key=lambda p: p.start_t)


def run_episode(
    seed: int,
    n_steps: int,
    plans: Sequence[FaultPlan] = (),
    hide_confounder: bool = False,
) -> FactorySimulator:
    """Simulate one episode of ``n_steps`` with the given faults and return the simulator."""
    sim = FactorySimulator(seed=seed, hide_confounder=hide_confounder)
    for plan in plans:
        sim.inject_fault(plan.kind, plan.start_t, plan.severity)
    sim.run(n_steps)
    return sim


def generate_dataset(
    n_episodes: int,
    n_steps: int,
    seed: int = 0,
    max_faults: int = 2,
    kinds: Sequence[str] | None = None,
    hide_confounder: bool = False,
    kind_weights: Mapping[str, float] | None = None,
) -> Dataset:
    """Simulate ``n_episodes`` independent episodes with random faults."""
    master = np.random.default_rng(seed)
    frames: list[pd.DataFrame] = []
    events: list[pd.DataFrame] = []
    all_plans: dict[int, list[FaultPlan]] = {}
    for ep in range(n_episodes):
        plans = random_fault_plans(
            master, n_steps, max_faults=max_faults, kinds=kinds, kind_weights=kind_weights
        )
        episode_seed = int(master.integers(0, 2**31 - 1))
        sim = run_episode(episode_seed, n_steps, plans, hide_confounder)
        frame = sim.dataframe()
        frame.insert(0, "episode", ep)
        frames.append(frame)
        ev = sim.events_frame()
        if not ev.empty:
            ev.insert(0, "episode", ep)
            events.append(ev)
        all_plans[ep] = plans
    data = pd.concat(frames, ignore_index=True)
    event_log = pd.concat(events, ignore_index=True) if events else pd.DataFrame()
    return Dataset(data=data, events=event_log, plans=all_plans)

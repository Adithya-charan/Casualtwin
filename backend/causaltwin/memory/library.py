"""Build the reference and the seed library from simulated incident history."""

from __future__ import annotations

from typing import Any

import numpy as np

from causaltwin.evaluation.verify import Action, verify
from causaltwin.memory.fingerprints import Entry, Reference, fingerprint
from causaltwin.simulator import FactorySimulator
from causaltwin.simulator.faults import FAULT_KINDS
from causaltwin.simulator.spec import TARGET

FAULT_START = 150
MAX_STEPS = 650
#: Risk at which the incident is fingerprinted and a fix is decided.
ALERT = 0.5


def build_reference(twin: Any) -> Reference:
    """Healthy reference from 20 fault-free runs (slow drifts such as lubricant level need many)."""
    names = list(twin.names)
    runs = [FactorySimulator(seed=9100 + s).run(1500)[names].to_numpy(float) for s in range(20)]
    return Reference.fit(names, [e.key for e in twin.graph.edges], runs)


def simulate_incident(twin: Any, kind: str, seed: int, severity: float) -> tuple[FactorySimulator, np.ndarray, int | None]:
    """Run one faulty machine until the risk alarm (or the step limit).

    Returns the simulator, the observed rows and the step at which the alarm fired (``None`` if never).
    """
    sim = FactorySimulator(seed=seed)
    sim.inject_fault(kind, FAULT_START, severity)
    sim.run(FAULT_START)
    recent: list[float] = []
    alarm: int | None = None
    for _ in range(MAX_STEPS - FAULT_START):
        recent.append(sim.step()[TARGET])
        if len(recent) >= 3 and float(np.mean(recent[-3:])) >= ALERT:
            alarm = sim.t
            break
    rows = sim.dataframe()[list(twin.names)].to_numpy(float)
    return sim, rows, alarm


def seed_entries(twin: Any, ref: Reference, per_kind: int = 3, base_seed: int = 9200) -> list[Entry]:
    """Simulated past incidents, each with the twin's fix applied to the simulator and verified."""
    out: list[Entry] = []
    for k, kind in enumerate(FAULT_KINDS):
        for i in range(per_kind):
            sim, rows, alarm = simulate_incident(twin, kind, base_seed + 10 * k + i, 0.7 + 0.1 * (i % 3))
            fp = fingerprint(ref, rows[FAULT_START - 60 :])
            if fp is None:
                continue
            entry = Entry(f"hist-{k}{i}", kind, "simulated history", "simulated", fp)
            if alarm is not None:
                res = twin.recommend(twin.history(sim.dataframe()), 0.3, 1, refute=False, guard=False)
                if res.recommendations:
                    plan = res.recommendations[0].plan
                    outcome = verify(sim, [Action(iv.var, iv.delta_pct) for iv in plan], n_rollouts=200)
                    entry.fix = [{"var": iv.var, "delta_pct": iv.delta_pct} for iv in plan]
                    entry.fix_label = " & ".join(f"{iv.var} {iv.delta_pct:+g}%" for iv in plan)
                    entry.risk_after = round(float(outcome.failure_probability), 3)
                    entry.verified = bool(outcome.failure_probability < 0.3)
            out.append(entry)
    return out

"""Compare how strongly each cause drives each effect on every machine of a fleet.

All machines share one *structure* (the twin's learned graph); each machine gets its own effect
estimate per edge (a lagged regression of the child on its parents and own past, in fleet-wide
standard units). A machine-edge deviates when its effect is far from the median of the *other*
machines relative to the sampling error (and by a material amount). Only edges present in the
learned graph can be compared: a change on a link the graph does not contain goes unseen.

``transfer_graph`` starts a new machine from the fleet structure: it keeps consensus edges that the
new machine's own data does not contradict, plus whatever it discovers itself.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import replace
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.graph import CausalGraph, Edge, EdgeKey
from causaltwin.simulator import FactorySimulator
from causaltwin.simulator.spec import EVENT, TARGET

Array = NDArray[np.float64]
BLOCKS = 8
Z_FLAG = 6.0
#: A flagged effect must also differ by this share of the fleet effect (and an absolute floor).
MIN_RELATIVE = 0.35
MIN_ABSOLUTE = 0.05
COMPONENTS = {
    "coolant_pressure": "Coolant pump / supply", "coolant_flow": "Coolant circuit",
    "motor_current": "Motor", "rpm": "Drive / speed control", "temperature": "Cooling and housing",
    "vibration": "Bearing assembly", "bearing_wear": "Bearing lubrication",
    "acoustic_noise": "Bearing housing / mounts", "power_draw": "Electrical supply",
    TARGET: "Overload protection",
}


def simulate_fleet(
    names: Sequence[str],
    n_machines: int = 5,
    steps: int = 3000,
    seed: int = 0,
    changes: Mapping[str, tuple[str, str, float]] | None = None,
) -> dict[str, Array]:
    """Healthy runs of ``n_machines`` machines; ``changes`` maps a machine id to ``(source, target, gain)``."""
    out: dict[str, Array] = {}
    for k in range(n_machines):
        machine = f"M-{k + 1}"
        sim = FactorySimulator(seed=seed + 31 * k, burn_in=0)
        if changes and machine in changes:
            sim.set_edge_gain(*changes[machine])
        sim.run(300)
        out[machine] = sim.run(steps)[list(names)].to_numpy(float)
    return out


def _structure(graph: CausalGraph) -> dict[str, list[Edge]]:
    parents: dict[str, list[Edge]] = {}
    for e in graph.edges:
        if not e.is_autocorrelation and e.target not in (TARGET, EVENT) and e.source != EVENT:
            parents.setdefault(e.target, []).append(e)
    return parents


def edge_effects(
    names: Sequence[str], graph: CausalGraph, rows: Array, mean: Array, sd: Array
) -> dict[EdgeKey, tuple[float, float]]:
    """``edge -> (effect, standard error)`` for one machine, from block-wise regressions."""
    idx = {n: i for i, n in enumerate(names)}
    z = (rows - mean) / sd
    out: dict[EdgeKey, tuple[float, float]] = {}
    for target, edges in _structure(graph).items():
        lag_max = max([1, *(e.lag for e in edges)])
        t = np.arange(lag_max, len(z))
        design = np.column_stack(
            [np.ones(len(t)), z[t - 1, idx[target]]] + [z[t - e.lag, idx[e.source]] for e in edges]
        )
        y = z[t, idx[target]]
        coefs = np.array([
            np.linalg.lstsq(design[part], y[part], rcond=None)[0]
            for part in np.array_split(np.arange(len(t)), BLOCKS)
        ])
        for j, e in enumerate(edges):
            c = coefs[:, 2 + j]
            out[e.key] = (float(c.mean()), float(c.std(ddof=1) / np.sqrt(BLOCKS)))
    return out


def diff_fleet(names: Sequence[str], graph: CausalGraph, fleet: Mapping[str, Array]) -> dict[str, Any]:
    """Edge-by-machine deviation matrix, flags, and the plain sensor-level comparison."""
    pooled = np.vstack(list(fleet.values()))
    mean, sd = pooled.mean(axis=0), np.maximum(pooled.std(axis=0), 1e-6)
    effects = {m: edge_effects(names, graph, rows, mean, sd) for m, rows in fleet.items()}
    machines = list(fleet)
    keys = sorted(next(iter(effects.values())))
    typical_se = {k: float(np.median([effects[m][k][1] for m in machines])) for k in keys}
    matrix: list[dict[str, Any]] = []
    flags: list[dict[str, Any]] = []
    for key in keys:
        cells = {}
        for m in machines:
            others = np.array([effects[o][key][0] for o in machines if o != m])
            centre = float(np.median(others))
            spread = float(1.4826 * np.median(np.abs(others - centre)))
            value, se = effects[m][key]
            scale = float(np.sqrt(se**2 + typical_se[key] ** 2 + spread**2)) + 1e-9
            score = (value - centre) / scale
            material = abs(value - centre) > max(MIN_ABSOLUTE, MIN_RELATIVE * abs(centre))
            flagged = bool(abs(score) > Z_FLAG and material)
            ratio = value / centre if abs(centre) > MIN_ABSOLUTE else None
            cells[m] = {"effect": round(value, 3), "fleet": round(centre, 3), "z": round(score, 2),
                        "ratio": None if ratio is None else round(ratio, 2), "flagged": flagged}
            if flagged:
                src, dst, lag = key
                change = f"is {ratio:.1f}x the fleet value" if ratio is not None else f"is {value:+.2f} where the fleet has {centre:+.2f}"
                flags.append({
                    "machine": m, "source": src, "target": dst, "lag": lag, "z": round(score, 2),
                    "component": COMPONENTS.get(dst, dst),
                    "message": f"{m}: effect of {src.replace('_', ' ')} on {dst.replace('_', ' ')} {change}. Check: {COMPONENTS.get(dst, dst).lower()}.",
                })
        matrix.append({"source": key[0], "target": key[1], "lag": key[2], "cells": cells})
    # the conventional check: is any machine's average reading unusual compared with the others?
    sensor: dict[str, float] = {}
    for m in machines:
        rest = np.array([fleet[o].mean(axis=0) for o in machines if o != m])
        gap = np.abs(fleet[m].mean(axis=0) - np.median(rest, axis=0)) / sd
        gap = np.array([0.0 if n in (TARGET, EVENT) else g for n, g in zip(names, gap, strict=True)])
        sensor[m] = round(float(gap.max()), 2)
    flags.sort(key=lambda f: -abs(f["z"]))
    return {
        "label": "Inferred (model)", "machines": machines, "edges": matrix, "flags": flags,
        "sensor_gap_sd": sensor, "compared_edges": len(keys),
        "note": "Only links in the learned graph are compared; failure-risk links are excluded.",
    }


def transfer_graph(new: DiscoveryData, found: CausalGraph, consensus: CausalGraph) -> CausalGraph:
    """Discovery on a new machine with the fleet graph as a soft prior."""
    have = {e.key for e in found.edges}
    extra: list[Edge] = []
    for e in consensus.edges:
        if e.key in have or e.is_autocorrelation:
            continue
        i, j = new.column(e.source), new.column(e.target)
        x = np.concatenate([ep[: len(ep) - e.lag, i] for ep in new.episodes])
        y = np.concatenate([ep[e.lag :, j] for ep in new.episodes])
        if x.std() < 1e-9 or y.std() < 1e-9:
            extra.append(e)  # nothing observed that could contradict it
            continue
        r = float(np.corrcoef(x, y)[0, 1])
        contradicted = np.sign(r) != np.sign(e.strength) and abs(r) > 2.0 / np.sqrt(len(x))
        if not contradicted:
            extra.append(replace(e, methods=("fleet prior",)))
    return found.with_edges([*found.edges, *extra])

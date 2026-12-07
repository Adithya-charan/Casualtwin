"""Ground-truth DAG utilities: ancestors, correlation traps and JSON export for evaluation."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from causaltwin.simulator.spec import (
    EDGES,
    EVENT,
    HORIZON_STEPS,
    STEP_SECONDS,
    TARGET,
    VARIABLES,
    EdgeSpec,
)


def ancestors(node: str, edges: tuple[EdgeSpec, ...] = EDGES) -> set[str]:
    """All variables with a directed path into ``node`` (any lag)."""
    found: set[str] = set()
    frontier = [node]
    while frontier:
        current = frontier.pop()
        for e in edges:
            if e.target == current and e.source not in found:
                found.add(e.source)
                frontier.append(e.source)
    return found


def descendants(node: str, edges: tuple[EdgeSpec, ...] = EDGES) -> set[str]:
    """All variables reachable from ``node`` by a directed path."""
    found: set[str] = set()
    frontier = [node]
    while frontier:
        current = frontier.pop()
        for e in edges:
            if e.source == current and e.target not in found:
                found.add(e.target)
                frontier.append(e.target)
    return found


def true_causes(target: str = TARGET) -> set[str]:
    """Ground-truth causes (ancestors) of ``target``."""
    return ancestors(target)


def correlation_traps(target: str = TARGET) -> set[str]:
    """Variables statistically associated with ``target`` that are *not* causes of it.

    A variable is associated if it shares an ancestor (or itself is an ancestor) with the target.
    Effects of the target are excluded: they are trivially correlated and nobody would fix them.
    """
    causes = ancestors(target)
    reach_target = causes | {target}
    traps: set[str] = set()
    for v in VARIABLES:
        name = v.name
        if name == target or name in causes or name in descendants(target):
            continue
        if (ancestors(name) | {name}) & reach_target:
            traps.add(name)
    return traps


def ground_truth() -> dict[str, Any]:
    """The full ground truth as a JSON-serialisable dict (served by ``GET /graph/truth``)."""
    causes = sorted(true_causes(TARGET))
    return {
        "step_seconds": STEP_SECONDS,
        "failure_horizon_steps": HORIZON_STEPS,
        "target": TARGET,
        "event": EVENT,
        "nodes": [
            {
                "name": v.name,
                "label": v.label,
                "unit": v.unit,
                "nominal": v.nominal,
                "actionable": v.actionable,
                "cost_per_pct": v.cost_per_pct,
                "safe_range": list(v.safe_range) if v.safe_range else None,
                "hidden_confounder_capable": v.is_confounder,
                "autocorrelated": v.link == "identity" and v.persistence > 0.0,
            }
            for v in VARIABLES
        ],
        "edges": [
            {
                "source": e.source,
                "target": e.target,
                "lag": e.lag,
                "sign": e.sign,
                "note": e.note,
            }
            for e in EDGES
        ],
        "true_causes_of_failure": causes,
        "correlation_traps": sorted(correlation_traps(TARGET)),
        "root_cause": "coolant_pressure",
    }


def write_ground_truth(path: str | Path) -> Path:
    """Write :func:`ground_truth` to ``path`` as pretty JSON and return the path."""
    out = Path(path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(ground_truth(), indent=2, ensure_ascii=False), encoding="utf-8")
    return out

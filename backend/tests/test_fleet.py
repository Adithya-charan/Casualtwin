"""Fleet Causal Diff."""

from __future__ import annotations

import numpy as np
import pytest

from causaltwin.discovery.graph import CausalGraph, Edge
from causaltwin.fleet.diff import diff_fleet, simulate_fleet
from causaltwin.simulator import FactorySimulator
from causaltwin.simulator.spec import EDGES, VARIABLE_NAMES

NAMES = list(VARIABLE_NAMES)


def _graph() -> CausalGraph:
    from dataclasses import fields

    values = {"strength": 0.5, "confidence": 1.0, "methods": ("truth",)}
    edges = []
    for e in EDGES:
        kw = {"source": e.source, "target": e.target, "lag": e.lag}
        kw.update({f.name: values[f.name] for f in fields(Edge) if f.name in values})
        edges.append(Edge(**kw))
    return CausalGraph(tuple(NAMES), tuple(edges))


def test_edge_gain_changes_only_the_altered_machine() -> None:
    plain = FactorySimulator(seed=3, burn_in=0).run(200)
    same = FactorySimulator(seed=3, burn_in=0)
    same.set_edge_gain("rpm", "vibration", 1.0)
    assert np.allclose(plain[NAMES], same.run(200)[NAMES])
    changed = FactorySimulator(seed=3, burn_in=0)
    changed.set_edge_gain("rpm", "vibration", 3.0)
    assert not np.allclose(plain["vibration"], changed.run(200)["vibration"])
    with pytest.raises(ValueError):
        changed.set_edge_gain("vibration", "rpm", 2.0)


def test_diff_flags_the_changed_machine_and_not_a_healthy_fleet() -> None:
    graph = _graph()
    assert not diff_fleet(NAMES, graph, simulate_fleet(NAMES, seed=11))["flags"]
    fleet = simulate_fleet(NAMES, seed=11, changes={"M-3": ("vibration", "acoustic_noise", 2.0)})
    flags = diff_fleet(NAMES, graph, fleet)["flags"]
    assert flags[0]["machine"] == "M-3"
    assert any((f["source"], f["target"]) == ("vibration", "acoustic_noise") for f in flags)

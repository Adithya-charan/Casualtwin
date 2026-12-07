"""Asset hierarchy: structure, honesty about data sources, and agreement with the frontend map."""

from __future__ import annotations

import re
from pathlib import Path

from fastapi.testclient import TestClient

from causaltwin.api.main import create_app
from causaltwin.api.service import TwinService
from causaltwin.hierarchy import FLEET_MACHINES, LIVE_MACHINE, LIVE_MACHINES, build_hierarchy, component_of_variable
from causaltwin.simulator.spec import VARIABLES

COMPONENT_MAP_TS = Path(__file__).resolve().parents[2] / "frontend" / "src" / "twin" / "componentMap.ts"


def test_every_simulator_variable_belongs_to_exactly_one_component() -> None:
    tree = build_hierarchy()
    live = tree.machine(LIVE_MACHINE)
    assert live is not None
    seen = [s.variable for c in live.components for s in c.sensors]
    assert sorted(seen) == sorted(v.name for v in VARIABLES)
    assert len(seen) == len(set(seen))
    assert all(component_of_variable(v.name) for v in VARIABLES)
    assert component_of_variable("nope") is None


def test_only_the_live_machine_claims_live_telemetry() -> None:
    tree = build_hierarchy()
    live = [m for m in tree.machines() if m.live_telemetry]
    assert [m.id for m in live] == list(LIVE_MACHINES) and all(m.data_source == "live_simulator" for m in live)
    assert LIVE_MACHINES[0] == LIVE_MACHINE
    fleet = [m for m in tree.machines() if not m.live_telemetry]
    assert [m.id for m in fleet] == list(FLEET_MACHINES)
    assert all(m.data_source == "simulated_comparison" and not m.live_telemetry for m in fleet)
    assert tree.simulated is True
    ids = [s.id for m in tree.machines() for c in m.components for s in c.sensors]
    assert len(ids) == len(set(ids))  # sensor ids are unique across the factory


def test_backend_components_match_the_frontend_component_map() -> None:
    ts = COMPONENT_MAP_TS.read_text(encoding="utf-8")
    pattern = r'^  (\w+): \{\s+id: "\w+",\s+label: "[^"]+",\s+variables: \[([^\]]*)\]'
    front = {m.group(1): set(re.findall(r'"([a-z_]+)"', m.group(2))) for m in re.finditer(pattern, ts, re.M)}
    live = build_hierarchy().machine(LIVE_MACHINE)
    assert live is not None
    back = {c.id.split("/")[1]: {s.variable for s in c.sensors} for c in live.components}
    assert front and front == back


def test_hierarchy_endpoints() -> None:
    app = create_app(service=TwinService(), train=False)
    with TestClient(app) as c:
        tree = c.get("/hierarchy").json()
        assert tree["simulated"] is True and [z["id"] for z in tree["zones"]] == ["line-a-live", "fleet-comparison"]
        one = c.get(f"/hierarchy/machines/{LIVE_MACHINE}").json()
        assert one["zone"] == "line-a-live" and one["machine"]["data_source"] == "live_simulator"
        assert c.get("/hierarchy/machines/M-99").status_code == 404

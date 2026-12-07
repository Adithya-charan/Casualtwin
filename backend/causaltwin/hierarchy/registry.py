"""Static asset hierarchy: Factory → Zone → Machine → Component → Sensor.

This module only *describes* what exists; it adds no telemetry. Two kinds of machine are kept
apart on purpose:

* ``live_simulator`` – the machines (``M-01``, ``M-02``, ``M-03``) that can run a live simulator
  stream, with alarms and recommendations. Their variables come from
  :data:`causaltwin.simulator.spec.VARIABLES`. Only ``M-01`` runs at start-up.
* ``simulated_comparison`` – the machines ``M-1…M-5`` that the Fleet Causal Diff generates as
  batch simulations. They have no live stream, no alarms and no recommendations, and they are
  *not* the same physical asset as ``M-01``.

Nothing here is wired to real equipment, a PLC or a field bus.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal

from causaltwin.simulator.spec import EVENT, TARGET, VARIABLES

DataSource = Literal["live_simulator", "simulated_comparison"]

LIVE_MACHINE = "M-01"
#: Machines that can run a live simulator stream. ``M-01`` starts with the service; the others are started on
#: demand (each costs CPU, so the number is capped) and each train their own model on first use.
LIVE_MACHINES: tuple[str, ...] = ("M-01", "M-02", "M-03")
#: Simulator seed per live machine (distinct seeds → distinct, independent simulated machines).
LIVE_SEEDS: dict[str, int] = {"M-02": 1021, "M-03": 1042}
#: Offset added to the history seed, so each machine learns from its own simulated failure history.
LIVE_HISTORY_OFFSETS: dict[str, int] = {"M-02": 11, "M-03": 23}
#: Machine ids the Fleet Causal Diff simulates (see ``TwinService.fleet``).
FLEET_MACHINES: tuple[str, ...] = tuple(f"M-{k}" for k in range(1, 6))
FACTORY_ID = "line-a"
FACTORY_NAME = "Line A"
LIVE_ZONE = "line-a-live"
FLEET_ZONE = "fleet-comparison"

#: Component id → (label, backend variables physically measured at / driven by it).
#: Mirrors ``frontend/src/twin/componentMap.ts`` (a test keeps the two in step).
COMPONENT_DEFS: dict[str, tuple[str, tuple[str, ...]]] = {
    "motor": ("Electric Motor", ("motor_current", "rpm", "power_draw")),
    "cooling": ("Cooling System", ("coolant_pressure",)),
    "pipes": ("Coolant Pipes", ("coolant_flow",)),
    "bearings": ("Bearing Assembly", ("bearing_wear", "vibration", "lubricant_level")),
    "shaft": ("Shaft & Coupling", ("load",)),
    "housing": ("Housing & Base Frame", ("temperature", "ambient_temp", "acoustic_noise")),
    "junction": ("Junction Box · Failure Beacon", (TARGET, EVENT)),
}

_SPEC = {v.name: v for v in VARIABLES}
_VAR_TO_COMPONENT = {v: c for c, (_, vs) in COMPONENT_DEFS.items() for v in vs}


def component_of_variable(variable: str) -> str | None:
    """Component id that owns a backend variable, or ``None`` if it is unknown."""
    return _VAR_TO_COMPONENT.get(variable)


@dataclass(frozen=True)
class SensorNode:
    """One backend variable as seen from the hierarchy."""

    id: str
    variable: str
    label: str
    unit: str
    actionable: bool
    #: ``derived`` = model output or event, not a physical probe.
    kind: Literal["measured", "derived"]


@dataclass(frozen=True)
class ComponentNode:
    """A physical sub-assembly of a machine and the sensors that observe it."""

    id: str
    label: str
    sensors: list[SensorNode] = field(default_factory=list)


@dataclass(frozen=True)
class MachineNode:
    """A machine, with an explicit statement of where its data comes from."""

    id: str
    label: str
    data_source: DataSource
    #: Live telemetry, alarms and recommendations exist only for ``live_simulator`` machines.
    live_telemetry: bool
    components: list[ComponentNode] = field(default_factory=list)


@dataclass(frozen=True)
class ZoneNode:
    """A group of machines."""

    id: str
    label: str
    machines: list[MachineNode] = field(default_factory=list)


@dataclass(frozen=True)
class Hierarchy:
    """The whole factory tree."""

    id: str
    label: str
    simulated: bool
    zones: list[ZoneNode] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        """JSON-ready tree."""
        return asdict(self)

    def machines(self) -> list[MachineNode]:
        """Every machine, in zone order."""
        return [m for z in self.zones for m in z.machines]

    def machine(self, machine_id: str) -> MachineNode | None:
        """Look a machine up by id."""
        return next((m for m in self.machines() if m.id == machine_id), None)

    def zone_of(self, machine_id: str) -> ZoneNode | None:
        """Zone that contains a machine."""
        return next((z for z in self.zones if any(m.id == machine_id for m in z.machines)), None)


def _components(machine_id: str) -> list[ComponentNode]:
    out: list[ComponentNode] = []
    for cid, (label, variables) in COMPONENT_DEFS.items():
        sensors = []
        for name in variables:
            spec = _SPEC[name]
            sensors.append(SensorNode(
                id=f"{machine_id}/{cid}/{name}", variable=name, label=spec.label, unit=spec.unit,
                actionable=spec.actionable, kind="derived" if name in (TARGET, EVENT) else "measured",
            ))
        out.append(ComponentNode(id=f"{machine_id}/{cid}", label=label, sensors=sensors))
    return out


def build_hierarchy() -> Hierarchy:
    """Build the factory tree: the live machine plus the simulated comparison machines."""
    live = [MachineNode(m, f"Machine {m}", "live_simulator", True, _components(m)) for m in LIVE_MACHINES]
    fleet = [MachineNode(m, f"Machine {m} (simulated comparison)", "simulated_comparison", False, _components(m))
             for m in FLEET_MACHINES]
    return Hierarchy(
        id=FACTORY_ID, label=FACTORY_NAME, simulated=True,
        zones=[
            ZoneNode(LIVE_ZONE, "Live twin", live),
            ZoneNode(FLEET_ZONE, "Fleet comparison (batch simulations)", fleet),
        ],
    )

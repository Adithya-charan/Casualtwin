"""Static specification of the simulated factory line.

This module is *data only*: the variables (units, nominal values, dynamics, actionability, cost)
and the ground-truth causal DAG. The structural equations live in :mod:`mechanisms` and the
time-stepping engine in :mod:`engine`. Tests check that the equations really use exactly the
parents declared here, so this file is the single source of truth for evaluation.

The DAG (all edges lagged, ``tau`` in simulation steps; one step = one minute)::

    ambient_temp* --(1,-)--> coolant_pressure --(1,+)--> coolant_flow --(1,-)--> temperature
    ambient_temp* --(1,+)--> motor_current       coolant_pressure --(2,-)--> motor_current
    ambient_temp* --(2,+)--> temperature         motor_current   --(2,+)--> temperature
    load --(1,+)--> motor_current                motor_current   --(2,+)--> failure_prob
    rpm  --(1,+)--> motor_current                bearing_wear    --(3,+)--> failure_prob
    load --(1,-)--> rpm                          motor_current   --(2,+)--> bearing_wear
    load --(1,+)--> bearing_wear                 lubricant_level --(2,-)--> bearing_wear
    bearing_wear --(1,+)--> vibration --(1,+)--> acoustic_noise
    rpm --> vibration / acoustic_noise / power_draw;  motor_current --> power_draw
    failure_prob --(1,+)--> failure_event            (* = optionally hidden confounder)

Correlation traps (strongly associated with failure, but *not* causes): ``temperature``,
``vibration``, ``acoustic_noise``, ``power_draw``, ``coolant_flow``. The root cause the twin must
find is ``coolant_pressure`` (acting through ``motor_current``).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

Link = Literal["identity", "logistic", "bernoulli"]

#: ``failure_prob`` is the probability that a failure occurs within this many future steps.
HORIZON_STEPS = 50
#: Wall-clock meaning of one simulation step.
STEP_SECONDS = 60
#: Name of the variables the failure outcome is read from.
TARGET = "failure_prob"
EVENT = "failure_event"


@dataclass(frozen=True)
class VariableSpec:
    """One node of the factory line.

    Dynamics (``identity`` link): ``x_t = phi * x_{t-1} + (1 - phi) * (target + fault) + sd * eps``
    where ``target`` is the structural function of the lagged parents.
    """

    name: str
    label: str
    unit: str
    nominal: float
    persistence: float = 0.0
    noise_sd: float = 0.0
    measurement_sd: float = 0.0
    actionable: bool = False
    cost_per_pct: float = 0.0
    safe_range: tuple[float, float] | None = None
    link: Link = "identity"
    is_confounder: bool = False


@dataclass(frozen=True)
class EdgeSpec:
    """A directed causal edge ``source(t - lag) -> target(t)`` with its sign."""

    source: str
    target: str
    lag: int
    sign: int
    note: str = ""


# fmt: off
VARIABLES: tuple[VariableSpec, ...] = (
    VariableSpec("ambient_temp", "Ambient Temperature", "°C", 25.0, 0.98, 0.25, 0.2,
                 safe_range=(5.0, 40.0), is_confounder=True),
    VariableSpec("coolant_pressure", "Coolant Pressure", "bar", 4.0, 0.90, 0.05, 0.02,
                 actionable=True, cost_per_pct=1.0, safe_range=(2.8, 5.5)),
    VariableSpec("coolant_flow", "Coolant Flow", "L/min", 12.0, 0.60, 0.12, 0.1,
                 actionable=True, cost_per_pct=1.0, safe_range=(8.0, 16.0)),
    VariableSpec("load", "Machine Load", "pu", 1.0, 0.97, 0.01, 0.01,
                 actionable=True, cost_per_pct=3.0, safe_range=(0.4, 1.25)),
    VariableSpec("rpm", "Shaft Speed", "rpm", 1500.0, 0.90, 6.0, 3.0,
                 actionable=True, cost_per_pct=2.5, safe_range=(1200.0, 1650.0)),
    VariableSpec("lubricant_level", "Lubricant Level", "%", 80.0, 0.995, 0.25, 0.3,
                 actionable=True, cost_per_pct=0.5, safe_range=(50.0, 100.0)),
    VariableSpec("bearing_wear", "Bearing Wear", "index", 0.20, 0.95, 0.004, 0.005,
                 safe_range=(0.0, 0.6)),
    VariableSpec("motor_current", "Motor Current", "A", 50.0, 0.50, 0.6, 1.2,
                 safe_range=(30.0, 70.0)),
    VariableSpec("temperature", "Machine Temperature", "°C", 60.0, 0.85, 0.25, 0.2,
                 actionable=True, cost_per_pct=4.0, safe_range=(30.0, 85.0)),
    VariableSpec("vibration", "Vibration", "mm/s", 2.0, 0.60, 0.08, 0.06,
                 actionable=True, cost_per_pct=6.0, safe_range=(0.0, 4.5)),
    VariableSpec("acoustic_noise", "Acoustic Noise", "dB", 70.0, 0.50, 0.4, 0.3,
                 safe_range=(50.0, 90.0)),
    VariableSpec("power_draw", "Power Draw", "kW", 30.0, 0.50, 0.2, 0.2,
                 safe_range=(15.0, 45.0)),
    VariableSpec(TARGET, "Failure Probability", "", 0.015, 0.0, 0.15, 0.0, link="logistic"),
    VariableSpec(EVENT, "Failure Event", "", 0.0, 0.0, 0.0, 0.0, link="bernoulli"),
)

EDGES: tuple[EdgeSpec, ...] = (
    EdgeSpec("ambient_temp", "coolant_pressure", 1, -1, "hot ambient slightly lowers pressure"),
    EdgeSpec("ambient_temp", "motor_current", 1, +1, "hot windings draw more current"),
    EdgeSpec("ambient_temp", "temperature", 2, +1, "ambient heat soaks into the housing"),
    EdgeSpec("coolant_pressure", "coolant_flow", 1, +1, "flow follows pressure (~sqrt)"),
    EdgeSpec("coolant_pressure", "motor_current", 2, -1, "ROOT CAUSE: low pressure -> overload"),
    EdgeSpec("coolant_flow", "temperature", 1, -1, "flow carries heat away"),
    EdgeSpec("load", "rpm", 1, -1, "speed droop under load"),
    EdgeSpec("load", "motor_current", 1, +1, "more torque, more current"),
    EdgeSpec("load", "bearing_wear", 1, +1, "load wears bearings"),
    EdgeSpec("rpm", "motor_current", 1, +1, "faster shaft, more current"),
    EdgeSpec("rpm", "vibration", 1, +1, "speed excites vibration"),
    EdgeSpec("rpm", "acoustic_noise", 2, +1, "speed raises noise"),
    EdgeSpec("rpm", "power_draw", 1, +1, "speed raises power"),
    EdgeSpec("lubricant_level", "bearing_wear", 2, -1, "lubricant protects bearings"),
    EdgeSpec("motor_current", "bearing_wear", 2, +1, "overload accelerates wear"),
    EdgeSpec("motor_current", "temperature", 2, +1, "I^2 R heating"),
    EdgeSpec("motor_current", "power_draw", 1, +1, "power = V * I"),
    EdgeSpec("motor_current", TARGET, 2, +1, "overload drives failure risk"),
    EdgeSpec("bearing_wear", "vibration", 1, +1, "worn bearings vibrate"),
    EdgeSpec("bearing_wear", TARGET, 3, +1, "worn bearings drive failure risk"),
    EdgeSpec("vibration", "acoustic_noise", 1, +1, "vibration radiates as noise"),
    EdgeSpec(TARGET, EVENT, 1, +1, "failure events are drawn from the risk"),
)
# fmt: on

VARIABLE_NAMES: tuple[str, ...] = tuple(v.name for v in VARIABLES)
SPEC_BY_NAME: dict[str, VariableSpec] = {v.name: v for v in VARIABLES}
MAX_LAG: int = max(e.lag for e in EDGES)

#: Variables the operator can change, with their cost; used by the recommender and baseline.
ACTIONABLE: tuple[str, ...] = tuple(v.name for v in VARIABLES if v.actionable)


def parents_of(name: str) -> list[EdgeSpec]:
    """Return the declared ground-truth parent edges of ``name``."""
    return [e for e in EDGES if e.target == name]

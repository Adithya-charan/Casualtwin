"""Fault injection: scheduled disturbances that shift a variable's structural target."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class FaultKind:
    """How one kind of fault disturbs the system.

    The offset added to the variable's target is ``magnitude * severity`` after a linear ramp of
    ``ramp_steps``. ``duration=None`` means the fault persists until the end of the run.
    """

    variable: str
    magnitude: float
    ramp_steps: int
    duration: int | None = None
    description: str = ""


FAULT_KINDS: dict[str, FaultKind] = {
    "coolant_degradation": FaultKind(
        "coolant_pressure", -1.1, 30, None, "pump wear / leak: coolant pressure drifts down"
    ),
    "bearing_wear_acceleration": FaultKind(
        "bearing_wear", 0.60, 60, None, "contamination: bearings wear much faster"
    ),
    "load_spike": FaultKind("load", 0.50, 5, 80, "sustained overload for ~80 minutes"),
    "lubricant_leak": FaultKind(
        "lubricant_level", -45.0, 100, None, "slow leak: lubricant level drains"
    ),
}


@dataclass
class Fault:
    """A scheduled fault instance (``severity`` in ``[0, 1]``)."""

    kind: str
    start_t: int
    severity: float

    def __post_init__(self) -> None:
        if self.kind not in FAULT_KINDS:
            raise ValueError(f"unknown fault kind {self.kind!r}; choose from {sorted(FAULT_KINDS)}")
        if not 0.0 <= self.severity <= 1.0:
            raise ValueError("severity must be within [0, 1]")

    @property
    def variable(self) -> str:
        """Name of the variable this fault disturbs."""
        return FAULT_KINDS[self.kind].variable

    def offset(self, t: int) -> float:
        """Offset added to the disturbed variable's target at step ``t``."""
        spec = FAULT_KINDS[self.kind]
        if t < self.start_t:
            return 0.0
        if spec.duration is not None and t >= self.start_t + spec.duration:
            return 0.0
        progress = float(np.clip((t - self.start_t + 1) / spec.ramp_steps, 0.0, 1.0))
        return spec.magnitude * self.severity * progress

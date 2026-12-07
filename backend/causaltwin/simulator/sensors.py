"""Sensor faults: the *reading* is wrong, the machine is fine.

These are injected into the observed frame only; the true state (and every physical mechanism) is
untouched, so the ground truth cleanly separates a lying sensor from a real physical change.

Kinds: ``stuck`` (reading frozen at its value when the fault began), ``drift`` (slowly growing
error), ``offset`` (constant bias), ``spike`` (occasional large outliers). ``magnitude`` is a
fraction of the variable's nominal value.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

SENSOR_FAULT_KINDS = ("stuck", "drift", "offset", "spike")


@dataclass
class SensorFault:
    """One sensor fault on ``var`` starting at step ``start_t``."""

    var: str
    kind: str
    start_t: int
    magnitude: float = 0.25
    held: float | None = None  # stuck-at value, set on first use

    def __post_init__(self) -> None:
        if self.kind not in SENSOR_FAULT_KINDS:
            raise ValueError(f"unknown sensor fault kind {self.kind!r}; choose from {SENSOR_FAULT_KINDS}")

    def corrupt(self, value: float, t: int, nominal: float, rng: np.random.Generator) -> float:
        """The reading the faulty sensor reports at step ``t`` for true reading ``value``."""
        if t < self.start_t:
            return value
        scale = self.magnitude * abs(nominal)
        if self.kind == "stuck":
            if self.held is None:
                self.held = value
            return self.held
        if self.kind == "offset":
            return value + scale
        if self.kind == "drift":
            return value + scale * min(1.0, (t - self.start_t + 1) / 60.0)
        return value + (float(rng.choice([-1.0, 1.0])) * 3.0 * scale if rng.random() < 0.15 else 0.0)

    def to_dict(self) -> dict[str, object]:
        """JSON-friendly form."""
        return {"var": self.var, "kind": self.kind, "start_t": self.start_t, "magnitude": self.magnitude}

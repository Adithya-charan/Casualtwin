"""Operator knowledge constraints: edges the operator marks impossible or required."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from causaltwin.discovery.graph import Edge


@dataclass(frozen=True)
class Constraints:
    """Prior knowledge passed to discovery.

    ``forbidden`` entries are ``(source, target, lag)`` where ``lag=None`` forbids every lag.
    ``required`` entries must always be present (they need a concrete lag).
    """

    forbidden: frozenset[tuple[str, str, int | None]] = field(default_factory=frozenset)
    required: frozenset[tuple[str, str, int]] = field(default_factory=frozenset)

    def is_forbidden(self, source: str, target: str, lag: int) -> bool:
        """Whether ``source(t-lag) -> target(t)`` is ruled out."""
        return (source, target, lag) in self.forbidden or (source, target, None) in self.forbidden

    def is_required(self, source: str, target: str, lag: int) -> bool:
        """Whether the edge must be kept."""
        return (source, target, lag) in self.required

    def __bool__(self) -> bool:
        return bool(self.forbidden or self.required)

    def apply(self, edges: Iterable[Edge]) -> list[Edge]:
        """Drop forbidden edges and add missing required ones (with zero strength)."""
        kept = [e for e in edges if not self.is_forbidden(e.source, e.target, e.lag)]
        have = {e.key for e in kept}
        for src, tgt, lag in sorted(self.required):
            if (src, tgt, lag) not in have:
                kept.append(Edge(src, tgt, lag, methods=("operator",), agreement=1.0))
        return kept

    def to_dict(self) -> dict[str, Any]:
        """JSON-serialisable form."""
        return {
            "forbidden": [
                {"source": s, "target": t, "lag": lag} for s, t, lag in sorted(
                    self.forbidden, key=lambda x: (x[0], x[1], -1 if x[2] is None else x[2])
                )
            ],
            "required": [{"source": s, "target": t, "lag": lag} for s, t, lag in sorted(self.required)],
        }

    @classmethod
    def from_dict(cls, payload: Mapping[str, Any]) -> Constraints:
        """Build from the ``POST /constraints`` payload."""
        forbidden = frozenset(
            (str(d["source"]), str(d["target"]), None if d.get("lag") is None else int(d["lag"]))
            for d in payload.get("forbidden", [])
        )
        required = frozenset(
            (str(d["source"]), str(d["target"]), int(d["lag"])) for d in payload.get("required", [])
        )
        return cls(forbidden, required)


NO_CONSTRAINTS = Constraints()

_SENSOR_VARS = (
    "coolant_pressure", "coolant_flow", "load", "rpm", "lubricant_level", "bearing_wear",
    "motor_current", "temperature", "vibration",
)


def factory_operator_constraints(with_required: bool = False) -> Constraints:
    """Plausible operator knowledge for the factory line.

    *Negative* knowledge (always included): acoustic noise and power draw are leaf sensors, the
    risk score is an outcome (it causes nothing), and ambient temperature is exogenous. With
    ``with_required=True`` the operator also asserts one mechanism, coolant pressure -> motor
    current at lag 2 (used to measure the F1 gain of operator constraints).
    """
    outcome = (*_SENSOR_VARS, "ambient_temp", "acoustic_noise", "power_draw")
    forbidden: set[tuple[str, str, int | None]] = {("failure_prob", t, None) for t in outcome}
    forbidden |= {
        (s, t, None)
        for s in ("acoustic_noise", "power_draw")
        for t in (*_SENSOR_VARS, "failure_prob")
    }
    forbidden |= {
        (s, "ambient_temp", None) for s in (*_SENSOR_VARS, "acoustic_noise", "power_draw")
    }
    required = frozenset({("coolant_pressure", "motor_current", 2)}) if with_required else frozenset()
    return Constraints(frozenset(forbidden), required)

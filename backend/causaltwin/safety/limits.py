"""Machine operating limits used by the Safety Guardian (all configurable, none secret)."""

from __future__ import annotations

from dataclasses import asdict, dataclass, fields
from typing import Any

from causaltwin.simulator.spec import SPEC_BY_NAME

RPM_NOMINAL = SPEC_BY_NAME["rpm"].nominal


def throughput(rpm: Any, load: Any) -> Any:
    """Production throughput in per-unit of nominal: shaft speed times machine load.

    This is a *derived KPI*, not a causal node: output of a line is taken as proportional to how
    fast and how heavily the machine runs.
    """
    return (rpm / RPM_NOMINAL) * load


@dataclass(frozen=True)
class SafetyLimits:
    """Hard limits (violation => REJECTED) and soft thresholds (=> WARNING)."""

    min_throughput: float = 0.90  # per-unit of nominal production
    max_power_kw: float = 38.0  # energy consumption
    max_vibration: float = 4.0  # mm/s
    max_temperature: float = 80.0  # degC
    max_motor_current: float = 65.0  # A
    max_action_pct: float = 20.0  # largest single parameter change allowed
    max_cost: float = 40.0  # intervention cost units
    max_side_effect_pct: float = 25.0  # collateral change of any other variable
    soft_margin: float = 0.05  # within this fraction of a hard limit => WARNING
    min_confidence: float = 0.5  # below this the evidence is too thin to decide alone

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SafetyLimits:
        """Build from a (possibly partial) dict; unknown keys are rejected."""
        known = {f.name for f in fields(cls)}
        bad = set(data) - known
        if bad:
            raise ValueError(f"unknown safety limit(s): {sorted(bad)}")
        return cls(**{k: float(v) for k, v in data.items()})


DEFAULT_LIMITS = SafetyLimits()

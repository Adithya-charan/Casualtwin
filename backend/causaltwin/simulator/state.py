"""Machine operating state, derived from the true failure risk and the failure event."""

from __future__ import annotations

#: Risk thresholds (probability of failure within the horizon) separating the states.
DEGRADED_RISK = 0.2
CRITICAL_RISK = 0.5

STATES = ("normal", "degraded", "critical", "failed")


def operating_state(risk: float, failure_event: float = 0.0) -> str:
    """Classify one step: ``failed`` if a failure event occurred, else by risk level."""
    if failure_event >= 0.5:
        return "failed"
    if risk >= CRITICAL_RISK:
        return "critical"
    if risk >= DEGRADED_RISK:
        return "degraded"
    return "normal"

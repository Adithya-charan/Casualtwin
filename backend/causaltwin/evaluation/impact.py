"""Business impact: expected downtime cost avoided by the causal fix versus the SHAP baseline fix.

All monetary inputs are *assumptions* with clearly labelled defaults; override them for a real
plant. Costs are in Indian rupees (INR).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class CostModel:
    """Economic assumptions for one failure of the machine."""

    downtime_hours: float = 6.0
    downtime_cost_per_hour_inr: float = 250_000.0
    repair_cost_inr: float = 150_000.0
    inr_per_intervention_cost_unit: float = 1_000.0

    @property
    def cost_per_failure_inr(self) -> float:
        """Total loss of one failure: lost production plus repair."""
        return self.downtime_hours * self.downtime_cost_per_hour_inr + self.repair_cost_inr


@dataclass(frozen=True)
class Impact:
    """Expected money saved by acting with one strategy versus another."""

    failures_prevented: float
    saved_inr: float
    intervention_cost_inr: float
    net_inr: float

    def to_dict(self) -> dict[str, float]:
        """JSON-friendly form."""
        return {
            "failures_prevented": round(self.failures_prevented, 4),
            "saved_inr": round(self.saved_inr),
            "intervention_cost_inr": round(self.intervention_cost_inr),
            "net_inr": round(self.net_inr),
        }


def impact(
    risk_before: float,
    risk_after: float,
    intervention_cost: float,
    model: CostModel | None = None,
) -> Impact:
    """Expected failures prevented by moving risk from ``risk_before`` to ``risk_after``."""
    m = model or CostModel()
    prevented = max(0.0, risk_before - risk_after)
    saved = prevented * m.cost_per_failure_inr
    spend = intervention_cost * m.inr_per_intervention_cost_unit
    return Impact(prevented, saved, spend, saved - spend)


def compare_impact(
    risk_none: float,
    causal_risk: float,
    causal_cost: float,
    baseline_risk: float,
    baseline_cost: float,
    model: CostModel | None = None,
) -> dict[str, Any]:
    """Money saved by each strategy against doing nothing, and CausalTwin's edge over SHAP."""
    causal = impact(risk_none, causal_risk, causal_cost, model)
    baseline = impact(risk_none, baseline_risk, baseline_cost, model)
    m = model or CostModel()
    return {
        "assumptions": {
            "downtime_hours": m.downtime_hours,
            "downtime_cost_per_hour_inr": m.downtime_cost_per_hour_inr,
            "repair_cost_inr": m.repair_cost_inr,
            "cost_per_failure_inr": m.cost_per_failure_inr,
            "inr_per_intervention_cost_unit": m.inr_per_intervention_cost_unit,
        },
        "causaltwin": causal.to_dict(),
        "shap_baseline": baseline.to_dict(),
        "extra_saved_vs_baseline_inr": round(causal.net_inr - baseline.net_inr),
    }

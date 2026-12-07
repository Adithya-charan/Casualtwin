"""Factory-line digital twin with a known ground-truth causal graph."""

from causaltwin.simulator.engine import FactorySimulator, Intervention, RolloutResult
from causaltwin.simulator.faults import FAULT_KINDS, Fault
from causaltwin.simulator.scenarios import (
    Dataset,
    FaultPlan,
    generate_dataset,
    random_fault_plans,
    run_episode,
)
from causaltwin.simulator.spec import (
    ACTIONABLE,
    EDGES,
    HORIZON_STEPS,
    SPEC_BY_NAME,
    VARIABLE_NAMES,
    VARIABLES,
    EdgeSpec,
    VariableSpec,
)
from causaltwin.simulator.truth import correlation_traps, ground_truth, true_causes

__all__ = [
    "ACTIONABLE",
    "EDGES",
    "FAULT_KINDS",
    "HORIZON_STEPS",
    "SPEC_BY_NAME",
    "VARIABLES",
    "VARIABLE_NAMES",
    "Dataset",
    "EdgeSpec",
    "FactorySimulator",
    "Fault",
    "FaultPlan",
    "Intervention",
    "RolloutResult",
    "VariableSpec",
    "correlation_traps",
    "generate_dataset",
    "ground_truth",
    "random_fault_plans",
    "run_episode",
    "true_causes",
]

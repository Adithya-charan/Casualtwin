"""Evaluation: verification in the simulator, the oracle yardstick, the correlation-trap proof."""

from causaltwin.evaluation.oracle import best_fix, ineffective_variables, oracle_sweep
from causaltwin.evaluation.verify import Action, Outcome, compare, verify

__all__ = [
    "Action",
    "Outcome",
    "best_fix",
    "compare",
    "ineffective_variables",
    "oracle_sweep",
    "verify",
]

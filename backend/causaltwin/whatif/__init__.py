"""What-if simulation of interventions and time-to-act analysis."""

from causaltwin.whatif.engine import VariableTrajectory, WhatIfResult, run_whatif, single
from causaltwin.whatif.timing import DelayOption, Timing, time_to_act

__all__ = [
    "DelayOption",
    "Timing",
    "VariableTrajectory",
    "WhatIfResult",
    "run_whatif",
    "single",
    "time_to_act",
]

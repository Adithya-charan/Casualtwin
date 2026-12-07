"""The three refutation checks run, and a failed check lowers confidence and is flagged."""

from __future__ import annotations

from typing import Any

import numpy as np

from causaltwin.discovery.graph import Edge
from causaltwin.recommender.search import _confidence
from causaltwin.scm.model import Intervention
from causaltwin.scm.uncertainty import Band, Refutation, refute_effect


def test_refutations_on_the_real_cause(twin: Any, broken_history: np.ndarray) -> None:
    out = refute_effect(twin.data, twin.graph, broken_history, (Intervention("coolant_pressure", 10.0),))
    assert [r.name for r in out] == ["placebo_treatment", "random_common_cause", "data_subset"]
    by_name = {r.name: r for r in out}
    assert by_name["placebo_treatment"].original > 0.1
    # decoupling the treatment from the system must remove most of the effect
    assert by_name["placebo_treatment"].passed and by_name["random_common_cause"].passed


def test_failed_refutation_is_flagged_and_lowers_confidence() -> None:
    path = [Edge("coolant_pressure", "motor_current", 2, stability=1.0)]
    band_ = Band(0.2, 0.18, 0.22)
    good = [Refutation("placebo_treatment", True, 0.5, 0.0, "")]
    bad = [Refutation("placebo_treatment", False, 0.5, 0.5, "")]
    high, no_flags = _confidence(path, good, band_, 0.8)
    low, flags = _confidence(path, bad, band_, 0.8)
    assert low < high and not no_flags and flags == ["refutation 'placebo_treatment' failed"]

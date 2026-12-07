"""Shared fixtures: one small trained twin for all engine tests."""

from __future__ import annotations

import warnings
from typing import Any

import numpy as np
import pytest

from causaltwin.discovery.data import prepare
from causaltwin.simulator import FactorySimulator, generate_dataset
from causaltwin.simulator.scenarios import HISTORICAL_FAULT_MIX
from causaltwin.twin import TwinModel


@pytest.fixture(scope="session")
def dataset() -> Any:
    """A small failure history (8 episodes x 700 steps)."""
    return generate_dataset(8, 700, seed=3, kind_weights=HISTORICAL_FAULT_MIX)


@pytest.fixture(scope="session")
def twin(dataset: Any) -> TwinModel:
    """A twin trained without graph bootstrap (fast); enough to exercise every code path."""
    warnings.filterwarnings("ignore")
    return TwinModel.train(prepare(dataset.data), n_graph_boot=0, n_scm_boot=3, seed=0)


@pytest.fixture(scope="session")
def broken_history(twin: TwinModel) -> np.ndarray:
    """History of a machine with a coolant fault that has been running for a while."""
    sim = FactorySimulator(seed=5)
    sim.inject_fault("coolant_degradation", 60, 0.9)
    sim.run(160)
    return twin.history(sim.dataframe())

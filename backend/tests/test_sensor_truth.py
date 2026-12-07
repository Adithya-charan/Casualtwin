"""Sensor Truth Check: sensor faults are separated from physical changes."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from causaltwin.integrity import SensorTruthCheck, apply_imputation
from causaltwin.simulator import FactorySimulator
from causaltwin.simulator.sensors import SensorFault


@pytest.fixture(scope="module")
def check(twin: Any) -> SensorTruthCheck:
    return SensorTruthCheck.from_twin(twin)


def _rows(twin: Any, sim: FactorySimulator, n: int = 200) -> np.ndarray:
    return sim.run(n)[list(twin.names)].to_numpy(float)[-40:]


def _suspects(check: SensorTruthCheck, rows: np.ndarray) -> list[str]:
    return [v.var for v in check.check(rows) if v.status == "sensor_fault_suspected"]


def test_sensor_fault_validation_and_physics_untouched() -> None:
    with pytest.raises(ValueError):
        SensorFault("temperature", "melted", 0)
    with pytest.raises(ValueError):
        FactorySimulator(seed=1).inject_sensor_fault("failure_prob", "offset")
    clean, bad = FactorySimulator(seed=5), FactorySimulator(seed=5)
    bad.inject_sensor_fault("temperature", "offset", 100, 0.3)
    a, b = clean.run(160), bad.run(160)
    assert np.allclose(a.drop(columns=["temperature"]).to_numpy(float), b.drop(columns=["temperature"]).to_numpy(float), equal_nan=True)
    assert abs(float((b["temperature"] - a["temperature"]).iloc[-1])) > 1.0


def test_stuck_sensor_holds_value() -> None:
    sim = FactorySimulator(seed=3)
    sim.inject_sensor_fault("vibration", "stuck", 100)
    frame = sim.run(150)
    tail = frame["vibration"].iloc[110:].to_numpy(float)
    assert np.nanstd(tail) < 1e-9


def test_healthy_machine_has_no_suspects(twin: Any, check: SensorTruthCheck) -> None:
    assert _suspects(check, _rows(twin, FactorySimulator(seed=201))) == []


def test_physical_fault_is_real_change_not_sensor_fault(twin: Any, check: SensorTruthCheck) -> None:
    sim = FactorySimulator(seed=301)
    sim.inject_fault("coolant_degradation", 120, 0.9)
    rows = _rows(twin, sim)
    verdicts = check.check(rows)
    assert not [v for v in verdicts if v.status == "sensor_fault_suspected"]
    assert any(v.status == "real_change" for v in verdicts)


def test_offset_on_a_sensor_is_flagged_and_imputed(twin: Any, check: SensorTruthCheck) -> None:
    sim = FactorySimulator(seed=402)
    sim.inject_sensor_fault("temperature", "offset", 150, 0.25)
    rows = _rows(twin, sim)
    verdicts = check.check(rows)
    hit = next(v for v in verdicts if v.var == "temperature")
    assert hit.status == "sensor_fault_suspected" and hit.imputed is not None
    assert hit.integrity < 0.5
    assert [v.var for v in verdicts if v.status == "sensor_fault_suspected"] == ["temperature"]
    names = tuple(twin.names)
    fixed = apply_imputation(rows, names, verdicts)
    j = names.index("temperature")
    assert fixed[-1, j] == pytest.approx(hit.imputed)
    assert abs(fixed[-1, j] - rows[-1, j]) > 1.0  # a reading was actually replaced
    assert np.allclose(np.delete(fixed, j, axis=1), np.delete(rows, j, axis=1))  # other sensors untouched

"""Discrete-time factory simulator with fault injection and verifiable interventions.

The engine is a stateful, steppable structural causal model (one step = one minute):

* :meth:`FactorySimulator.step` / :meth:`run` stream observed sensor data (live demo, datasets);
* :meth:`inject_fault` schedules a fault (``Break the System``);
* :meth:`apply_intervention` performs a hard ``do(X = X_ref * (1 + delta))`` so a recommendation
  can be *verified* in the true system;
* :meth:`fork` clones the current state into ``n_rollouts`` parallel futures that share a noise
  seed, so "no action" vs "apply fix" are compared under common random numbers.

Vectorisation: every state array has shape ``(n_variables, n_rollouts)``; a plain run uses
``n_rollouts == 1``.
"""

from __future__ import annotations

import copy
from collections import deque
from dataclasses import dataclass, field
from typing import Any, cast

import numpy as np
import pandas as pd
from numpy.typing import NDArray

from causaltwin.simulator.faults import Fault
from causaltwin.simulator.mechanisms import MECHANISMS
from causaltwin.simulator.sensors import SensorFault
from causaltwin.simulator.spec import (
    EDGES,
    EVENT,
    HORIZON_STEPS,
    SPEC_BY_NAME,
    TARGET,
    VARIABLE_NAMES,
    VARIABLES,
)

FloatArray = NDArray[np.floating[Any]]

_HIST_LEN = 12  # past states kept (>= max lag and >= the intervention reference window)
_REFERENCE_WINDOW = 5  # an intervention's reference value is the mean of the last 5 true states
_IDX = {name: i for i, name in enumerate(VARIABLE_NAMES)}
_PERSISTENCE = np.array([v.persistence for v in VARIABLES])[:, None]
_NOISE_SD = np.array([v.noise_sd for v in VARIABLES])[:, None]
_MEAS_SD = np.array([v.measurement_sd for v in VARIABLES])[:, None]
_NOMINAL = np.array([v.nominal for v in VARIABLES])


@dataclass
class Intervention:
    """A hard intervention that holds ``var`` at ``X_ref * (1 + delta_pct / 100)``.

    ``X_ref`` is the mean of the last few true states before the intervention starts, resolved
    lazily the first time the intervention becomes active.
    """

    var: str
    delta_pct: float
    start_t: int
    end_t: int | None = None
    value: FloatArray | None = field(default=None, repr=False)

    def active(self, t: int) -> bool:
        """Whether the intervention holds the variable at step ``t``."""
        return t >= self.start_t and (self.end_t is None or t < self.end_t)


@dataclass
class RolloutResult:
    """True (noise-free-measurement) trajectories of ``n_rollouts`` parallel futures."""

    trajectory: FloatArray  # (n_steps, n_variables, n_rollouts)
    t_start: int

    def series(self, var: str) -> FloatArray:
        """Trajectory of ``var`` with shape ``(n_steps, n_rollouts)``."""
        return self.trajectory[:, _IDX[var], :]

    def mean_series(self, var: str) -> FloatArray:
        """Mean over rollouts of ``var``, shape ``(n_steps,)``."""
        return np.asarray(self.series(var).mean(axis=1), dtype=np.float64)

    def failure_probability(self) -> float:
        """Expected P(failure within the rolled-out window), integrating the hazard analytically.

        Uses the per-step hazards implied by the risk trajectory instead of the sampled
        ``failure_event`` draws, which has far lower variance for the same expectation.
        """
        risk = np.clip(self.series(TARGET), 0.0, 1.0 - 1e-9)
        hazard = 1.0 - (1.0 - risk) ** (1.0 / HORIZON_STEPS)
        survive = np.prod(1.0 - hazard, axis=0)
        return float(np.mean(1.0 - survive))

    def failure_rate(self) -> float:
        """Fraction of rollouts in which a ``failure_event`` was actually sampled."""
        events = self.series("failure_event")
        return float(np.mean(events.max(axis=0) > 0.5))


class FactorySimulator:
    """Steppable factory-line digital twin with a known ground-truth causal graph."""

    def __init__(
        self,
        seed: int = 0,
        n_rollouts: int = 1,
        burn_in: int = 300,
        hide_confounder: bool = False,
        missing_rate: float = 0.0,
        dropout_burst: int = 5,
    ) -> None:
        if not 0.0 <= missing_rate < 1.0:
            raise ValueError("missing_rate must be within [0, 1)")
        self.hide_confounder = hide_confounder
        self.missing_rate = missing_rate
        self.dropout_burst = max(1, dropout_burst)
        # separate stream: switching dropout on never changes the physical simulation
        self._drop_rng = np.random.default_rng(seed + 10_007)
        self._drop_left = np.zeros(len(VARIABLE_NAMES), dtype=int)
        self.n_rollouts = n_rollouts
        self.t = -burn_in
        self.faults: list[Fault] = []
        self.interventions: list[Intervention] = []
        self.sensor_faults: list[SensorFault] = []
        #: ``(source, target) -> factor``: this machine's mechanism differs from the nominal one.
        self.edge_gains: dict[tuple[str, str], float] = {}
        self._sensor_rng = np.random.default_rng(seed + 20_011)
        self.events: list[dict[str, Any]] = []
        self._rng = np.random.default_rng(seed)
        self._phase = float(self._rng.uniform(0.0, 1440.0))
        self._hist: deque[FloatArray] = deque(maxlen=_HIST_LEN)
        for _ in range(_HIST_LEN):
            self._hist.append(np.repeat(_NOMINAL[:, None], n_rollouts, axis=1))
        self._obs_rows: list[FloatArray] = []
        self._true_rows: list[FloatArray] = []
        self._recording = False
        for _ in range(burn_in):
            self._advance()
        self._recording = n_rollouts == 1

    # ------------------------------------------------------------------ introspection
    @property
    def observed_names(self) -> list[str]:
        """Names of the sensor columns exposed to downstream consumers."""
        if not self.hide_confounder:
            return list(VARIABLE_NAMES)
        return [n for n in VARIABLE_NAMES if not SPEC_BY_NAME[n].is_confounder]

    def current_state(self) -> dict[str, float]:
        """Latest *true* state (rollout 0), e.g. to display or snapshot."""
        last = self._hist[-1][:, 0]
        return {n: float(last[i]) for i, n in enumerate(VARIABLE_NAMES)}

    # ------------------------------------------------------------------ scheduling
    def inject_fault(self, kind: str, start_t: int | None = None, severity: float = 0.8) -> Fault:
        """Schedule a fault. ``start_t=None`` starts it now."""
        fault = Fault(kind, self.t if start_t is None else start_t, severity)
        self.faults.append(fault)
        self.events.append(
            {"t": fault.start_t, "event": "fault_injected", "kind": kind, "severity": severity}
        )
        return fault

    def apply_intervention(
        self,
        var: str,
        delta_pct: float,
        start_t: int | None = None,
        duration: int | None = None,
        force: bool = False,
    ) -> Intervention:
        """Hold ``var`` at ``X_ref * (1 + delta_pct/100)`` from ``start_t`` (default: now).

        Only actionable variables may be intervened on unless ``force`` is set (used by the
        oracle and by tests to probe non-actionable nodes).
        """
        if var not in SPEC_BY_NAME:
            raise KeyError(f"unknown variable {var!r}")
        if not SPEC_BY_NAME[var].actionable and not force:
            raise ValueError(f"{var!r} is not actionable; pass force=True to override")
        start = self.t if start_t is None else start_t
        iv = Intervention(var, delta_pct, start, None if duration is None else start + duration)
        self.interventions.append(iv)
        self.events.append(
            {"t": start, "event": "intervention", "var": var, "delta_pct": delta_pct}
        )
        return iv

    # ------------------------------------------------------------------ time stepping
    def _fault_offset(self, var: str, t: int) -> float:
        return sum(f.offset(t) for f in self.faults if f.variable == var)

    def _reference(self, var: str) -> FloatArray:
        recent = list(self._hist)[-_REFERENCE_WINDOW:]
        return np.asarray(np.mean([h[_IDX[var]] for h in recent], axis=0), dtype=np.float64)

    def _advance(self) -> tuple[FloatArray, FloatArray]:
        """Advance one step; returns ``(observed, true)`` arrays of shape ``(V, R)``."""
        t = self.t
        r = self.n_rollouts
        v = len(VARIABLE_NAMES)
        # Draw all randomness first and in a fixed order: interventions never change the stream,
        # which is what makes forked scenarios comparable (common random numbers).
        eps = self._rng.standard_normal((v, r))
        meas = self._rng.standard_normal((v, r))
        u = self._rng.random(r)
        prev = self._hist[-1]
        hist = self._hist

        def g(var: str, lag: int) -> FloatArray:
            return cast(FloatArray, hist[-lag][_IDX[var]])

        new = np.empty((v, r))
        for i, spec in enumerate(VARIABLES):
            read = g
            if self.edge_gains:
                def read(var: str, lag: int, _name: str = spec.name) -> FloatArray:
                    value = g(var, lag)
                    gain = self.edge_gains.get((var, _name))
                    if gain is None:
                        return value
                    nominal = _NOMINAL[_IDX[var]]
                    return cast(FloatArray, nominal + gain * (value - nominal))
            target = np.asarray(MECHANISMS[spec.name](read, t + self._phase), dtype=float)
            shift = self._fault_offset(spec.name, t)
            if spec.link == "identity":
                phi = _PERSISTENCE[i]
                new[i] = phi * prev[i] + (1.0 - phi) * (target + shift) + _NOISE_SD[i] * eps[i]
            elif spec.link == "logistic":
                new[i] = 1.0 / (1.0 + np.exp(-(target + shift + spec.noise_sd * eps[i])))
            else:  # bernoulli failure event with hazard = target
                new[i] = (u < target).astype(float)
        for iv in self.interventions:
            if iv.active(t):
                if iv.value is None:
                    iv.value = self._reference(iv.var) * (1.0 + iv.delta_pct / 100.0)
                new[_IDX[iv.var]] = iv.value
        observed = new + _MEAS_SD * meas
        self._hist.append(new)
        self.t += 1
        return observed, new

    def step(self) -> dict[str, float]:
        """Advance one step and return the observed sensor frame (rollout 0)."""
        observed, true = self._advance()
        if self._recording:
            observed = self._corrupt_sensors(observed)
            observed = self._mask_dropouts(observed)
            self._obs_rows.append(observed[:, 0])
            self._true_rows.append(true[:, 0])
        return {n: float(observed[_IDX[n], 0]) for n in self.observed_names}

    def set_edge_gain(self, source: str, target: str, gain: float) -> None:
        """Scale how strongly ``source`` drives ``target`` on this machine (ground-truth edges only)."""
        if not any(e.source == source and e.target == target for e in EDGES) or target == EVENT:
            raise ValueError(f"no mechanism {source!r} -> {target!r}")
        self.edge_gains[(source, target)] = float(gain)

    def inject_sensor_fault(self, var: str, kind: str, start_t: int | None = None, magnitude: float = 0.25) -> SensorFault:
        """Make the *reading* of ``var`` wrong from ``start_t`` (default: now); the machine is unaffected."""
        if var not in SPEC_BY_NAME or var in (TARGET, EVENT):
            raise ValueError(f"cannot fault the sensor {var!r}")
        fault = SensorFault(var, kind, self.t if start_t is None else start_t, magnitude)
        self.sensor_faults.append(fault)
        self.events.append({"t": fault.start_t, "event": "sensor_fault", "var": var, "kind": kind})
        return fault

    def _corrupt_sensors(self, observed: FloatArray) -> FloatArray:
        if not self.sensor_faults:
            return observed
        out = observed.copy()
        t = self.t - 1  # _advance already moved the clock
        for f in self.sensor_faults:
            i = _IDX[f.var]
            out[i, 0] = f.corrupt(float(out[i, 0]), t, float(_NOMINAL[i]), self._sensor_rng)
        return out

    def _mask_dropouts(self, observed: FloatArray) -> FloatArray:
        """Blank physical sensors during dropout bursts (NaN); the failure monitor is never lost."""
        if self.missing_rate <= 0.0:
            return observed
        start = self._drop_rng.random(len(VARIABLE_NAMES)) < self.missing_rate / self.dropout_burst
        self._drop_left = np.where((self._drop_left <= 0) & start, self.dropout_burst, self._drop_left)
        masked = observed.copy()
        for i, name in enumerate(VARIABLE_NAMES):
            if self._drop_left[i] > 0 and name not in (TARGET, EVENT):
                masked[i, 0] = np.nan
        self._drop_left = np.maximum(self._drop_left - 1, 0)
        return masked

    def operating_states(self) -> pd.Series:
        """Machine operating state per recorded step (derived from the true risk and events)."""
        from causaltwin.simulator.state import operating_state

        true = self.true_dataframe()
        return pd.Series(
            [operating_state(r, e) for r, e in zip(true[TARGET], true[EVENT], strict=True)],
            index=true["t"],
            name="operating_state",
        )

    def run(self, n_steps: int) -> pd.DataFrame:
        """Advance ``n_steps`` and return the newly observed rows (``t`` + sensors)."""
        start = len(self._obs_rows)
        for _ in range(n_steps):
            self.step()
        return self._frame(self._obs_rows[start:], start)

    def dataframe(self) -> pd.DataFrame:
        """All observed rows recorded so far (index ``t`` starts at 0 after burn-in)."""
        return self._frame(self._obs_rows, 0)

    def true_dataframe(self) -> pd.DataFrame:
        """The noise-free internal states matching :meth:`dataframe`."""
        return self._frame(self._true_rows, 0)

    def _frame(self, rows: list[FloatArray], t0: int) -> pd.DataFrame:
        data = np.array(rows).reshape(len(rows), len(VARIABLE_NAMES))
        frame = pd.DataFrame(data, columns=list(VARIABLE_NAMES))[self.observed_names]
        frame.insert(0, "t", np.arange(t0, t0 + len(rows)))
        return frame

    def events_frame(self) -> pd.DataFrame:
        """Fault / intervention event log as a DataFrame."""
        return pd.DataFrame(self.events)

    # ------------------------------------------------------------------ counterfactual futures
    def fork(self, seed: int, n_rollouts: int = 1) -> FactorySimulator:
        """Clone the current state into ``n_rollouts`` parallel futures driven by ``seed``.

        Forks with the same ``seed`` share the same noise, so two forks that differ only in the
        interventions applied to them are directly comparable.
        """
        if self.n_rollouts != 1:
            raise ValueError("can only fork a single-rollout simulator")
        child = copy.copy(self)
        child.n_rollouts = n_rollouts
        child._rng = np.random.default_rng(seed)
        child._hist = deque(
            (np.repeat(h[:, :1], n_rollouts, axis=1) for h in self._hist), maxlen=_HIST_LEN
        )
        child.faults = copy.deepcopy(self.faults)
        child.interventions = copy.deepcopy(self.interventions)
        child.events = list(self.events)
        child._obs_rows = []
        child._true_rows = []
        child._recording = False
        return child

    def rollout(self, n_steps: int) -> RolloutResult:
        """Advance ``n_steps`` (typically on a fork) and return the true trajectories."""
        t_start = self.t
        frames = [self._advance()[1] for _ in range(n_steps)]
        return RolloutResult(np.stack(frames, axis=0), t_start)

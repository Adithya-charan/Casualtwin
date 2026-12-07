"""Sensor Truth Check: is an odd reading the machine, or the sensor?

A real physical change propagates to the sensor's causal children and is explained by its causes. A
lying sensor is contradicted by its children (they respond to the *true* value) or, if it has no
children, is not explained by its parents.

For each sensor ``S`` over a recent window:

* **Expectation** ``E_S(s)``: a free-run of ``S``'s own mechanism driven by the *reported* parents
  (its own history replaced by its previous expectation, so a frozen or biased reading cannot
  explain itself). Its healthy error spread ``sigma_S`` is calibrated on the training episodes.
* **Children evidence**: for each child ``C`` of ``S`` the one-step residual of ``C``'s mechanism,
  using the reported ``S``.
* **Imputation**: for each time ``s`` the value ``c`` minimising
  ``sum_C z_C(c)^2 + ((c - E_S(s)) / sigma_S)^2`` (a MAP estimate under the structural model). The
  *excess* is the cost of the reported value minus the cost of ``c``.

Verdicts: ``sensor_fault_suspected`` (persistent excess and a materially different imputed value),
``real_change`` (reading far from its healthy level but consistent with its children/parents),
``ambiguous`` (several sensors disagree at once, so no single culprit), ``ok``. The integrity score
in [0, 1] is ``1 / (1 + (excess / 8))``; it is a heuristic, not a probability.

Everything here is *Inferred (model)*; an imputed value is shown as such and never as Observed.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.scm.model import StructuralCausalModel
from causaltwin.simulator.spec import EVENT, SPEC_BY_NAME, TARGET

Array = NDArray[np.float64]
WINDOW = 20  # time points judged
SPIKE_SHARE = 0.1  # share of points with a huge excess that flags intermittent spikes
GRID = 61
EXCESS_FLAG = 8.0  # mean excess (in z^2 units) that flags a sensor
MIN_SHIFT = 3.0  # imputed value must differ from the reading by this many sigma
REAL_Z = 3.0  # |reading - healthy| in healthy sd to call a change "real"
AMBIGUOUS_COUNT = 3


@dataclass
class SensorVerdict:
    """Integrity verdict for one sensor."""

    var: str
    status: str  # ok | real_change | sensor_fault_suspected | ambiguous
    integrity: float
    reported: float
    imputed: float | None
    excess: float
    shift_sigma: float
    n_children: int
    reason: str
    label: str = field(default="")
    fix_rows: list[int] = field(default_factory=list, repr=False)
    fix_values: list[float] = field(default_factory=list, repr=False)

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        spec = SPEC_BY_NAME[self.var]
        return {
            "var": self.var, "label": spec.label, "unit": spec.unit, "status": self.status,
            "integrity": round(self.integrity, 3), "reported": round(self.reported, 4),
            "imputed": None if self.imputed is None else round(self.imputed, 4),
            "imputed_label": "Inferred (model)" if self.imputed is not None else None,
            "excess": round(self.excess, 2), "shift_sigma": round(self.shift_sigma, 2),
            "n_children": self.n_children, "reason": self.reason,
        }


class SensorTruthCheck:
    """Calibrated checker bound to one structural model."""

    def __init__(self, scm: StructuralCausalModel, episodes: list[Array], healthy_mean: Array, healthy_sd: Array) -> None:
        self.scm = scm
        self.idx = {n: i for i, n in enumerate(scm.names)}
        self.healthy_mean, self.healthy_sd = healthy_mean, np.maximum(healthy_sd, 1e-9)
        self.children: dict[str, list[tuple[str, int]]] = {n: [] for n in scm.names}
        for name, mech in scm.mechanisms.items():
            if name in (TARGET, EVENT) or mech.probability:
                continue
            for src, lag in mech.parents:
                if src != name:
                    self.children[src].append((name, lag))
        self.sigma_step = {n: float(max(m.resid.std(), 1e-9)) for n, m in scm.mechanisms.items()}
        self.sigma_free = self._calibrate(episodes)

    @classmethod
    def from_twin(cls, twin: Any) -> SensorTruthCheck:
        """Build from a trained :class:`~causaltwin.twin.TwinModel`."""
        eps = [np.asarray(e, dtype=float) for e in twin.data.episodes]
        pooled = np.vstack(eps)
        names = list(twin.names)
        healthy = np.array([twin.healthy[n] for n in names])
        return cls(twin.scm, eps, healthy, pooled.std(axis=0))

    # ------------------------------------------------------------------ free-run expectation
    def _expect(self, obs: Array, var: str) -> Array:
        """Free-run expectation of ``var`` driven by reported parents (own past = own expectation)."""
        mech = self.scm.mechanisms[var]
        n = len(obs)
        lag = self.scm.max_lag
        j = self.idx[var]
        e = obs[:, j].copy()
        for s in range(lag, n):
            feats = np.array([[e[s - lg] if src == var else obs[s - lg, self.idx[src]] for src, lg in mech.parents]])
            e[s] = float(mech.predict(feats)[0])
        return e

    def _calibrate(self, episodes: list[Array]) -> dict[str, float]:
        """Healthy spread of (reading - free-run expectation) over 60-step training windows."""
        out: dict[str, list[float]] = {}
        for ep in episodes[:12]:
            ep = self.scm._denoise(ep)
            for a in range(0, max(1, len(ep) - 60), 60):
                seg = ep[a : a + 60]
                if len(seg) < 40:
                    continue
                for v in self._checkable():
                    err = seg[WINDOW:, self.idx[v]] - self._expect(seg, v)[WINDOW:]
                    out.setdefault(v, []).append(float(np.sqrt(np.mean(err**2))))
        return {v: float(max(np.median(x), self.sigma_step[v])) for v, x in out.items()}

    def _checkable(self) -> list[str]:
        return [n for n in self.scm.names if n not in (TARGET, EVENT) and n in self.scm.mechanisms]

    # ------------------------------------------------------------------ the check
    def _child_cost(self, obs: Array, var: str, s: int, values: Array) -> Array:
        """Sum of squared standardised child residuals when ``var`` at step ``s`` takes each of ``values``."""
        cost = np.zeros(len(values))
        n = len(obs)
        for child, lag in self.children[var]:
            t = s + lag
            if t >= n:
                continue
            mech = self.scm.mechanisms[child]
            base = np.array([obs[t - lg, self.idx[src]] for src, lg in mech.parents], dtype=float)
            feats = np.tile(base, (len(values), 1))
            for k, (src, lg) in enumerate(mech.parents):
                if src == var and t - lg == s:
                    feats[:, k] = values
            pred = mech.predict(feats)
            cost += ((obs[t, self.idx[child]] - pred) / self.sigma_step[child]) ** 2
        return cost

    def _evaluate(self, obs: Array, var: str, times: list[int]) -> tuple[Array, Array, Array]:
        """Per-time excess, MAP value and expectation for ``var`` (own term skipped for held drivers)."""
        j = self.idx[var]
        sig = self.sigma_free.get(var, self.sigma_step[var])
        held = var in set(self.scm.config.persistent)
        e = self._expect(obs, var)
        excess = np.zeros(len(times))
        maps = np.zeros(len(times))
        for k, s in enumerate(times):
            rep = obs[s, j]
            span = max(3 * sig, 3 * float(self.healthy_sd[j]))
            grid = np.linspace(min(rep, e[s]) - span, max(rep, e[s]) + span, GRID)
            grid = np.unique(np.append(grid, [rep, e[s]]))
            cost = self._child_cost(obs, var, s, grid)
            if not held:  # drivers can be hit by real faults, so their own residual is not evidence
                cost = cost + ((grid - e[s]) / sig) ** 2
            c_rep = float(cost[np.argmin(np.abs(grid - rep))])
            i = int(np.argmin(cost))
            excess[k] = c_rep - float(cost[i])
            maps[k] = float(grid[i])
        return excess, maps, e

    def _best_culprit(self, current: Array, hot: dict[str, float], scored: dict[str, Any], times: list[int]) -> str:
        """The flagged sensor whose correction leaves the least unexplained excess among the flagged ones."""
        if len(hot) == 1:
            return next(iter(hot))
        best, best_total = "", float("inf")
        for cand in hot:
            trial = current.copy()
            trial[times, self.idx[cand]] = scored[cand][1]
            total = sum(float(self._evaluate(trial, v, times)[0].mean()) for v in hot if v != cand)
            if total < best_total:
                best, best_total = cand, total
        return best

    def _is_flagged(self, excess: Array, shift: float) -> bool:
        if shift < MIN_SHIFT:
            return False
        return float(excess.mean()) >= EXCESS_FLAG or float(np.mean(excess >= 4 * EXCESS_FLAG)) >= SPIKE_SHARE

    def check(self, rows: Array) -> list[SensorVerdict]:
        """Verdicts for every sensor from raw recent ``rows`` (model variable order, >= 40 rows)."""
        lag = self.scm.max_lag
        if len(rows) < max(40, WINDOW + 2 * lag + 5):
            raise ValueError("need at least 40 recent rows")
        work = self.scm._denoise(np.asarray(rows, dtype=np.float64))
        n = len(work)
        max_child_lag = max((lg for kids in self.children.values() for _, lg in kids), default=0)
        times = list(range(max(lag + 1, n - 1 - WINDOW - max_child_lag), n - 1))
        sensors = self._checkable()
        res: dict[str, dict[str, Any]] = {}
        culprits: list[str] = []
        current = work.copy()
        for _round in range(3):  # one culprit at a time: fixing it may explain the others
            scored = {}
            for var in sensors:
                if var in culprits:
                    continue
                ex, mp, e = self._evaluate(current, var, times)
                sig = self.sigma_free.get(var, self.sigma_step[var])
                shift = float(np.mean(np.abs(mp - current[times, self.idx[var]]))) / sig
                scored[var] = (ex, mp, e, shift)
                if _round == 0:
                    res[var] = {"excess": float(ex.mean()), "shift": shift, "map": mp, "e": e, "flag0": self._is_flagged(ex, shift)}
            hot = {v: float(np.mean(sc[0])) for v, sc in scored.items() if self._is_flagged(sc[0], sc[3])}
            if not hot:
                break
            top = self._best_culprit(current, hot, scored, times)
            culprits.append(top)
            current[times, self.idx[top]] = scored[top][1]  # replace its readings by the imputed series
            if _round == 0:
                res[top]["primary"] = True
        flagged0 = [v for v in sensors if res[v]["flag0"]]
        out: list[SensorVerdict] = []
        for var in sensors:
            r = res[var]
            rep_now = float(work[n - 1, self.idx[var]])
            z_h = abs(rep_now - self.healthy_mean[self.idx[var]]) / self.healthy_sd[self.idx[var]]
            n_kids = len(self.children[var])
            imp = float(r["map"][-1] + (r["e"][n - 1] - r["e"][times[-1]]))
            integrity = 1.0 / (1.0 + max(r["excess"], 0.0) / 8.0)
            if var in culprits and len(culprits) >= AMBIGUOUS_COUNT:
                status, reason = "ambiguous", f"{len(culprits)} sensors disagree with the model even one at a time; check them on site."
            elif var in culprits:
                status = "sensor_fault_suspected"
                reason = (f"Reading is contradicted by {n_kids} downstream sensors; the model's value is {imp:.3g}."
                          if n_kids else "No downstream sensors confirm it and its causes do not explain the reading.")
            elif var in flagged0:
                status, reason = "ok", "Looked inconsistent only because another sensor is suspect; consistent once that one is corrected."
                integrity = max(integrity, 0.8)
            elif z_h >= REAL_Z:
                status, reason = "real_change", "Reading is far from its healthy level and consistent with the rest of the machine."
            else:
                status, reason = "ok", "Consistent with the model."
            sv = SensorVerdict(var, status, integrity, rep_now, imp if status == "sensor_fault_suspected" else None,
                               r["excess"], r["shift"], n_kids, reason)
            if status == "sensor_fault_suspected":
                sv.fix_rows = [int(t) for t in times]
                sv.fix_values = [float(x) for x in r["map"]]
            out.append(sv)
        return out


def apply_imputation(rows: Array, names: tuple[str, ...], verdicts: list[SensorVerdict]) -> Array:
    """Copy of ``rows`` with suspected sensors' last readings replaced by their inferred values.

    The judged window gets the model's per-step inferred values and the latest row the inferred
    current value; older rows stay as reported. The result is Inferred (model) data.
    """
    fixed = np.array(rows, dtype=float, copy=True)
    for v in verdicts:
        if v.status == "sensor_fault_suspected" and v.imputed is not None:
            j = names.index(v.var)
            for r, x in zip(v.fix_rows, v.fix_values, strict=True):
                fixed[r, j] = x
            fixed[-1, j] = v.imputed
    return fixed

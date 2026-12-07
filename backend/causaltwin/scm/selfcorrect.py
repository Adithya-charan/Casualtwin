"""Self-correcting twin: compare predictions with verified outcomes, detect drift, refit with care.

The loop is deliberately conservative:

1. every verified intervention records (predicted risk, interval, actual risk);
2. drift is only *suspected* after ``MIN_OUTCOMES`` records whose errors are large **and** mostly
   one-sided - one noisy outcome never changes anything;
3. a refit is only attempted when drift is suspected, and the new model is **accepted only if it
   beats the old one on held-out recent rows**; otherwise the old version stays active;
4. every version, its reason and its validation are kept in a history.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.discovery.data import DiscoveryData
from causaltwin.scm.model import StructuralCausalModel
from causaltwin.twin import TwinModel

Array = NDArray[np.float64]
MIN_OUTCOMES = 5  # records needed before any drift claim
MAE_TOLERANCE = 0.15  # mean absolute risk error that counts as drift
OUTSIDE_SHARE = 0.4  # share of outcomes outside their predicted interval
ONE_SIDED_SHARE = 0.75  # share of errors with the same sign
ACCEPT_RATIO = 0.9  # new model must have < 90 % of the old model's held-out error
MIN_REFIT_ROWS = 300


@dataclass
class OutcomeRecord:
    """One prediction compared with what the simulator actually did."""

    rec_id: str
    plan: str
    predicted: float
    low: float
    high: float
    actual: float
    t: int
    wall_time: float = field(default_factory=time.time)

    @property
    def error(self) -> float:
        """Signed error (predicted - actual)."""
        return self.predicted - self.actual

    @property
    def outside(self) -> bool:
        """Whether the actual outcome fell outside the predicted 90 % interval."""
        return not (self.low - 0.02 <= self.actual <= self.high + 0.02)

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "rec_id": self.rec_id, "plan": self.plan, "predicted": round(self.predicted, 4),
            "low": round(self.low, 4), "high": round(self.high, 4), "actual": round(self.actual, 4),
            "error": round(self.error, 4), "outside_interval": self.outside, "t": self.t,
        }


def drift_report(records: list[OutcomeRecord]) -> dict[str, Any]:
    """Judge whether the model has drifted, from recorded outcomes only."""
    n = len(records)
    if n == 0:
        return {"status": "insufficient_evidence", "n": 0, "message": "No verified outcomes recorded yet."}
    errors = np.array([r.error for r in records])
    mae = float(np.abs(errors).mean())
    outside = float(np.mean([r.outside for r in records]))
    sign = float(max(np.mean(errors > 0), np.mean(errors < 0)))
    base = {
        "n": n, "mae": mae, "mean_error": float(errors.mean()), "outside_interval_share": outside,
        "one_sided_share": sign,
    }
    if n < MIN_OUTCOMES:
        return {**base, "status": "insufficient_evidence",
                "message": f"{n} of {MIN_OUTCOMES} verified outcomes needed before drift can be judged."}
    if mae > MAE_TOLERANCE and outside >= OUTSIDE_SHARE and sign >= ONE_SIDED_SHARE:
        direction = "over-predicts" if errors.mean() > 0 else "under-predicts"
        return {**base, "status": "drift_suspected",
                "message": f"The model {direction} intervention outcomes (MAE {mae:.2f}, {outside:.0%} outside the interval)."}
    return {**base, "status": "no_drift",
            "message": f"Predictions agree with outcomes within tolerance (MAE {mae:.2f})."}


def holdout_error(scm: StructuralCausalModel, rows: Array) -> float:
    """Mean standardised one-step prediction error of ``scm`` on consecutive raw ``rows``."""
    data = scm._denoise(np.asarray(rows, dtype=np.float64))
    idx = {n: i for i, n in enumerate(scm.names)}
    lag = scm.max_lag
    errs: list[float] = []
    for name, mech in scm.mechanisms.items():
        if len(data) <= lag + 1:
            continue
        feats = np.stack(
            [data[lag - lg : len(data) - lg, idx[src]] for src, lg in mech.parents], axis=1
        )
        pred = mech.predict(feats)
        actual = data[lag:, idx[name]]
        scale = float(mech.resid.std()) or 1.0
        if mech.probability:  # compare in probability space against a fixed scale
            scale = 0.1
        errs.append(float(np.mean(np.abs(pred - actual)) / scale))
    return float(np.mean(errs)) if errs else float("inf")


@dataclass
class ModelVersion:
    """One entry of the model history."""

    version: int
    reason: str
    created_t: int
    holdout_error: float | None = None
    active: bool = True
    wall_time: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "version": self.version, "reason": self.reason, "created_t": self.created_t,
            "holdout_error": self.holdout_error, "active": self.active,
        }


class ModelRegistry:
    """Outcome log, drift status and version history for the live twin."""

    def __init__(self) -> None:
        self.records: list[OutcomeRecord] = []
        self.versions: list[ModelVersion] = [ModelVersion(1, "initial fit on the historical dataset", 0)]

    @property
    def active(self) -> ModelVersion:
        """The version currently in use."""
        return next(v for v in reversed(self.versions) if v.active)

    def record(self, rec: OutcomeRecord) -> None:
        """Log a verified outcome."""
        self.records.append(rec)

    def drift(self) -> dict[str, Any]:
        """Drift status over the outcomes since the active version was created."""
        since = [r for r in self.records if r.t >= self.active.created_t]
        return drift_report(since)

    def refit(self, twin: TwinModel, recent: Array, t: int, force: bool = False) -> tuple[TwinModel, dict[str, Any]]:
        """Try to refit; returns the twin to use (old or new) and a report. Never silently swaps."""
        status = self.drift()
        if status["status"] != "drift_suspected" and not force:
            return twin, {"refit": False, "reason": status["message"], "drift": status}
        if len(recent) < MIN_REFIT_ROWS:
            return twin, {"refit": False, "reason": f"only {len(recent)} recent rows; {MIN_REFIT_ROWS} needed", "drift": status}
        split = int(0.7 * len(recent))
        train_rows, test_rows = recent[:split], recent[split:]
        episodes = (*twin.data.episodes, train_rows)
        data = DiscoveryData(tuple(episodes), twin.data.names)
        candidate = TwinModel.from_graph(data, twin.graph, twin.constraints, twin.scm_config, n_scm_boot=len(twin.models), seed=len(self.versions))
        old_err = holdout_error(twin.scm, test_rows)
        new_err = holdout_error(candidate.scm, test_rows)
        accepted = new_err < ACCEPT_RATIO * old_err
        report = {"refit": accepted, "old_holdout_error": old_err, "new_holdout_error": new_err, "drift": status,
                  "reason": "accepted: lower held-out error" if accepted else "rejected: the new model is not clearly better on held-out rows"}
        if not accepted:
            return twin, report
        self.versions.append(ModelVersion(len(self.versions) + 1, "refit after suspected drift", t, new_err))
        for v in self.versions[:-1]:
            v.active = False
        return candidate, report

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "active_version": self.active.version,
            "versions": [v.to_dict() for v in self.versions],
            "outcomes": [r.to_dict() for r in self.records[-50:]],
            "drift": self.drift(),
        }

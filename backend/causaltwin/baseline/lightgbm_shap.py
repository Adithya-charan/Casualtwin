"""The "correlation trap" baseline: LightGBM failure classifier + SHAP feature importance.

This is what a conventional predictive-maintenance stack does: learn ``P(failure soon | sensors)``
and, to act on it, intervene on the feature SHAP says matters most. It predicts well, but a
feature being *predictive* does not mean changing it *prevents* the failure; the comparison with
the causal recommendation is the whole point of the project (CLAUDE.md section 3).
"""

from __future__ import annotations

import warnings
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, cast

import lightgbm as lgb
import numpy as np
import pandas as pd
import shap
from numpy.typing import NDArray
from sklearn.metrics import brier_score_loss, roc_auc_score

from causaltwin.simulator.spec import ACTIONABLE, EVENT, HORIZON_STEPS, SPEC_BY_NAME, TARGET

#: Columns that are the outcome itself (or the twin's own risk estimate), never model inputs.
NON_FEATURES = frozenset({"episode", "t", TARGET, EVENT})
#: Steps at the start of each episode treated as the commissioning ("healthy") reference period.
REFERENCE_STEPS = 100


def sensor_features(columns: Sequence[str]) -> list[str]:
    """Sensor columns usable as model inputs."""
    return [c for c in columns if c not in NON_FEATURES]


def build_supervised(
    data: pd.DataFrame, horizon: int = HORIZON_STEPS
) -> tuple[pd.DataFrame, pd.Series, pd.Series]:
    """Build ``(X, y, episode)`` where ``y_t = 1`` iff a failure event occurs in ``(t, t+horizon]``.

    Rows in the last ``horizon`` steps of an episode are dropped (their label is unknown).
    """
    frame = data if "episode" in data.columns else data.assign(episode=0)
    features = sensor_features(list(frame.columns))
    xs: list[pd.DataFrame] = []
    ys: list[NDArray[np.bool_]] = []
    groups: list[NDArray[np.int64]] = []
    for ep, grp in frame.groupby("episode", sort=True):
        events = grp[EVENT].to_numpy()
        n = len(events)
        if n <= horizon:
            continue
        csum = np.concatenate([[0.0], np.cumsum(events)])
        idx = np.arange(n - horizon)
        label = (csum[idx + horizon + 1] - csum[idx + 1]) > 0
        xs.append(grp[features].iloc[: n - horizon])
        ys.append(label)
        groups.append(np.full(n - horizon, int(cast("int", ep)), dtype=np.int64))
    x = pd.concat(xs, ignore_index=True)
    y = pd.Series(np.concatenate(ys).astype(int), name="failure_within_horizon")
    return x, y, pd.Series(np.concatenate(groups), name="episode")


def shap_values_matrix(model: lgb.LGBMClassifier, x: pd.DataFrame) -> NDArray[np.float64]:
    """SHAP values for the positive class as a ``(rows, features)`` array (shape-robust)."""
    with warnings.catch_warnings():
        # shap warns that LightGBM binary output "changed to a list"; we handle both layouts.
        warnings.filterwarnings("ignore", message="LightGBM binary classifier")
        raw: Any = shap.TreeExplainer(model).shap_values(x)
    if isinstance(raw, list):
        raw = raw[-1]
    arr = np.asarray(raw, dtype=float)
    if arr.ndim == 3:  # (rows, features, classes)
        arr = arr[:, :, -1]
    return arr


@dataclass
class BaselineModel:
    """A trained LightGBM failure classifier plus what is needed to act on its explanations."""

    model: lgb.LGBMClassifier
    features: list[str]
    healthy_reference: dict[str, float]
    metrics: dict[str, float]
    horizon: int = HORIZON_STEPS

    def predict_proba(self, frame: pd.DataFrame) -> NDArray[np.float64]:
        """Predicted P(failure within the horizon) for each row of ``frame``."""
        proba = np.asarray(self.model.predict_proba(frame[self.features]), dtype=float)
        return np.asarray(proba[:, 1], dtype=float)

    def global_importance(self, background: pd.DataFrame) -> pd.Series:
        """Mean ``|SHAP|`` per feature over ``background`` rows, sorted descending.

        The result depends only on the fitted model and the background frame, so it is remembered for the
        *same* frame object (identity, not equality): a different or replaced frame is always recomputed.
        """
        cached: tuple[pd.DataFrame, pd.Series] | None = getattr(self, "_importance_cache", None)
        if cached is not None and cached[0] is background:
            return cached[1].copy()
        sv = shap_values_matrix(self.model, background[self.features])
        imp = pd.Series(np.abs(sv).mean(axis=0), index=self.features, name="mean_abs_shap")
        imp = imp.sort_values(ascending=False)
        self._importance_cache = (background, imp.copy())
        return imp

    def local_shap(self, row: pd.Series) -> pd.Series:
        """SHAP contributions (log-odds) of each feature for one observation."""
        x = row[self.features].to_frame().T.astype(float)
        sv = shap_values_matrix(self.model, x)[0]
        return pd.Series(sv, index=self.features, name="shap")


def train_baseline(
    data: pd.DataFrame,
    seed: int = 0,
    horizon: int = HORIZON_STEPS,
    test_fraction: float = 0.25,
) -> BaselineModel:
    """Train the LightGBM baseline on ``data`` (episode-wise train/test split, fixed seeds)."""
    x, y, episode = build_supervised(data, horizon)
    rng = np.random.default_rng(seed)
    # Stratify the episode split by "contains a failure" so the test set has both classes.
    has_failure = y.groupby(episode).max()
    test_eps: set[int] = set()
    for flag in (0, 1):
        eps = has_failure.index[has_failure == flag].to_numpy()
        if len(eps):
            n_test = max(1, round(len(eps) * test_fraction)) if len(eps) > 1 else 0
            test_eps.update(int(e) for e in rng.choice(eps, size=n_test, replace=False))
    is_test = episode.isin(test_eps).to_numpy()
    model = lgb.LGBMClassifier(
        n_estimators=300,
        learning_rate=0.05,
        num_leaves=15,
        min_child_samples=40,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.8,
        random_state=seed,
        deterministic=True,
        force_row_wise=True,
        n_jobs=1,
        verbose=-1,
    )
    model.fit(x[~is_test], y[~is_test])
    proba = np.asarray(model.predict_proba(x[is_test]), dtype=float)[:, 1]
    two_classes = y[is_test].nunique() == 2
    metrics = {
        "auc": float(roc_auc_score(y[is_test], proba)) if two_classes else float("nan"),
        "brier": float(brier_score_loss(y[is_test], proba)),
        "positive_rate": float(y.mean()),
        "n_train_rows": float((~is_test).sum()),
        "n_test_rows": float(is_test.sum()),
    }
    features = list(x.columns)
    frame = data if "episode" in data.columns else data.assign(episode=0)
    medians = frame.groupby("episode").head(REFERENCE_STEPS)[features].median()
    reference = {str(name): float(value) for name, value in medians.items()}
    return BaselineModel(model, features, reference, metrics, horizon)


@dataclass(frozen=True)
class BaselineRecommendation:
    """What a SHAP-driven predictive-maintenance tool tells the operator to do."""

    variable: str
    delta_pct: float
    top_feature: str
    importance: list[tuple[str, float]]
    local_shap: dict[str, float]
    rationale: str


def recommend(
    baseline: BaselineModel,
    current: pd.Series,
    background: pd.DataFrame,
    max_delta_pct: float = 20.0,
    actionable: Sequence[str] = ACTIONABLE,
) -> BaselineRecommendation:
    """Recommend moving the top-ranked *actionable* feature back toward its healthy level.

    ``background`` supplies the rows over which global SHAP importance is averaged. The change is
    capped at ``max_delta_pct`` so the baseline gets the same budget as the causal recommender.
    """
    importance = baseline.global_importance(background)
    ranked = [(str(name), float(value)) for name, value in importance.items()]
    top_feature = ranked[0][0]
    choice = next((name for name, _ in ranked if name in actionable), None)
    if choice is None:
        raise ValueError("no actionable feature among the model inputs")
    now = float(current[choice])
    healthy = baseline.healthy_reference[choice]
    raw_delta = (healthy - now) / abs(now) * 100.0 if now else 0.0
    delta = float(np.clip(raw_delta, -max_delta_pct, max_delta_pct))
    label = SPEC_BY_NAME[choice].label
    unit = SPEC_BY_NAME[choice].unit
    verb = "Reduce" if delta < 0 else "Increase"
    rationale = (
        f"{label} is the most important actionable feature by mean |SHAP| "
        f"({importance[choice]:.3f}); it is {now:.1f}{unit and ' ' + unit} vs a healthy "
        f"{healthy:.1f}. {verb} it by {abs(delta):.0f}%."
    )
    local = baseline.local_shap(current)
    return BaselineRecommendation(
        variable=choice,
        delta_pct=delta,
        top_feature=top_feature,
        importance=ranked,
        local_shap={str(n): float(v) for n, v in local.items()},
        rationale=rationale,
    )

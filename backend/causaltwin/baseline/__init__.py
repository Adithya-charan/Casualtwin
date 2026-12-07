"""Correlation baseline (LightGBM + SHAP) that the causal engine is compared against."""

from causaltwin.baseline.lightgbm_shap import (
    BaselineModel,
    BaselineRecommendation,
    build_supervised,
    recommend,
    sensor_features,
    train_baseline,
)

__all__ = [
    "BaselineModel",
    "BaselineRecommendation",
    "build_supervised",
    "recommend",
    "sensor_features",
    "train_baseline",
]

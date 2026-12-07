"""Runtime configuration loaded from ``config.yaml`` (defaults apply if the file is missing)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

from causaltwin.evaluation.impact import CostModel

ROOT = Path(__file__).resolve().parents[3]


@dataclass
class Config:
    """All tunables of the service, with the same defaults as ``config.yaml``."""

    seed: int = 21
    steps_per_second: float = 6.0
    alert_probability: float = 0.5
    history_seed: int = 6
    train_episodes: int = 30
    train_steps: int = 1000
    graph_bootstraps: int = 10
    scm_bootstraps: int = 6
    threshold: float = 0.3
    top_k: int = 3
    llm_model_path: str = "models/causalexplain-0.6b-q4_k_m.gguf"
    llm_temperature: float = 0.2
    llm_hf_model_path: str = "models/qwen3-0.6b"
    llm_adapter_path: str = ""
    cost_model: CostModel = field(default_factory=CostModel)
    cors_origins: list[str] = field(
        default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173"]
    )
    metrics_dir: str = "docs/results"
    data_dir: str = "data"
    #: Where trained models are cached; "" means ``<data_dir>/cache``. Serverless hosts ship it read-only.
    cache_dir: str = ""
    #: Stop stepping the live machine while no client is watching (saves CPU on metered hosts).
    pause_without_viewers: bool = False
    #: Refuse the actions that change the engine for every visitor (public, unauthenticated hosting).
    lock_admin: bool = False
    #: Create a known machine when a request asks for it (hosts that run several instances).
    autostart_machines: bool = False
    #: Hold the simulated machine while an incident is analysed (hosts where analysis takes tens of seconds,
    #: during which the machine would otherwise degrade far past the state the recommendation is for).
    hold_during_analysis: bool = False

    def path(self, relative: str) -> Path:
        """Resolve a config path against the repository root."""
        p = Path(relative)
        return p if p.is_absolute() else ROOT / p


def load_config(path: str | Path | None = None) -> Config:
    """Read ``config.yaml`` (or ``$CAUSALTWIN_CONFIG``); unknown or missing keys keep defaults."""
    file = Path(path or os.environ.get("CAUSALTWIN_CONFIG") or ROOT / "config.yaml")
    cfg = Config()
    if not file.exists():
        return cfg
    raw: dict[str, Any] = yaml.safe_load(file.read_text(encoding="utf-8")) or {}
    sim, twin, llm = raw.get("simulator", {}), raw.get("twin", {}), raw.get("llm", {})
    api, impact = raw.get("api", {}), raw.get("impact", {})
    cfg.seed = int(sim.get("seed", cfg.seed))
    cfg.steps_per_second = float(sim.get("steps_per_second", cfg.steps_per_second))
    cfg.alert_probability = float(sim.get("alert_probability", cfg.alert_probability))
    cfg.history_seed = int(twin.get("history_seed", cfg.history_seed))
    cfg.train_episodes = int(twin.get("train_episodes", cfg.train_episodes))
    cfg.train_steps = int(twin.get("train_steps", cfg.train_steps))
    cfg.graph_bootstraps = int(twin.get("graph_bootstraps", cfg.graph_bootstraps))
    cfg.scm_bootstraps = int(twin.get("scm_bootstraps", cfg.scm_bootstraps))
    cfg.threshold = float(twin.get("threshold", cfg.threshold))
    cfg.top_k = int(twin.get("top_k", cfg.top_k))
    cfg.llm_model_path = str(llm.get("model_path", cfg.llm_model_path))
    cfg.llm_temperature = float(llm.get("temperature", cfg.llm_temperature))
    cfg.llm_hf_model_path = str(llm.get("hf_model_path", cfg.llm_hf_model_path) or "")
    cfg.llm_adapter_path = str(llm.get("adapter_path", cfg.llm_adapter_path) or "")
    cfg.cors_origins = list(api.get("cors_origins", cfg.cors_origins))
    cfg.metrics_dir = str(api.get("metrics_dir", cfg.metrics_dir))
    cfg.data_dir = str(api.get("data_dir", cfg.data_dir))
    cfg.cost_model = CostModel(
        float(impact.get("downtime_hours", cfg.cost_model.downtime_hours)),
        float(impact.get("downtime_cost_per_hour_inr", cfg.cost_model.downtime_cost_per_hour_inr)),
        float(impact.get("repair_cost_inr", cfg.cost_model.repair_cost_inr)),
        float(
            impact.get("inr_per_intervention_cost_unit", cfg.cost_model.inr_per_intervention_cost_unit)
        ),
    )
    return cfg

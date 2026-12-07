"""Settings shared by the Vercel build step and the Vercel function.

Import this before anything that imports ``causaltwin``: it puts ``backend/`` on the path and loads the
OpenMP runtime that LightGBM needs when the host does not provide it.
"""

from __future__ import annotations

import contextlib
import ctypes
import dataclasses
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
#: Written during the build, read-only at runtime: trained models, incident library, libgomp.
BUNDLE = ROOT / "vercel_bundle"
LIBGOMP = BUNDLE / "lib" / "libgomp.so.1"

sys.path.insert(0, str(ROOT / "backend"))

if LIBGOMP.exists():
    with contextlib.suppress(OSError):
        ctypes.CDLL(str(LIBGOMP), mode=ctypes.RTLD_GLOBAL)


def production_config(data_dir: str) -> Any:
    """``config.yaml`` adjusted for a serverless host (no local language model, same-origin API)."""
    from causaltwin.api.config import load_config

    return dataclasses.replace(
        load_config(),
        data_dir=data_dir,
        cache_dir=str(BUNDLE / "cache"),
        cors_origins=[],  # the frontend is served from the same origin
        llm_model_path="models/not-deployed.gguf",  # absent on purpose: validated template explainer
        llm_hf_model_path="",
        llm_adapter_path="",
        pause_without_viewers=True,
        lock_admin=True,
        autostart_machines=True,
        hold_during_analysis=True,
    )

"""Causal Failure Time Machine: replay a recorded incident, find early warnings, ask "what if".

Early warning here means: the first moment a sensor left its own healthy range (a robust
z-score against a healthy reference window) *before* the failure monitor raised the alarm. It is a
property of one recorded incident; claims about how well early warning works in general belong to
``causaltwin.evaluation.early_warning``, which measures them over repeated simulations.

The counterfactual is model-based: the structural model is asked what would have happened from
time ``t`` onward with a given fix. It is labelled *predicted*; it is not a verified outcome.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from causaltwin.simulator.spec import EVENT, SPEC_BY_NAME, TARGET

Z_THRESHOLD = 6.0
SUSTAIN = 5
SKIP = frozenset({"t", "episode", EVENT, TARGET})


def early_warnings(
    frame: pd.DataFrame, healthy_until: int, alarm_t: int | None, z: float = Z_THRESHOLD, sustain: int = SUSTAIN
) -> list[dict[str, Any]]:
    """Sensors that deviated from their healthy range before ``alarm_t`` (earliest first).

    ``healthy_until`` is the number of leading rows known to be fault-free (the reference window).
    A deviation must persist for ``sustain`` consecutive steps to count.
    """
    ref = frame.iloc[: max(20, healthy_until)]
    out: list[dict[str, Any]] = []
    for col in frame.columns:
        if col in SKIP:
            continue
        mu = float(ref[col].median())
        mad = float((ref[col] - mu).abs().median()) * 1.4826
        sd = max(mad, float(ref[col].std()), 1e-9)
        zs = (frame[col] - mu) / sd
        hit = (zs.abs() >= z).astype(int).rolling(sustain).sum() >= sustain
        idx = np.nonzero(hit.to_numpy())[0]
        if len(idx) == 0:
            continue
        first = int(idx[0] - sustain + 1)
        t_first = int(frame["t"].iloc[first]) if "t" in frame else first
        if alarm_t is not None and t_first >= alarm_t:
            continue
        spec = SPEC_BY_NAME.get(col)
        out.append(
            {
                "var": col,
                "label": spec.label if spec else col,
                "first_deviation_t": t_first,
                "lead_steps": None if alarm_t is None else int(alarm_t - t_first),
                "direction": "up" if float(zs.iloc[first + sustain - 1]) > 0 else "down",
                "z": round(float(zs.iloc[first + sustain - 1]), 2),
            }
        )
    return sorted(out, key=lambda r: r["first_deviation_t"])


def graph_change_points(graph_log: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Time stamps at which the rolling causal graph changed (from the service's graph log)."""
    out = []
    for snap in graph_log:
        diff = snap.get("diff") or {}
        added = len(diff.get("added", []))
        removed = len(diff.get("removed", []))
        changed = len(diff.get("strengthened", [])) + len(diff.get("weakened", []))
        if added or removed or changed:
            out.append({"t": snap["t"], "added": added, "removed": removed, "changed": changed})
    return out

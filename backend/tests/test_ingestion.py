"""Tests for loaders, event alignment and the DuckDB store."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from causaltwin.ingestion import TimeSeriesStore
from causaltwin.ingestion.loaders import (
    align,
    numeric_columns,
    read_table,
    sliding_windows,
    to_regular_grid,
)


def _series() -> pd.DataFrame:
    t = pd.date_range("2024-01-01", periods=30, freq="1min")
    return pd.DataFrame({"timestamp": t, "a": np.arange(30.0), "b": np.arange(30.0) * 2})


def test_read_csv_bytes() -> None:
    frame = read_table(b"x,y\n1,2\n3,4\n", "data.csv")
    assert list(frame.columns) == ["x", "y"]
    assert len(frame) == 2


def test_regular_grid_does_not_invent_long_gaps() -> None:
    s = _series().drop(index=[5, 6, 20, 21, 22, 23, 24, 25, 26, 27]).reset_index(drop=True)
    out = to_regular_grid(s, "1min", max_gap_steps=3)
    assert not out.isna().any().any()
    assert 20 <= len(out) < 30


def test_events_become_count_columns() -> None:
    s = _series()
    ev = pd.DataFrame(
        {"timestamp": [s.timestamp[3], s.timestamp[3], s.timestamp[10]], "event": ["alarm"] * 3}
    )
    out = align(s, ev)
    assert out["evt_alarm"].iloc[3] == 2
    assert out["evt_alarm"].sum() == 3


def test_sliding_windows_and_numeric_columns() -> None:
    s = _series()
    wins = sliding_windows(s, 10, 5)
    assert wins and all(len(w) == 10 for w in wins)
    assert numeric_columns(s) == ["a", "b"]


def test_store_roundtrip(tmp_path: Path) -> None:
    store = TimeSeriesStore()
    frame = _series().drop(columns="timestamp")
    assert store.write("m", frame) == 30
    assert "m" in store.tables()
    assert len(store.read("m", last=5)) == 5
    w = store.window("m", 10, 7)
    assert len(w) == 7
    assert w["a"].iloc[0] == 10
    path = tmp_path / "m.parquet"
    store.to_parquet("m", path)
    assert store.from_parquet("m2", path) == 30
    store.close()
    uploaded = read_table(path.read_bytes(), "m.parquet")  # the /ingest path: raw bytes
    assert list(uploaded.columns) == ["a", "b"]
    assert uploaded["b"].iloc[-1] == 58

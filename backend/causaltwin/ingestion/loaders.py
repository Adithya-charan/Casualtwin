"""Load heterogeneous time-series and event logs and align them on one fixed sampling grid."""

from __future__ import annotations

import io
import tempfile
from collections.abc import Sequence
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

TIME_CANDIDATES = ("timestamp", "time", "datetime", "date", "t")


def read_parquet(source: str | Path | bytes) -> pd.DataFrame:
    """Read Parquet with DuckDB's built-in reader (no PyArrow needed)."""
    if isinstance(source, bytes):
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "upload.parquet"
            file.write_bytes(source)
            return read_parquet(file)
    con = duckdb.connect()
    try:
        return con.execute("SELECT * FROM read_parquet(?)", [str(source)]).df()
    finally:
        con.close()


def read_table(source: str | Path | bytes, filename: str = "") -> pd.DataFrame:
    """Read CSV or Parquet from a path or raw bytes (format taken from the file name)."""
    name = (str(source) if not isinstance(source, bytes) else filename).lower()
    buffer: str | Path | io.BytesIO = io.BytesIO(source) if isinstance(source, bytes) else source
    if name.endswith((".parquet", ".pq")):
        return read_parquet(source)
    if name.endswith((".csv", ".txt", "")):
        return pd.read_csv(buffer)
    raise ValueError(f"unsupported file type: {name!r} (use .csv or .parquet)")


def _time_column(frame: pd.DataFrame) -> str | None:
    lowered = {c.lower(): c for c in frame.columns}
    return next((lowered[c] for c in TIME_CANDIDATES if c in lowered), None)


def to_regular_grid(
    frame: pd.DataFrame,
    rate: str = "1min",
    max_gap_steps: int = 5,
) -> pd.DataFrame:
    """Resample to a fixed ``rate`` and forward-fill gaps of at most ``max_gap_steps``.

    A time column (``timestamp``/``time``/``datetime``/``date``/``t``) is used if present;
    otherwise rows are assumed to already be evenly spaced and get a synthetic index. Longer gaps
    stay NaN and rows with remaining NaNs are dropped, so no value is ever invented across a
    long outage.
    """
    col = _time_column(frame)
    numeric = frame.drop(columns=[col]) if col else frame
    numeric = numeric.select_dtypes(include=[np.number])
    if col is None:
        out = numeric.reset_index(drop=True)
    else:
        stamps = frame[col]
        if pd.api.types.is_numeric_dtype(stamps):
            stamps = pd.to_datetime(stamps, unit="s", origin="unix")
        else:
            stamps = pd.to_datetime(stamps)
        indexed = numeric.set_index(stamps).sort_index()
        indexed = indexed[~indexed.index.duplicated(keep="last")]
        out = indexed.resample(rate).mean().ffill(limit=max_gap_steps).reset_index(drop=True)
    return out.dropna().reset_index(drop=True)


def encode_events(
    events: pd.DataFrame,
    n_steps: int,
    start: pd.Timestamp | None = None,
    rate: str = "1min",
) -> pd.DataFrame:
    """Turn a log of timestamped discrete events into per-type count series on the grid.

    ``events`` needs a time column and an ``event`` (or ``type``/``name``) column; the result has
    one ``evt_<name>`` column per event type with the number of events per sampling step.
    """
    col = _time_column(events)
    kind = next((c for c in ("event", "type", "name", "kind") if c in events.columns), None)
    if col is None or kind is None or start is None:
        return pd.DataFrame(index=range(n_steps))
    step = pd.Timedelta(rate)
    stamps = pd.to_datetime(events[col])
    position = ((stamps - start) / step).astype(int)
    kinds = sorted(events[kind].unique())
    counts = np.zeros((n_steps, len(kinds)), dtype=int)
    for p, k in zip(position, events[kind], strict=True):
        if 0 <= p < n_steps:
            counts[int(p), kinds.index(k)] += 1
    out = pd.DataFrame(counts, columns=[f"evt_{k}" for k in kinds])
    return out


def align(
    series: pd.DataFrame,
    events: pd.DataFrame | None = None,
    rate: str = "1min",
    max_gap_steps: int = 5,
) -> pd.DataFrame:
    """Series plus event counts on one grid, ready for discovery."""
    grid = to_regular_grid(series, rate, max_gap_steps)
    if events is None or events.empty:
        return grid
    col = _time_column(series)
    start = pd.to_datetime(series[col]).min() if col is not None else None
    ev = encode_events(events, len(grid), start, rate)
    return pd.concat([grid, ev], axis=1)


def sliding_windows(frame: pd.DataFrame, size: int, stride: int) -> list[pd.DataFrame]:
    """Consecutive windows of ``size`` rows every ``stride`` rows (for dynamic discovery)."""
    return [frame.iloc[s : s + size] for s in range(0, max(len(frame) - size + 1, 0), stride)]


def numeric_columns(frame: pd.DataFrame, exclude: Sequence[str] = ()) -> list[str]:
    """Names of numeric, non-constant columns usable as causal variables."""
    return [
        str(c)
        for c in frame.select_dtypes(include=[np.number]).columns
        if c not in exclude and frame[c].std() > 0
    ]

"""Local time-series store: DuckDB for queries, Parquet for export. No server, no credentials."""

from __future__ import annotations

import re
from pathlib import Path

import duckdb
import pandas as pd

from causaltwin.ingestion.loaders import read_parquet

_VALID = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _table(name: str) -> str:
    if not _VALID.match(name):
        raise ValueError(f"invalid table name {name!r}")
    return name


class TimeSeriesStore:
    """A tiny wrapper over an embedded DuckDB database."""

    def __init__(self, path: str | Path = ":memory:") -> None:
        self.path = str(path)
        self._con = duckdb.connect(self.path)

    def write(self, name: str, frame: pd.DataFrame, replace: bool = True) -> int:
        """Store ``frame`` as table ``name`` (with a ``row`` index); returns the row count."""
        table = _table(name)
        data = frame.reset_index(drop=True).assign(row=range(len(frame)))
        self._con.register("_incoming", data)
        if replace:
            self._con.execute(f"CREATE OR REPLACE TABLE {table} AS SELECT * FROM _incoming")
        else:
            self._con.execute(f"INSERT INTO {table} SELECT * FROM _incoming")
        self._con.unregister("_incoming")
        return len(data)

    def tables(self) -> list[str]:
        """Names of stored tables."""
        return [str(r[0]) for r in self._con.execute("SHOW TABLES").fetchall()]

    def read(self, name: str, last: int | None = None) -> pd.DataFrame:
        """All rows (or the ``last`` N) of a table, in time order, without the ``row`` column."""
        table = _table(name)
        query = f"SELECT * FROM {table} ORDER BY row"
        if last is not None:
            query = f"SELECT * FROM ({query} DESC LIMIT {int(last)}) ORDER BY row"
        return self._con.execute(query).df().drop(columns=["row"])

    def window(self, name: str, start: int, size: int) -> pd.DataFrame:
        """Rows ``start`` .. ``start + size`` of a table (sliding-window read for discovery)."""
        table = _table(name)
        return (
            self._con.execute(
                f"SELECT * FROM {table} WHERE row >= ? AND row < ? ORDER BY row",
                [int(start), int(start + size)],
            )
            .df()
            .drop(columns=["row"])
        )

    def to_parquet(self, name: str, path: str | Path) -> None:
        """Export a table to a Parquet file."""
        self._con.register("_outgoing", self.read(name))
        target = str(path).replace("'", "''")  # COPY does not accept a bound parameter for the file name
        self._con.execute(f"COPY _outgoing TO '{target}' (FORMAT parquet)")
        self._con.unregister("_outgoing")

    def from_parquet(self, name: str, path: str | Path) -> int:
        """Load a Parquet file into table ``name``."""
        return self.write(name, read_parquet(path))

    def close(self) -> None:
        """Close the connection."""
        self._con.close()

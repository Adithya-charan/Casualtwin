"""Causal fingerprints: failure memory.

A fingerprint of an incident is built from *observed* readings only:

* ``order`` – variables in the order they first left their healthy band (with the time gaps);
* ``root`` – the first variable to do so;
* ``edge_change`` – for every causal edge, how much the lagged correlation moved from healthy;
* ``deviation`` – the signed mean deviation of each variable over the latest steps;
* ``affected`` – the set of variables that left their band.

Similarity combines cosine similarity of the two vectors, an order-alignment score and a root
match. It can be computed on a partial fingerprint while an incident is still developing.
Similarity is a resemblance score, not a probability that the diagnosis is right.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from numpy.typing import NDArray

Array = NDArray[np.float64]
#: A variable has left its healthy band when the smoothed |z| exceeds this ...
Z_BAND = 4.0
#: ... for this many consecutive steps.
PERSIST = 6
SMOOTH = 5
#: Steps used for the deviation vector.
TAIL = 30
#: Variables that never take part (the monitor itself is the thing being explained).
EXCLUDE = ("failure_prob", "failure_event")
WEIGHTS = {"edges": 0.25, "deviation": 0.35, "order": 0.25, "root": 0.15}
MATCH_THRESHOLD = 0.6
MATCH_MARGIN = 0.05


@dataclass
class Reference:
    """Healthy behaviour the fingerprints are measured against."""

    names: tuple[str, ...]
    mean: Array
    sd: Array
    edges: list[tuple[str, str, int]]
    corr: Array  # healthy lagged correlation per edge

    @classmethod
    def fit(cls, names: Sequence[str], edges: Sequence[tuple[str, str, int]], healthy_runs: Sequence[Array]) -> Reference:
        """Learn the healthy mean, spread and edge correlations from healthy runs (rows x names)."""
        smoothed = [_smooth(r) for r in healthy_runs]
        data = np.vstack(smoothed)
        mean = data.mean(axis=0)
        sd = np.maximum(data.std(axis=0), 1e-6)
        keys = [e for e in edges if e[0] != e[1] and e[0] not in EXCLUDE]
        corr = np.mean([_edge_corr(tuple(names), keys, r) for r in smoothed], axis=0)
        return cls(tuple(names), mean, sd, keys, np.asarray(corr))


@dataclass
class Fingerprint:
    """What one incident looked like."""

    root: str | None
    order: list[tuple[str, int]]  # (variable, steps after onset)
    edge_change: list[float]
    deviation: list[float]
    affected: list[str] = field(default_factory=list)
    n_steps: int = 0

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return asdict(self)

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> Fingerprint:
        """Inverse of :meth:`to_dict`."""
        return cls(d["root"], [(v, int(t)) for v, t in d["order"]], list(d["edge_change"]),
                   list(d["deviation"]), list(d["affected"]), int(d["n_steps"]))


def _smooth(x: Array) -> Array:
    frame = pd.DataFrame(np.asarray(x, dtype=float)).ffill()
    return np.asarray(frame.ewm(span=SMOOTH, adjust=False).mean().to_numpy(), dtype=np.float64)


def _edge_corr(names: tuple[str, ...], edges: Sequence[tuple[str, str, int]], x: Array) -> Array:
    res = np.zeros(len(edges))
    for k, (src, dst, lag) in enumerate(edges):
        if len(x) <= lag + 3:
            continue
        a = x[: len(x) - lag, names.index(src)]
        b = x[lag:, names.index(dst)]
        if a.std() > 1e-9 and b.std() > 1e-9:
            res[k] = float(np.corrcoef(a, b)[0, 1])
    return res


def fingerprint(ref: Reference, rows: Array) -> Fingerprint | None:
    """Fingerprint of ``rows`` (steps x names); ``None`` while nothing has left the healthy band."""
    x = _smooth(rows)
    z = (x - ref.mean) / ref.sd
    first: dict[str, tuple[int, float]] = {}
    for j, name in enumerate(ref.names):
        if name in EXCLUDE:
            continue
        run = 0
        for t, value in enumerate(np.abs(z[:, j])):
            run = run + 1 if value > Z_BAND else 0
            if run >= PERSIST:
                first[name] = (t - PERSIST + 1, float(np.abs(z[t, j])))
                break
    if not first:
        return None
    ordered = sorted(first, key=lambda v: (first[v][0], -first[v][1]))
    onset = first[ordered[0]][0]
    window = x[max(0, onset - TAIL) :]
    change = _edge_corr(ref.names, ref.edges, window) - ref.corr
    dev = np.clip(z[-TAIL:].mean(axis=0), -10.0, 10.0)
    dev = np.array([0.0 if n in EXCLUDE else d for n, d in zip(ref.names, dev, strict=True)])
    return Fingerprint(
        root=ordered[0],
        order=[(v, first[v][0] - onset) for v in ordered],
        edge_change=[round(float(c), 4) for c in change],
        deviation=[round(float(d), 4) for d in dev],
        affected=sorted(ordered),
        n_steps=int(len(rows) - onset),
    )


def _cosine(a: Sequence[float], b: Sequence[float]) -> float:
    u, v = np.asarray(a, float), np.asarray(b, float)
    if u.shape != v.shape:
        return 0.0
    n = float(np.linalg.norm(u) * np.linalg.norm(v))
    return float(u @ v / n) if n > 1e-9 else 0.0


def _alignment(a: Sequence[str], b: Sequence[str]) -> float:
    """Longest common subsequence length over the longer sequence."""
    if not a or not b:
        return 0.0
    table = np.zeros((len(a) + 1, len(b) + 1), dtype=int)
    for i, x in enumerate(a, 1):
        for j, y in enumerate(b, 1):
            table[i, j] = table[i - 1, j - 1] + 1 if x == y else max(table[i - 1, j], table[i, j - 1])
    return float(table[-1, -1]) / max(len(a), len(b))


def similarity(a: Fingerprint, b: Fingerprint) -> dict[str, float]:
    """Component scores and the weighted total, all in 0..1."""
    parts = {
        "edges": max(0.0, _cosine(a.edge_change, b.edge_change)),
        "deviation": max(0.0, _cosine(a.deviation, b.deviation)),
        "order": _alignment([v for v, _ in a.order], [v for v, _ in b.order]),
        "root": 1.0 if a.root == b.root else 0.0,
    }
    parts["total"] = float(sum(WEIGHTS[k] * parts[k] for k in WEIGHTS))
    return parts


@dataclass
class Entry:
    """One remembered incident."""

    id: str
    kind: str
    source: str  # "simulated history" | "live"
    date: str
    fingerprint: Fingerprint
    fix: list[dict[str, Any]] = field(default_factory=list)
    fix_label: str = "none recorded"
    verified: bool | None = None  # the fix prevented failure in the simulator
    risk_after: float | None = None

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {**asdict(self), "fingerprint": self.fingerprint.to_dict()}

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> Entry:
        """Inverse of :meth:`to_dict`."""
        return cls(**{**d, "fingerprint": Fingerprint.from_dict(d["fingerprint"])})


def rank(fp: Fingerprint, entries: Sequence[Entry]) -> list[tuple[Entry, dict[str, float]]]:
    """Library entries by similarity, best first."""
    scored = [(e, similarity(fp, e.fingerprint)) for e in entries]
    return sorted(scored, key=lambda s: -s[1]["total"])


def match(fp: Fingerprint, entries: Sequence[Entry]) -> dict[str, Any] | None:
    """Best entry, with whether it is confident: above threshold and clear of other fault kinds."""
    ranked = rank(fp, entries)
    if not ranked:
        return None
    best, score = ranked[0]
    other = next((s["total"] for e, s in ranked[1:] if e.kind != best.kind), 0.0)
    return {
        "entry": best,
        "scores": score,
        "margin": score["total"] - other,
        "confident": score["total"] >= MATCH_THRESHOLD and score["total"] - other >= MATCH_MARGIN,
    }


def project_2d(entries: Sequence[Entry]) -> list[tuple[float, float]]:
    """PCA (local, numpy SVD) of the concatenated vectors, for the library map."""
    if not entries:
        return []
    rows = [[*e.fingerprint.edge_change, *(d / 5.0 for d in e.fingerprint.deviation)] for e in entries]
    # Incidents recorded under different graphs have different edge counts; pad with zeros for the map only
    # (matching already treats unequal-length edge vectors as dissimilar).
    width = max(len(r) for r in rows)
    mat = np.array([r + [0.0] * (width - len(r)) for r in rows])
    mat = mat - mat.mean(axis=0)
    if len(entries) < 2:
        return [(0.0, 0.0)]
    u, s, _ = np.linalg.svd(mat, full_matrices=False)
    xy = u[:, :2] * s[:2]
    return [(float(p[0]), float(p[1]) if len(p) > 1 else 0.0) for p in xy]


class FingerprintStore:
    """DuckDB-backed library (``path=None`` keeps it in memory)."""

    def __init__(self, path: Path | None = None) -> None:
        import duckdb

        if path is not None:
            path.parent.mkdir(parents=True, exist_ok=True)
        self._db = duckdb.connect(":memory:" if path is None else str(path))
        self._db.execute("CREATE TABLE IF NOT EXISTS fingerprints (id VARCHAR PRIMARY KEY, payload VARCHAR)")

    def add(self, entry: Entry) -> None:
        """Insert or replace one incident."""
        self._db.execute("INSERT OR REPLACE INTO fingerprints VALUES (?, ?)", [entry.id, json.dumps(entry.to_dict())])

    def all(self) -> list[Entry]:
        """Every remembered incident, ordered by id."""
        rows = self._db.execute("SELECT payload FROM fingerprints ORDER BY id").fetchall()
        return [Entry.from_dict(json.loads(r[0])) for r in rows]

    def get(self, entry_id: str) -> Entry | None:
        """One incident, or ``None``."""
        row = self._db.execute("SELECT payload FROM fingerprints WHERE id = ?", [entry_id]).fetchone()
        return None if row is None else Entry.from_dict(json.loads(row[0]))

    def close(self) -> None:
        """Release the database file."""
        self._db.close()

"""Causal fingerprints: extraction, similarity, storage and matching."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from causaltwin.memory.fingerprints import (
    Entry,
    FingerprintStore,
    Reference,
    fingerprint,
    match,
    project_2d,
    similarity,
)

NAMES = ("a", "b", "c", "failure_prob")
EDGES = [("a", "b", 1), ("b", "c", 1)]


def _run(seed: int, fault: str | None = None, n: int = 200) -> np.ndarray:
    rng = np.random.default_rng(seed)
    x = rng.normal(0, 1, (n, 4))
    ramp = np.clip((np.arange(n) - 80) / 30, 0, 1) * 8
    if fault == "a_first":
        x[:, 0] -= ramp
        x[:, 1] -= np.roll(ramp, 15) * (np.arange(n) > 95)
    if fault == "c_first":
        x[:, 2] += ramp
    return x


def _ref() -> Reference:
    return Reference.fit(NAMES, EDGES, [_run(s) for s in range(3)])


def test_healthy_run_has_no_fingerprint() -> None:
    assert fingerprint(_ref(), _run(10)) is None


def test_order_root_and_similarity() -> None:
    ref = _ref()
    fa, fa2, fc = (fingerprint(ref, _run(s, f)) for s, f in ((11, "a_first"), (12, "a_first"), (13, "c_first")))
    assert fa and fa2 and fc
    assert fa.root == "a" and [v for v, _ in fa.order][:2] == ["a", "b"] and fc.root == "c"
    assert similarity(fa, fa)["total"] > 0.99
    assert similarity(fa, fa2)["total"] > similarity(fa, fc)["total"]


def test_store_roundtrip_match_and_map(tmp_path: Path) -> None:
    ref = _ref()
    store = FingerprintStore(tmp_path / "f.duckdb")
    for i, kind in enumerate(("a_first", "c_first")):
        fp = fingerprint(ref, _run(20 + i, kind))
        assert fp
        store.add(Entry(f"h{i}", kind, "simulated history", "simulated", fp))
    entries = store.all()
    assert [e.id for e in entries] == ["h0", "h1"] and store.get("zzz") is None
    new = fingerprint(ref, _run(30, "a_first"))
    assert new
    m = match(new, entries)
    assert m and m["entry"].kind == "a_first" and m["confident"]
    assert len(project_2d(entries)) == 2
    store.close()


def test_map_survives_incidents_recorded_under_different_graphs() -> None:
    """Regression: edge counts differ after a constraint/refit change; /fingerprints used to 500."""
    ref_a = _ref()
    ref_b = Reference.fit(NAMES, EDGES[:1], [_run(s) for s in range(3)])
    fp_a = fingerprint(ref_a, _run(20, "a_first"))
    fp_b = fingerprint(ref_b, _run(21, "a_first"))
    assert fp_a and fp_b and len(fp_a.edge_change) != len(fp_b.edge_change)
    entries = [Entry("x", "a_first", "h", "simulated", fp_a), Entry("y", "a_first", "h", "simulated", fp_b)]
    assert len(project_2d(entries)) == 2
    assert similarity(fp_a, fp_b)["edges"] == 0.0

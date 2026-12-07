"""Application service: owns the trained twin, the live simulated machine and the event stream.

Everything heavy (training, discovery refreshes, recommendation search) runs in worker threads so
the WebSocket stream and the REST endpoints stay responsive. All simulator access goes through one
lock because forking and stepping the same simulator concurrently would corrupt its state.
"""

from __future__ import annotations

import asyncio
import contextlib
import dataclasses
import hashlib
import json
import pickle
import threading
import time
import warnings
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, cast

import numpy as np
import pandas as pd

from causaltwin.api.config import Config, load_config
from causaltwin.baseline.lightgbm_shap import BaselineModel, train_baseline
from causaltwin.baseline.lightgbm_shap import recommend as baseline_recommend
from causaltwin.counterfactual import abduct
from causaltwin.counterfactual import multiverse as mv
from causaltwin.counterfactual import preventability as prev
from causaltwin.discovery.bootstrap import bootstrap_stability, with_stability
from causaltwin.discovery.constraints import Constraints, factory_operator_constraints
from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.dynamic import DynamicDiscovery
from causaltwin.discovery.evidence import radar
from causaltwin.discovery.graph import CausalGraph, diff_graphs
from causaltwin.evaluation.graph_metrics import score_graph, truth_keys
from causaltwin.evaluation.impact import compare_impact
from causaltwin.evaluation.verify import Action, verify
from causaltwin.experiments import lab as lab_mod
from causaltwin.explain.attribution import PostMortem
from causaltwin.explain.diagnosis import build_diagnosis
from causaltwin.explain.facts import build_facts
from causaltwin.explain.llm import ExplainLLM, explain
from causaltwin.explain.narrator import Narrator, narrate
from causaltwin.hierarchy import LIVE_HISTORY_OFFSETS, LIVE_MACHINE
from causaltwin.integrity import SensorTruthCheck, apply_imputation
from causaltwin.recommender.search import Recommendation, RecommendResult
from causaltwin.safety import DEFAULT_LIMITS, SafetyLimits, hard_violations
from causaltwin.scm.model import Intervention
from causaltwin.scm.selfcorrect import ModelRegistry, OutcomeRecord
from causaltwin.simulator import (
    FAULT_KINDS,
    FactorySimulator,
    generate_dataset,
    ground_truth,
)
from causaltwin.simulator.scenarios import HISTORICAL_FAULT_MIX
from causaltwin.simulator.spec import ACTIONABLE, HORIZON_STEPS, SPEC_BY_NAME, STEP_SECONDS, TARGET, VARIABLES
from causaltwin.twin import DEFAULT_DISCOVERY, TwinModel
from causaltwin.whatif.timemachine import early_warnings, graph_change_points

CACHE_VERSION = 4
HISTORY_KEEP = 3000
WARMUP_STEPS = 700  # healthy steps simulated before the live stream starts


def jsonable(obj: Any) -> Any:
    """Recursively convert numpy scalars/arrays so ``json`` can serialise ``obj``."""
    if isinstance(obj, dict):
        return {str(k): jsonable(v) for k, v in obj.items()}
    if isinstance(obj, list | tuple):
        return [jsonable(v) for v in obj]
    if isinstance(obj, np.ndarray):
        return [jsonable(v) for v in obj.tolist()]
    if isinstance(obj, np.floating | float):
        x = float(obj)
        return x if np.isfinite(x) else None
    if isinstance(obj, np.integer):
        return int(obj)
    if isinstance(obj, np.bool_):
        return bool(obj)
    return obj


@dataclass
class Incident:
    """One detected failure episode with everything derived from it."""

    id: str
    detected_t: int
    result: RecommendResult
    postmortem: PostMortem
    baseline: dict[str, Any]
    explanations: dict[str, dict[str, Any]]
    facts: dict[str, dict[str, Any]]
    timing: dict[str, Any] | None
    started: float = field(default_factory=time.time)
    verified: dict[str, Any] | None = None
    integrity: dict[str, Any] | None = None  # which sensors were trusted / imputed / excluded

    def rec(self, rec_id: str) -> Recommendation | None:
        """Look up a recommendation by id."""
        return next((r for r in self.result.recommendations if r.rec_id == rec_id), None)


class TwinService:
    """Everything the API serves, with thread-safe access to the simulator."""

    def __init__(self, cfg: Config | None = None, share_from: TwinService | None = None, machine_id: str = LIVE_MACHINE) -> None:
        self.cfg = cfg or load_config()
        #: Which machine this runtime simulates. ``share_from`` marks an additional machine that reuses the
        #: primary's trained model and language models but has its own simulator, history and incidents.
        self.machine_id = machine_id
        self.machine_seed = self.cfg.seed
        self.primary: TwinService | None = share_from
        self.limits: SafetyLimits = DEFAULT_LIMITS
        self.registry = ModelRegistry()
        self.lab: dict[str, Any] = {}
        self._cf_cache: dict[tuple[Any, ...], dict[str, Any]] = {}
        self._narration_cache: dict[tuple[Any, ...], dict[str, Any]] = {}
        self._cf_lock = threading.Lock()  # single-flight: identical requests wait for one computation
        self._robust_cache: dict[tuple[Any, ...], dict[str, Any]] = {}
        self.twin: TwinModel | None = None
        self.baseline: BaselineModel | None = None
        self.background: pd.DataFrame | None = None
        self.train_graph: CausalGraph | None = None
        self.constraints: Constraints = factory_operator_constraints()
        self.status = "starting"
        self.llm: ExplainLLM
        self.narrator: Narrator
        if share_from is not None:
            self.llm, self.narrator = share_from.llm, share_from.narrator
        else:
            self.llm = ExplainLLM(self.cfg.path(self.cfg.llm_model_path), temperature=self.cfg.llm_temperature)
            self.narrator = Narrator(
                self.cfg.path(self.cfg.llm_hf_model_path) if self.cfg.llm_hf_model_path else None,
                self.cfg.path(self.cfg.llm_adapter_path) if self.cfg.llm_adapter_path else None,
            )
        self.lock = threading.RLock()
        self.sim: FactorySimulator | None = None
        self.rows: deque[dict[str, float]] = deque(maxlen=HISTORY_KEEP)
        self.dyn: DynamicDiscovery | None = None
        self.live_graph: CausalGraph | None = None
        self.graph_log: list[dict[str, Any]] = []
        self.incident: Incident | None = None
        self.incident_count = 0
        self.running = False
        self.speed = self.cfg.steps_per_second
        self.subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self._task: asyncio.Task[None] | None = None
        self._analysis_task: asyncio.Task[None] | None = None
        self._analysing = False
        self._calm_steps = 0
        self.faults: list[dict[str, Any]] = []
        self._sensor_check: Any = None
        self._sensor_check_for: Any = None
        self._check_lock = threading.Lock()
        self._variants: Any = None
        self._variants_for: Any = None
        self._memory: Any = None  # (reference, store)
        self._memory_for: Any = None
        self._memory_lock = threading.RLock()
        self.memory_path: Path | None = None  # override for tests; default is under the data directory
        self._scenario: dict[str, Any] | None = None
        self._scenario_lock = threading.Lock()
        self.uploaded: dict[str, Any] | None = None
        self.loop: asyncio.AbstractEventLoop | None = None
        self._t = 0

    # ------------------------------------------------------------------------ training
    @property
    def ready(self) -> bool:
        """Whether the twin is trained and the live machine exists."""
        return self.twin is not None and self.sim is not None

    def spawn_machine(self, machine_id: str, seed: int) -> TwinService:
        """An additional simulated machine with its **own** model, trained on its own simulated failure history.

        It has its own simulator, SHAP baseline, causal graph, rolling history, faults and incidents; only the
        language models and the incident library are shared. A later refit or constraint change on one machine
        does not propagate to the others. The first start takes about half a minute (later starts use the cache).
        """
        assert self.twin is not None
        cfg = dataclasses.replace(self.cfg, history_seed=self.cfg.history_seed + LIVE_HISTORY_OFFSETS[machine_id])
        child = TwinService(cfg, share_from=self, machine_id=machine_id)
        child.machine_seed = seed
        child.constraints, child.limits = self.constraints, self.limits
        child.train()  # own failure history → own causal model and baseline (cached on disk after the first time)
        return child

    def _cache_path(self) -> Path:
        key = json.dumps(
            [CACHE_VERSION, self.cfg.history_seed, self.cfg.train_episodes, self.cfg.train_steps,
             self.cfg.graph_bootstraps, self.cfg.scm_bootstraps],
        )
        digest = hashlib.sha1(key.encode()).hexdigest()[:10]
        folder = self.cfg.path(self.cfg.cache_dir) if self.cfg.cache_dir else self.cfg.path(self.cfg.data_dir) / "cache"
        return folder / f"twin-{digest}.pkl"

    def train(self, use_cache: bool = True) -> None:
        """Train the twin and the SHAP baseline on one simulated failure history."""
        warnings.filterwarnings("ignore")
        self.status = "training"
        cache = self._cache_path()
        if use_cache and cache.exists():
            try:
                with cache.open("rb") as fh:
                    self.twin, self.baseline, self.background = pickle.load(fh)
                self.train_graph = self.twin.graph if self.twin else None
                self._start_machine()
                return
            except Exception:  # corrupt or stale cache: retrain
                with contextlib.suppress(OSError):  # the cache may be on a read-only filesystem
                    cache.unlink(missing_ok=True)
        cfg = self.cfg
        ds = generate_dataset(
            cfg.train_episodes, cfg.train_steps, seed=10_000 + cfg.history_seed,
            kind_weights=HISTORICAL_FAULT_MIX,
        )
        self.baseline = train_baseline(ds.data, seed=cfg.history_seed)
        self.background = ds.data[self.baseline.features]
        self.twin = TwinModel.train(
            ds.data, self.constraints, DEFAULT_DISCOVERY,
            n_graph_boot=cfg.graph_bootstraps, n_scm_boot=cfg.scm_bootstraps, seed=cfg.history_seed,
        )
        self.train_graph = self.twin.graph
        with contextlib.suppress(OSError):  # read-only host: keep the model in memory only
            cache.parent.mkdir(parents=True, exist_ok=True)
            with cache.open("wb") as fh:
                pickle.dump((self.twin, self.baseline, self.background), fh)
        self._start_machine()

    def _start_machine(self, seed: int | None = None) -> None:
        """(Re)create the live machine and warm up the rolling discovery window."""
        assert self.twin is not None
        with self.lock:
            self.sim = FactorySimulator(seed=self.machine_seed if seed is None else seed)
            self.rows.clear()
            self._t = 0
            self.faults.clear()
            self.graph_log.clear()
            self.incident = None
            self._calm_steps = 0
            self.dyn = DynamicDiscovery(
                self.twin.names, window=1500, stride=100, min_samples=600,
                config=DEFAULT_DISCOVERY, constraints=self.constraints,
            )
            self.live_graph = self.train_graph
            for _ in range(WARMUP_STEPS):
                self._ingest_row(self.sim.step(), emit=False)
        self.status = "ready"

    # ------------------------------------------------------------------------ live loop
    def _ingest_row(self, values: dict[str, float], emit: bool = True) -> list[dict[str, Any]]:
        """Record one observation and run the rolling discovery; returns events to publish."""
        assert self.sim is not None and self.dyn is not None and self.twin is not None
        t = self._t
        self._t += 1
        row = {"t": float(t), **values}
        self.rows.append(row)
        events: list[dict[str, Any]] = []
        update = self.dyn.push({n: values[n] for n in self.twin.names})
        if update is not None:
            events.extend(self._on_graph_update(update.graph, update.diff.to_dict(), t, emit))
        return events

    def _on_graph_update(
        self, graph: CausalGraph, diff: dict[str, Any], t: int, emit: bool
    ) -> list[dict[str, Any]]:
        assert self.dyn is not None and self.twin is not None
        window = DiscoveryData((np.array(self.dyn._rows, dtype=float),), self.twin.names)
        stab = bootstrap_stability(
            window, n_boot=8, block_len=100, config=DEFAULT_DISCOVERY,
            constraints=self.constraints, seed=t,
        )
        graph = with_stability(graph, stab)
        previous = self.live_graph
        self.live_graph = graph
        change = diff_graphs(previous, graph, tolerance=0.08) if previous is not None else None
        snapshot = {"t": t, "graph": graph.to_dict(), "diff": change.to_dict() if change else diff}
        self.graph_log.append(snapshot)
        self.graph_log = self.graph_log[-60:]
        if not emit or change is None or change.empty:
            return []
        events = [{"type": "graph_diff", "t": t, "diff": change.to_dict(), "graph": self.graph_view("live")}]
        drifted = [
            {"old": a.to_dict(), "new": b.to_dict()}
            for a, b in change.strengthened + change.weakened
            if abs(b.strength - a.strength) > 0.1 and a.confidence >= 0.6
        ]
        if drifted:
            events.append({"type": "drift_alert", "t": t, "edges": drifted})
        return events

    def _recent_risk(self, n: int = 3) -> float:
        tail = list(self.rows)[-n:]
        return float(np.mean([r[TARGET] for r in tail])) if tail else 0.0

    def advance(self, n: int) -> list[dict[str, Any]]:
        """Step the live machine ``n`` times; returns the events produced."""
        assert self.sim is not None
        frames: list[dict[str, Any]] = []
        events: list[dict[str, Any]] = []
        with self.lock:
            for _ in range(n):
                values = self.sim.step()
                events.extend(self._ingest_row(values))
                frames.append({"t": self.rows[-1]["t"], "values": values})
            risk = self._recent_risk()
            t = int(self.rows[-1]["t"])
            if self.incident is None and not self._analysing and risk >= self.cfg.alert_probability:
                self._analysing = True
                events.append({"type": "fault_detected", "t": t, "risk": risk})
            elif self.incident is not None:
                self._calm_steps = self._calm_steps + n if risk < 0.15 else 0
                if self._calm_steps >= 40:
                    events.append({"type": "incident_resolved", "t": t, "incident": self.incident.id})
                    self.incident = None
                    self._calm_steps = 0
        events.insert(0, {"type": "sensor_frame", "t": t, "frames": frames, "risk": risk})
        return events

    def history(self, corrected: bool = True) -> np.ndarray:
        """The most recent observations in model variable order.

        With ``corrected`` the Sensor Truth Check replaces readings it judges to be sensor faults by
        model-inferred values (Inferred (model) data); with ``False`` the raw reported rows are used.
        """
        assert self.twin is not None
        with self.lock:
            frame = pd.DataFrame(list(self.rows)[-60:])
        if corrected:
            frame = self._corrected_frame(frame)
        return self.twin.history(frame)

    # ------------------------------------------------------------------------ sensor truth
    def _check(self) -> Any:
        """The Sensor Truth Check for the trained twin (calibrated once, ~10 s)."""
        assert self.twin is not None
        with self._check_lock:
            if self._sensor_check is None or self._sensor_check_for is not self.twin:
                self._sensor_check = SensorTruthCheck.from_twin(self.twin)
                self._sensor_check_for = self.twin
            return self._sensor_check

    def _verdicts(self, frame: pd.DataFrame) -> list[Any]:
        """Verdicts on the last 40 observed rows (empty while there is too little data)."""
        assert self.twin is not None
        if len(frame) < 40:
            return []
        rows = frame[list(self.twin.names)].to_numpy(dtype=float)
        return cast(list[Any], self._check().check(rows[-40:]))

    def _corrected_frame(self, frame: pd.DataFrame) -> pd.DataFrame:
        """``frame`` with suspected sensors' recent readings replaced by inferred values."""
        assert self.twin is not None
        verdicts = self._verdicts(frame)
        if not any(v.status == "sensor_fault_suspected" for v in verdicts):
            return frame
        names = tuple(self.twin.names)
        raw = frame[list(names)].to_numpy(dtype=float)
        off = len(raw) - 40
        for v in verdicts:
            v.fix_rows = [r + off for r in v.fix_rows]
        fixed = apply_imputation(raw, names, verdicts)
        out = frame.copy()
        for i, n in enumerate(names):
            out[n] = fixed[:, i]
        return out

    # ------------------------------------------------------------------------ hypothesis court
    def _graph_variants(self) -> list[Any]:
        from causaltwin.recommender.robust import build_variants

        assert self.twin is not None
        with self._check_lock:
            if self._variants is None or self._variants_for is not self.twin:
                self._variants = build_variants(self.twin)
                self._variants_for = self.twin
            return self._variants  # type: ignore[no-any-return]

    def judge_hypothesis(self, text: str | None, source: str | None, target: str | None, max_lag: int) -> dict[str, Any]:
        """Rule on "source causes target within max_lag steps" (from the form or free text)."""
        from causaltwin.hypothesis.court import Hypothesis, judge, parse_text

        assert self.twin is not None
        parsed_from = "form"
        if source and target:
            hyp = Hypothesis(source, target, max_lag)
        else:
            found = parse_text(text or "", self.twin.names)
            if found is None:
                raise ValueError("could not read a cause and an effect from that sentence; use the form")
            hyp, parsed_from = found, "text (keyword parser)"
        ref, store = self.memory()
        with self._memory_lock:
            entries = store.all()
        out = judge(self.twin, hyp, self._graph_variants(), ref.sd, entries, self.history(), self.limits)
        out["parsed_from"] = parsed_from
        return out

    def hypothesis_experiment(self, source: str, target: str, delta_pct: float) -> dict[str, Any]:
        """Run the suggested change on forks of the true simulator (the live machine is untouched)."""
        from causaltwin.hypothesis.court import Hypothesis, run_experiment

        assert self.twin is not None and self.sim is not None
        hyp = Hypothesis(source, target)
        hyp.validate(self.twin.names)
        if source not in ACTIONABLE:
            raise LookupError(f"{source} cannot be set by an operator")
        broken = hard_violations(self.twin.scm, self.history(), (Intervention(source, delta_pct),), self.limits)
        if broken:
            raise LookupError(f"unsafe experiment: would break {', '.join(broken)}")
        ref, _ = self.memory()
        with self.lock:
            snapshot = self.sim.fork(1, 1)
        return run_experiment(snapshot, hyp, delta_pct, float(ref.sd[list(self.twin.names).index(target)]))

    def accept_hypothesis(self, source: str, target: str, lag: int) -> dict[str, Any]:
        """Add a required edge to the current operator constraints (existing ones are kept)."""
        from causaltwin.hypothesis.court import Hypothesis

        assert self.twin is not None
        Hypothesis(source, target, lag).validate(self.twin.names)
        if self.constraints.is_forbidden(source, target, lag):
            raise LookupError("this edge is currently forbidden by an operator constraint")
        merged = Constraints(self.constraints.forbidden, self.constraints.required | {(source, target, lag)})
        return self.apply_constraints(merged)

    # ------------------------------------------------------------------------ failure memory
    def memory(self) -> tuple[Any, Any]:
        """(healthy reference, fingerprint store); seeds simulated history on first use (slow once)."""
        from causaltwin.memory.fingerprints import FingerprintStore
        from causaltwin.memory.library import build_reference, seed_entries

        assert self.twin is not None
        if self.primary is not None:  # one incident library for the whole line
            return self.primary.memory()
        with self._memory_lock:
            if self._memory is None or self._memory_for is not self.twin:
                ref = build_reference(self.twin)
                try:
                    store = FingerprintStore(self.memory_path or self.cfg.path(self.cfg.data_dir) / "fingerprints.duckdb")
                except Exception:  # file locked by another process: keep this session's memory only
                    store = FingerprintStore(None)
                if not store.all():
                    for entry in seed_entries(self.twin, ref):
                        store.add(entry)
                self._memory = (ref, store)
                self._memory_for = self.twin
            return self._memory  # type: ignore[no-any-return]

    def _live_fingerprint(self) -> Any:
        from causaltwin.memory.fingerprints import fingerprint

        assert self.twin is not None
        ref, _ = self.memory()
        with self.lock:
            frame = pd.DataFrame(list(self.rows)[-400:])
        return fingerprint(ref, frame[list(self.twin.names)].to_numpy(dtype=float))

    def fingerprint_library(self) -> dict[str, Any]:
        """All remembered incidents with their 2D map position."""
        from causaltwin.memory.fingerprints import project_2d

        _, store = self.memory()
        with self._memory_lock:
            entries = store.all()
        return {"label": "Observed", "entries": [
            {**e.to_dict(), "x": x, "y": y} for e, (x, y) in zip(entries, project_2d(entries), strict=True)
        ]}

    def fingerprint_entry(self, entry_id: str) -> dict[str, Any]:
        """One remembered incident."""
        _, store = self.memory()
        with self._memory_lock:
            entry = store.get(entry_id)
        if entry is None:
            raise KeyError(entry_id)
        return cast(dict[str, Any], entry.to_dict())

    def fingerprint_match(self) -> dict[str, Any]:
        """Which past incident the developing situation resembles most."""
        from causaltwin.memory.fingerprints import match

        fp = self._live_fingerprint()
        _, store = self.memory()
        if fp is None:
            return {"status": "no_anomaly", "message": "No sensor has left its healthy band."}
        with self._memory_lock:
            m = match(fp, store.all())
        if m is None:
            return {"status": "empty_library", "message": "No past incidents to compare with."}
        e = m["entry"]
        pct = round(100 * m["scores"]["total"])
        if not m["confident"]:
            msg = f"Closest past incident {e.id} ({pct}% similar), but not clearly enough to call it."
        else:
            fix = f"Fix then: {e.fix_label}" + (" (verified in simulator)" if e.verified else " (did not prevent failure)" if e.verified is False else "") + "."
            msg = f"{pct}% similar to incident {e.id}: {e.kind.replace('_', ' ')}. {fix}"
        return {
            "status": "match" if m["confident"] else "uncertain", "message": msg,
            "similarity": m["scores"], "margin": m["margin"], "match": e.to_dict(),
            "current": fp.to_dict(), "label": "Observed",
            "note": "Similarity is a resemblance score, not a probability that the diagnosis is right.",
        }

    def remember(self, verified: dict[str, Any]) -> None:
        """Store the verified live incident; failures here never break verification."""
        from causaltwin.memory.fingerprints import Entry

        try:
            fp = self._live_fingerprint()
            if fp is None or self.incident is None:
                return
            _, store = self.memory()
            fix = verified["causaltwin"]["actions"]
            kind = self.faults[-1]["kind"] if self.faults else f"unlabelled (root {fp.root})"
            with self._memory_lock:
                store.add(Entry(
                    f"live-{int(time.time())}", kind, "live", time.strftime("%Y-%m-%d"), fp, fix,
                    " & ".join(f"{a['var']} {a['delta_pct']:+g}%" for a in fix),
                    bool(verified["causaltwin_prevented"]),
                    round(float(verified["causaltwin"]["failure_probability"]), 3),
                ))
        except Exception:  # memory is a convenience, not part of the verification result
            warnings.warn("could not store the incident fingerprint", stacklevel=2)

    def robust(self, threshold: float | None = None) -> dict[str, Any]:
        """Recommendation that holds across plausible graph variants (Predicted (model))."""
        from causaltwin.recommender.robust import build_variants, robust_recommend

        assert self.twin is not None
        threshold = self.cfg.threshold if threshold is None else threshold
        hist = self.history()
        key = (
            "robust",
            threshold,
            hashlib.sha1(hist[-20:].tobytes()).hexdigest(),
            self.limits.to_dict().__repr__(),
        )
        cached = self._robust_cache.get(key)
        if cached is not None:
            return cached
        with self._check_lock:
            if self._variants is None or self._variants_for is not self.twin:
                self._variants = build_variants(self.twin)
                self._variants_for = self.twin
            variants = self._variants
        std = self.twin.recommend(hist, threshold, 1, refute=False, limits=self.limits)
        # score the plan shown on the incident card when there is one, otherwise the best plan now
        shown = self.incident.result.recommendations if self.incident else []
        rec = shown[0] if shown else (std.recommendations[0] if std.recommendations else None)
        out = robust_recommend(self.twin, hist, variants, threshold, self.limits, rec.plan if rec else None)
        out["current_risk"] = round(float(std.risk_now.value), 3)
        out["standard_source"] = "incident card" if shown else "current readings"
        if len(self._robust_cache) >= 16:
            self._robust_cache.clear()
        self._robust_cache[key] = out
        return out

    def fleet(self, machine: str, source: str, target: str, gain: float, seed: int = 0) -> dict[str, Any]:
        """Compare a simulated 5-machine fleet in which one machine has an altered mechanism."""
        from causaltwin.fleet.diff import diff_fleet, simulate_fleet

        assert self.twin is not None
        from causaltwin.hierarchy import FLEET_MACHINES

        if machine not in FLEET_MACHINES:
            raise ValueError(f"unknown machine {machine!r}")
        names = list(self.twin.names)
        changes = {machine: (source, target, gain)} if gain != 1.0 else None
        out = diff_fleet(names, self.twin.graph, simulate_fleet(names, seed=seed, changes=changes))
        out["injected"] = None if changes is None else {"machine": machine, "source": source, "target": target, "gain": gain}
        out["injected_note"] = "Simulator ground truth, shown for checking; the comparison does not see it."
        path = Path(__file__).resolve().parents[3] / "docs" / "results" / "fleet.json"
        out["measured"] = json.loads(path.read_text(encoding="utf-8"))["summary"] if path.exists() else None
        return out

    def integrity(self) -> dict[str, Any]:
        """Per-sensor integrity: score, classification and (when suspect) the inferred value."""
        assert self.twin is not None
        with self.lock:
            frame = pd.DataFrame(list(self.rows)[-60:])
            injected = [f.to_dict() for f in self.sim.sensor_faults] if self.sim else []
        verdicts = self._verdicts(frame)
        sensors = [v.to_dict() for v in verdicts]
        counts = {k: sum(1 for v in verdicts if v.status == k)
                  for k in ("ok", "real_change", "sensor_fault_suspected", "ambiguous")}
        return {
            "status": "ready" if verdicts else "insufficient_data",
            "sensors": sensors, "counts": counts,
            "trusted": [v.var for v in verdicts if v.status in ("ok", "real_change")],
            "imputed": [v.var for v in verdicts if v.status == "sensor_fault_suspected"],
            "excluded": [v.var for v in verdicts if v.status == "ambiguous"],
            "injected_sensor_faults": injected,
            "labels": {"reported": "Observed", "imputed": "Inferred (model)"},
            "injected_note": "Injected faults are simulator ground truth, shown for the demo; the check never reads them.",
        }

    def inject_sensor_fault(self, var: str, kind: str, magnitude: float) -> dict[str, Any]:
        """Make one live sensor lie (the physical machine is untouched)."""
        assert self.sim is not None
        with self.lock:
            fault = self.sim.inject_sensor_fault(var, kind, None, magnitude)
            t = int(self.rows[-1]["t"]) if self.rows else 0
        self.incident = None
        self._calm_steps = 0
        return {**fault.to_dict(), "t": t}

    # ------------------------------------------------------------------------ analysis
    def analyse(self, threshold: float | None = None, top_k: int | None = None,
                count: bool = True) -> Incident:
        """Detect-time analysis: recommendations, post-mortem, baseline, explanations, timing."""
        assert self.twin is not None and self.baseline is not None and self.background is not None
        threshold = self.cfg.threshold if threshold is None else threshold
        top_k = self.cfg.top_k if top_k is None else top_k
        hist = self.history()
        with self.lock:
            t = int(self.rows[-1]["t"])
            current = pd.DataFrame(list(self.rows)[-5:]).mean()
        result = self.twin.recommend(hist, threshold, top_k, refute=True, limits=self.limits)
        pm = self.twin.postmortem(hist)
        baseline = self._baseline_view(current, hist)
        facts: dict[str, dict[str, Any]] = {}
        explanations: dict[str, dict[str, Any]] = {}
        for rec in result.recommendations:
            f = build_facts(result, rec, pm, baseline)
            facts[rec.rec_id] = f
            explanations[rec.rec_id] = explain(f, self.llm).to_dict()
        timing = None
        if result.recommendations:
            lead = next((r for r in result.recommendations if r.executable), result.recommendations[0])
            first = lead.plan[0]
            timing = self.twin.timing(hist, first.var, 1 if first.delta_pct > 0 else -1,
                                      threshold).to_dict()
        if count:
            self.incident_count += 1
        name = f"inc-{self.incident_count}" if count else "adhoc"
        integrity = self.integrity()
        return Incident(name, t, result, pm, baseline, explanations, facts, timing, integrity=integrity)

    def refresh_incident(self) -> None:
        """Re-run the analysis for the active incident (e.g. after the safety limits changed)."""
        old = self.incident
        if old is None:
            return
        fresh = self.analyse(count=False)
        fresh.id = old.id
        self.incident = fresh
        self.publish({"type": "recommendation_updated", "t": fresh.detected_t, "incident": fresh.id,
                      "result": fresh.result.to_dict(), "explanations": fresh.explanations,
                      "baseline": fresh.baseline, "timing": fresh.timing, "integrity": fresh.integrity})

    # ------------------------------------------------------------------------ research features
    def uncertainty(self, which: str = "live") -> dict[str, Any]:
        """Causal Uncertainty Radar for the live (rolling window) or trained graph."""
        assert self.twin is not None
        graph = self.train_graph if which == "trained" else (self.live_graph or self.train_graph)
        assert graph is not None
        n = self.twin.data.n_samples if which == "trained" else (len(self.dyn._rows) if self.dyn else 0)
        out = radar(graph, n, truth_keys(graph.nodes))
        out["graph"] = which
        out["ground_truth_note"] = "in_ground_truth is shown for evaluation only; it is never used to choose the evidence class."
        return out

    def model_state(self) -> dict[str, Any]:
        """Model versions, verified-outcome log and drift status."""
        return self.registry.to_dict()

    def refit_model(self, force: bool = False) -> dict[str, Any]:
        """Refit the SCM only when drift is suspected and the new model validates better."""
        assert self.twin is not None
        with self.lock:
            rows = pd.DataFrame(list(self.rows))
        recent = rows[list(self.twin.names)].to_numpy(dtype=float)
        t = int(rows["t"].iloc[-1]) if len(rows) else 0
        twin, report = self.registry.refit(self.twin, recent, t, force=force)
        if report.get("refit"):
            self.twin = twin
        report["active_version"] = self.registry.active.version
        return report

    def timemachine(self, t: int | None = None) -> dict[str, Any]:
        """Replay the recorded incident: early warnings, graph changes and a model-based counterfactual."""
        assert self.twin is not None
        with self.lock:
            frame = pd.DataFrame(list(self.rows))
            faults = list(self.faults)
        if frame.empty:
            raise LookupError("no recorded history")
        inc = self.incident
        alarm = inc.detected_t if inc else None
        start = min((f["start_t"] for f in faults), default=None)
        healthy_until = int(start) if start is not None else 100
        warnings_ = early_warnings(frame, healthy_until, alarm)
        keep = ["t", TARGET, "coolant_pressure", "motor_current", "temperature", "vibration"]
        step = max(1, len(frame) // 400)
        series = frame[[c for c in keep if c in frame]].iloc[::step].round(4).to_dict(orient="list")
        out: dict[str, Any] = {
            "fault_start_t": start, "alarm_t": alarm, "early_warnings": warnings_,
            "graph_changes": graph_change_points(self.graph_log), "series": series,
            "faults": faults,
            "claim": "Lead times describe this one recorded incident. General early-warning performance is reported in docs/results/early_warning.json.",
        }
        cut = alarm if t is None else int(t)
        if cut is not None and inc is not None and inc.result.recommendations:
            lead = next((r for r in inc.result.recommendations if r.executable), inc.result.recommendations[0])
            past = frame[frame["t"] <= cut]
            if len(past) >= self.twin.scm.max_lag + 5:
                hist = self.twin.history(past)
                res = self.twin.whatif(hist, lead.plan, 50)
                future = frame[frame["t"] > cut][TARGET].round(4).tolist()
                out["counterfactual"] = {
                    "at_t": int(cut), "plan": lead.to_dict()["label"], "type": "predicted (model-based)",
                    "risk_no_action": res.baseline_risk.value, "risk_with_fix": res.risk.value,
                    "path_no_action": res.cumulative_baseline, "path_with_fix": res.cumulative_intervened,
                    "observed_risk_after": future[:200],
                }
        return out

    def lab_config(self) -> dict[str, Any]:
        """Hypotheses, sensors and candidate experiments the laboratory can use."""
        return {
            "hypotheses": [{"kind": k, "description": v.description, "variable": v.variable} for k, v in FAULT_KINDS.items()],
            "sensors": [{"name": v.name, "label": v.label} for v in VARIABLES if v.name not in ("failure_event",)],
            "default_observed": list(lab_mod.DEFAULT_OBSERVED),
            "experiments": [{"name": lab_mod.experiment_name(v, d), "var": v, "delta_pct": d} for v, d in lab_mod.DEFAULT_EXPERIMENTS],
            "min_information_gain": lab_mod.MIN_EIG,
            "evidence_type": "simulated experiments on the digital twin (not real-world evidence)",
        }

    def lab_analyse(self, hypotheses: list[str] | None, observed: list[str] | None,
                    experiments: list[tuple[str, float]] | None) -> dict[str, Any]:
        """Rank experiments by what they can tell about the competing hypotheses."""
        with self.lock:
            frame = pd.DataFrame(list(self.rows)[-20:])
        if frame.empty:
            raise LookupError("no sensor history yet")
        obs = cast(dict[str, float], frame.mean().to_dict())
        analysis = lab_mod.analyse(
            obs, tuple(hypotheses) if hypotheses else None,
            tuple(observed) if observed else lab_mod.DEFAULT_OBSERVED,
            tuple(experiments) if experiments else lab_mod.DEFAULT_EXPERIMENTS,
            self.limits, seed=self.cfg.seed, analysis_id=f"lab-{len(self.lab) + 1}",
        )
        self.lab[analysis.analysis_id] = analysis
        return analysis.to_dict()

    def lab_run(self, analysis_id: str, experiment: str) -> dict[str, Any]:
        """Execute one analysed experiment on a fork of the live simulator."""
        analysis = self.lab.get(analysis_id)
        if analysis is None:
            raise LookupError(f"unknown analysis {analysis_id!r}")
        assert self.sim is not None
        with self.lock:
            return lab_mod.execute(analysis, self.sim, experiment, seed=self.cfg.seed)

    def _event_rows(self) -> tuple[np.ndarray, list[int]]:
        """All recorded observations (model variable order) and their clock values."""
        assert self.twin is not None
        with self.lock:
            frame = pd.DataFrame(list(self.rows))
        if len(frame) < 40:
            raise LookupError("not enough recorded history")
        arr = frame[list(self.twin.names)].to_numpy(dtype=float)
        if np.isnan(arr).any():
            arr = pd.DataFrame(arr).ffill(limit=10).bfill().to_numpy(dtype=float)
        return arr, [int(t) for t in frame["t"]]

    def preventability(self, event_id: str) -> dict[str, Any]:
        """Preventability curve and point of no return for a recorded failure (or ``live``)."""
        assert self.twin is not None
        arr, times = self._event_rows()
        with self._cf_lock:
            T0 = prev.failure_step_of(arr, self.twin.names)
            key: tuple[Any, ...] = ("live", times[-1] // 3) if event_id == "live" else ("prev", T0, times[T0], self.limits.to_dict().__repr__())
            if key in self._cf_cache:
                return self._cf_cache[key]
            if len(self._cf_cache) > 64:
                self._cf_cache.clear()
            out = self._preventability(event_id, arr, times)
            self._cf_cache[key] = out
            return out

    def _preventability(self, event_id: str, arr: np.ndarray, times: list[int]) -> dict[str, Any]:
        assert self.twin is not None
        if event_id == "live":
            out = prev.live_window(self.twin.scm, arr[-80:], self.cfg.threshold, self.limits, self.twin.models[:2])
            out["clock_now"] = times[-1]
            return out
        inc = self.incident
        if event_id != "latest" and (inc is None or event_id != inc.id):
            raise KeyError(event_id)
        T = prev.failure_step_of(arr, self.twin.names)
        lo = max(0, T - 120)
        out = prev.analyse(self.twin.scm, arr[lo : T + 1], T - lo, self.cfg.threshold, self.limits, self.twin.models[:2])
        out["clock_failure"] = times[T]
        for c in out.get("curve", []):
            c["clock"] = times[lo + c["t"]]
        if out.get("point_of_no_return"):
            out["point_of_no_return"]["clock"] = times[lo + out["point_of_no_return"]["t"]]
        out["event_id"] = inc.id if inc is not None else "latest"
        return out

    def multiverse(self, t_branch: int | None, interventions: list[tuple[str, float]] | None,
                   horizon: int = 10) -> dict[str, Any]:
        """Actual timeline plus counterfactual branches (CausalTwin fix, SHAP fix, earlier fix, custom)."""
        assert self.twin is not None
        arr, times = self._event_rows()
        T = prev.failure_step_of(arr, self.twin.names)
        lo = max(0, T - 120)
        arr, times = arr[lo : T + 1], times[lo : T + 1]
        T -= lo
        inc = self.incident
        plans: dict[str, Any] = {}
        if t_branch is None:
            t_branch = max(self.twin.scm.max_lag, T - 12)
        else:
            t_branch = int(np.clip(t_branch - times[0], self.twin.scm.max_lag, T - 1))
        if interventions:
            plans["Your change"] = tuple(Intervention(v, d) for v, d in interventions)
        else:
            # the cheapest safe fix *as of the branch moment* (same search as the preventability curve)
            ab = abduct(self.twin.scm, arr)
            point, _ = prev.best_at(self.twin.scm, ab, t_branch, prev.candidates(), self.cfg.threshold, self.limits)
            if point.plan is not None:
                plans["CausalTwin fix"] = point.plan
            b = inc.baseline if inc is not None else self.baseline_now()
            plans["SHAP baseline fix"] = (Intervention(b["variable"], float(b["delta_pct"])),)
        if not plans:
            raise LookupError("no incident or intervention to branch with")
        out = mv.branches(self.twin.scm, arr, times, t_branch, plans, extra_steps=horizon)
        if "CausalTwin fix" in plans and t_branch - 10 >= self.twin.scm.max_lag:
            earlier = mv.branches(self.twin.scm, arr, times, t_branch - 10, {"CausalTwin fix, 10 min earlier": plans["CausalTwin fix"]}, extra_steps=horizon)
            out["earlier"] = earlier["branches"][0] | {"t_branch": earlier["t_branch"], "t": earlier["t"]}
        out["failure_t"] = times[T]
        return out

    def baseline_now(self) -> dict[str, Any]:
        """SHAP baseline recommendation for the live machine's current state."""
        assert self.baseline is not None
        with self.lock:
            current = pd.DataFrame(list(self.rows)[-5:]).mean()
        return self._baseline_view(current, self.history())

    def incident_view(self, incident: Incident) -> dict[str, Any]:
        """Flat description of an incident (used by the report, post-mortem and impact views)."""
        top = incident.result.recommendations[0] if incident.result.recommendations else None
        view: dict[str, Any] = {
            "id": incident.id,
            "detected_t": incident.detected_t,
            "risk_now": incident.result.risk_now.value,
            "postmortem": incident.postmortem.to_dict(),
            "baseline": incident.baseline,
            "verified": incident.verified,
        }
        if top is not None:
            view["recommendation"] = top.to_dict()
            view["explanation"] = incident.explanations[top.rec_id]
            view["facts"] = incident.facts[top.rec_id]
        return view

    def impact_view(self, incident: Incident) -> dict[str, Any]:
        """Money saved by the causal fix versus the baseline fix (verified numbers if available)."""
        if incident.verified:
            return {"basis": "verified", **incident.verified["impact"]}
        top = incident.result.recommendations[0] if incident.result.recommendations else None
        if top is None:
            return {"basis": "none"}
        base_cost = abs(float(incident.baseline["delta_pct"])) * SPEC_BY_NAME[
            str(incident.baseline["variable"])
        ].cost_per_pct
        return {
            "basis": "predicted",
            **compare_impact(
                top.risk_before, top.risk_after.value, top.cost,
                float(incident.baseline["predicted_risk"]), base_cost, self.cfg.cost_model,
            ),
        }

    # ------------------------------------------------------------------------ recorded scenario
    SCENARIO_VARS = ("coolant_pressure", "motor_current", "temperature", "vibration", "rpm", TARGET)

    def diagnosis(self, use_llm: bool = True) -> dict[str, Any]:
        """Ten-part diagnosis of the live machine; the LLM only writes the summary paragraph."""
        assert self.twin is not None
        # always analyse the current readings: an incident card keeps the numbers from alarm time
        inc = self.analyse(count=False)
        recs = inc.result.recommendations
        lead = next((r for r in recs if r.executable), recs[0]) if recs else None
        facts = inc.facts[lead.rec_id] if lead else None
        hist = self.history()
        names = list(self.twin.names)
        path = {e[k] for e in (facts or {}).get("causal_path", []) for k in ("from", "to")}
        status = {s["var"]: s["status"] for s in self.integrity().get("sensors", [])}
        readings = [
            f"{SPEC_BY_NAME[v].label}: {hist[-1, names.index(v)]:.2f} now, healthy {self.twin.healthy[v]:.2f}"
            + (f" (sensor check: {status[v].replace('_', ' ')})" if v in status else "")
            for v in names
            if v in path or status.get(v, "ok") in ("sensor_fault_suspected", "ambiguous")
        ]
        try:
            window = self.preventability("live")
        except (LookupError, ValueError):
            window = {"message": "Too little history for a preventability estimate."}
        risk = round(100 * float(inc.result.risk_now.value))
        if facts is not None:
            # the local model needs ~25 s on CPU: reuse a narration whose facts are identical
            # the key covers the facts AND the model configuration, so a changed machine state or model never reuses text
            key = (use_llm, self.narrator.name, self.narrator.max_new_tokens, json.dumps(facts, sort_keys=True, default=str))
            summary = self._narration_cache.get(key)
            if summary is None:
                summary = narrate(facts, self.narrator if use_llm else None)
                if len(self._narration_cache) >= 16:
                    self._narration_cache.pop(next(iter(self._narration_cache)))
                self._narration_cache[key] = summary
        else:
            summary = {"text": f"Failure probability is {risk}%; no change is proposed.", "source": "template",
                       "model": "none", "status": "not_needed", "reason": "no recommendation", "latency_ms": 0}
        out = build_diagnosis(facts, risk, readings, window, summary)
        out.machine = self.machine_id
        out.label = f"Predicted (model), simulated machine, readings up to t={inc.detected_t}"
        return out.model_dump()

    def graph_in_words(self) -> dict[str, Any]:
        """Plain-language reading of the learned graph."""
        assert self.twin is not None
        edges = sorted((e for e in self.twin.graph.edges if not e.is_autocorrelation), key=lambda e: -abs(e.strength))[:6]
        facts = [{"from": e.source, "to": e.target, "lag_steps": e.lag, "strength": round(e.strength, 2)} for e in edges]
        lines = [
            f"{SPEC_BY_NAME[e.source].label} {'raises' if e.strength > 0 else 'lowers'} "
            f"{SPEC_BY_NAME[e.target].label} about {e.lag} min later"
            for e in edges
        ]
        text = ("The graph's strongest learned links: " + "; ".join(lines)
                + ". These are learned from data, not experimentally proven, and some true links are missing.")
        return {"text": text, "facts": {"links": facts}, "kind": "explain_graph"}

    def ask_question(self, question: str, context: dict[str, Any] | None = None, peers: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
        """Answer an operator question from live engine evidence (see :mod:`causaltwin.explain.assistant`)."""
        from causaltwin.explain.assistant import answer_question

        assert self.twin is not None
        out = answer_question(self, question, context, peers)
        out["model_status"] = {"llm_available": self.llm.available, "llm_error": self.llm.error, "explanation_source": "template_or_structured"}
        return out

    def load_scenario(self, recorded: dict[str, Any]) -> None:
        """Reuse a recording made earlier from this model (a host's build step)."""
        self._scenario = recorded

    def recorded_scenario(self) -> dict[str, Any]:
        """A real, recorded simulation for the landing page (cached): fault, SHAP fix vs causal fix.

        Runs a second machine through a coolant degradation, analyses it with the live twin,
        then rolls the true simulator forward under no action, the SHAP baseline's fix and
        CausalTwin's fix. Every number comes from the simulator or the twin; nothing is scripted.
        """
        with self._scenario_lock:  # concurrent first visitors must not each record it
            return self._record_scenario()

    def _record_scenario(self) -> dict[str, Any]:
        assert self.twin is not None and self.baseline is not None
        if self._scenario is not None:
            return self._scenario
        sim = FactorySimulator(seed=self.cfg.seed + 101)
        sim.inject_fault("coolant_degradation", severity=0.8)
        for _ in range(500):
            sim.step()
            tail = sim.dataframe().tail(3)
            if float(tail[TARGET].mean()) >= self.cfg.alert_probability:
                break
        for _ in range(10):
            sim.step()
        frame = sim.dataframe()
        hist = self.twin.history(frame.tail(60))
        current = frame.tail(5).drop(columns=["t"]).mean()
        result = self.twin.recommend(hist, self.cfg.threshold, 1, refute=False)
        top = result.recommendations[0]
        base = self._baseline_view(current, hist)
        branches = {
            "no_action": [],
            "baseline": [Action(str(base["variable"]), float(base["delta_pct"]))],
            "causaltwin": [Action(iv.var, iv.delta_pct) for iv in top.plan],
        }
        out: dict[str, Any] = {}
        for name, actions in branches.items():
            fork = sim.fork(seed=12345, n_rollouts=1)
            for a in actions:
                fork.apply_intervention(a.var, a.delta_pct)
            roll = fork.rollout(HORIZON_STEPS)
            verified = verify(sim, actions, n_rollouts=200)
            out[name] = {
                "actions": [a.__dict__ for a in actions],
                "series": {v: [float(x) for x in roll.mean_series(v)] for v in self.SCENARIO_VARS},
                "failure_probability": verified.failure_probability,
            }
        pre = frame.tail(40)
        self._scenario = {
            "source": "recorded simulation",
            "recorded_at": time.strftime("%Y-%m-%d"),
            "fault": {"kind": "coolant_degradation", "severity": 0.8},
            "variables": list(self.SCENARIO_VARS),
            "pre": {v: [float(x) for x in pre[v]] for v in self.SCENARIO_VARS},
            "predicted": {"variable": top.plan[0].var, "delta_pct": top.plan[0].delta_pct,
                          "risk_before": top.risk_before, "risk_after": top.risk_after.value},
            "baseline": {"variable": base["variable"], "delta_pct": base["delta_pct"],
                         "predicted_risk": base["predicted_risk"]},
            "branches": out,
            "threshold": self.cfg.threshold,
        }
        assert self._scenario is not None
        return self._scenario

    # ------------------------------------------------------------------------ extra analyses
    def apply_constraints(self, constraints: Constraints) -> dict[str, Any]:
        """Re-learn the graph and model with operator constraints; report accuracy before/after."""
        assert self.twin is not None
        before = score_graph(self.twin.graph)
        new = TwinModel.train(
            self.twin.data, constraints, DEFAULT_DISCOVERY,
            n_graph_boot=self.cfg.graph_bootstraps, n_scm_boot=self.cfg.scm_bootstraps,
            seed=self.cfg.history_seed,
        )
        after = score_graph(new.graph)
        self.twin = new
        self.train_graph = new.graph
        self.constraints = constraints
        self.live_graph = new.graph
        if self.dyn is not None:
            self.dyn.constraints = constraints
        return {"before": before.to_dict(), "after": after.to_dict(),
                "f1_gain": after.f1 - before.f1, "constraints": constraints.to_dict()}

    def experiments(self) -> list[dict[str, Any]]:
        """Smallest safe probe interventions that would resolve uncertain edges (active learning)."""
        assert self.live_graph is not None
        out: list[dict[str, Any]] = []
        for e in self.live_graph.cross_edges():
            if not 0.2 <= e.confidence < 0.7:
                continue
            spec = SPEC_BY_NAME.get(e.source)
            if spec is None or not spec.actionable:
                continue
            probe = 3.0
            expected = e.strength * probe
            out.append({
                "edge": e.to_dict(),
                "probe": {"var": e.source, "delta_pct": probe, "duration_steps": 3 * e.lag + 10},
                "watch": e.target,
                "why": f"{e.source} -> {e.target} (lag {e.lag}) is only {round(100 * e.confidence)}% stable",
                "expected_change_sd": round(expected, 3),
                "cost": round(probe * spec.cost_per_pct, 2),
                "safe": True,
            })
        return sorted(out, key=lambda x: x["cost"])[:6]

    def drift(self) -> dict[str, Any]:
        """Edges whose effect size changed since training (mechanism drift)."""
        assert self.live_graph is not None and self.train_graph is not None
        diff = diff_graphs(self.train_graph, self.live_graph, tolerance=0.1)
        changed = [
            {"old": a.to_dict(), "new": b.to_dict(), "delta": round(b.strength - a.strength, 3)}
            for a, b in diff.strengthened + diff.weakened
            if a.confidence >= 0.6
        ]
        return {
            "alert": bool(changed),
            "changed": sorted(changed, key=lambda c: -abs(float(str(c["delta"]))))[:8],
            "appeared": [e.to_dict() for e in diff.added if e.confidence >= 0.6][:8],
            "vanished": [e.to_dict() for e in diff.removed if e.confidence >= 0.6][:8],
        }

    def _baseline_view(self, current: pd.Series, hist: np.ndarray) -> dict[str, Any]:
        """The SHAP baseline's recommendation for the current state, with its predicted effect."""
        assert self.baseline is not None and self.background is not None and self.twin is not None
        rec = baseline_recommend(self.baseline, current, self.background)
        plan = (Intervention(rec.variable, rec.delta_pct),)
        predicted = float(self.twin.scm.risk(hist, [plan])[0])
        now = float(self.baseline.predict_proba(current.to_frame().T)[0])
        return {
            "variable": rec.variable,
            "label": SPEC_BY_NAME[rec.variable].label,
            "delta_pct": rec.delta_pct,
            "top_feature": rec.top_feature,
            "importance": rec.importance[:8],
            "local_shap": dict(sorted(rec.local_shap.items(), key=lambda kv: -abs(kv[1]))[:8]),
            "rationale": rec.rationale,
            "predicted_risk": predicted,
            "failure_probability_now": now,
            "model_auc": self.baseline.metrics.get("auc"),
        }

    # ------------------------------------------------------------------------ verification
    def verify_actions(self, actions: list[Action], n_rollouts: int = 400) -> dict[str, Any]:
        """Apply ``actions`` to forks of the live machine and measure the true outcome."""
        assert self.sim is not None
        with self.lock:
            out = verify(self.sim, actions, n_rollouts=n_rollouts)
        return {
            "failure_probability": out.failure_probability,
            "failure_rate": out.failure_rate,
            "cost": out.cost,
            "final_state": out.final_state,
        }

    def verify_incident(self, rec_id: str | None, apply: bool = False) -> dict[str, Any]:
        """Verify no action / SHAP baseline / CausalTwin fix in the true simulator."""
        inc = self.incident
        if inc is None or not inc.result.recommendations:
            raise LookupError("no active incident with recommendations")
        rec = inc.rec(rec_id) if rec_id else inc.result.recommendations[0]
        if rec is None:
            raise LookupError(f"unknown recommendation {rec_id!r}")
        decision = rec.safety.decision.value if rec.safety is not None else "APPROVED"
        if decision == "REJECTED" or (apply and not rec.executable):
            why = "; ".join(rec.safety.reasons) if rec.safety is not None else ""
            raise LookupError(f"{rec.rec_id} is {decision} by the Safety Guardian and cannot be applied: {why}")
        causal = [Action(iv.var, iv.delta_pct) for iv in rec.plan]
        b = inc.baseline
        base = [Action(str(b["variable"]), float(b["delta_pct"]))]
        none = self.verify_actions([])
        out_c = self.verify_actions(causal)
        out_b = self.verify_actions(base)
        verified = {
            "rec_id": rec.rec_id,
            "no_action": none,
            "causaltwin": {"actions": [a.__dict__ for a in causal], **out_c},
            "baseline": {"actions": [a.__dict__ for a in base], **out_b},
            "threshold": self.cfg.threshold,
            "causaltwin_prevented": out_c["failure_probability"] < self.cfg.threshold,
            "baseline_prevented": out_b["failure_probability"] < self.cfg.threshold,
        }
        self.registry.record(OutcomeRecord(
            rec.rec_id, rec.to_dict()["label"], rec.risk_after.value, rec.risk_after.low,
            rec.risk_after.high, float(out_c["failure_probability"]), inc.detected_t,
        ))
        verified["impact"] = compare_impact(
            none["failure_probability"], out_c["failure_probability"], out_c["cost"],
            out_b["failure_probability"], out_b["cost"], self.cfg.cost_model,
        )
        inc.verified = verified
        self.remember(verified)
        if apply and self.sim is not None:
            with self.lock:
                for a in causal:
                    self.sim.apply_intervention(a.var, a.delta_pct)
            verified["applied"] = True
        return verified

    # ------------------------------------------------------------------------ views
    def graph_view(self, source: str = "live") -> dict[str, Any]:
        """Nodes (with latest values) and edges of the requested graph."""
        graph = self.live_graph if source == "live" else self.train_graph
        assert graph is not None
        latest = self.rows[-1] if self.rows else {}
        nodes = [
            {
                "id": v.name, "label": v.label, "unit": v.unit, "actionable": v.actionable,
                "value": latest.get(v.name), "nominal": v.nominal, "safe_range": v.safe_range,
                "cost_per_pct": v.cost_per_pct,
                "confounder": v.is_confounder,
            }
            for v in VARIABLES
            if v.name in graph.nodes
        ]
        score = score_graph(graph) if self.sim is not None else None
        return {
            "source": source,
            "method": graph.method,
            "n_samples": graph.n_samples,
            "nodes": nodes,
            "edges": [e.to_dict() for e in graph.cross_edges()],
            "accuracy": None if score is None else score.to_dict(),
        }

    def truth_view(self) -> dict[str, Any]:
        """The ground-truth DAG (simulator only)."""
        return ground_truth()

    def status_view(self) -> dict[str, Any]:
        """Lightweight state for the header and the WebSocket hello."""
        return {
            "machine": self.machine_id,
            "status": self.status,
            "ready": self.ready,
            "running": self.running,
            "speed": self.speed,
            "t": int(self.rows[-1]["t"]) if self.rows else 0,
            "risk": self._recent_risk() if self.rows else 0.0,
            "faults": self.faults,
            "incident": None if self.incident is None else self.incident.id,
            "step_seconds": STEP_SECONDS,
            "horizon": HORIZON_STEPS,
            "threshold": self.cfg.threshold,
            "llm": {"available": self.llm.available, "note": self.llm.error},
            "fault_kinds": {k: v.description for k, v in FAULT_KINDS.items()},
            "actionable": list(ACTIONABLE),
        }

    def recent_frames(self, n: int = 200) -> list[dict[str, Any]]:
        """The last ``n`` observed rows (for charts after a page reload)."""
        with self.lock:
            return [{"t": r["t"], "values": {k: v for k, v in r.items() if k != "t"}}
                    for r in list(self.rows)[-n:]]

    # ------------------------------------------------------------------------ commands
    def inject_fault(self, kind: str, severity: float) -> dict[str, Any]:
        """Break the live machine now."""
        assert self.sim is not None
        if kind not in FAULT_KINDS:
            raise ValueError(f"unknown fault kind {kind!r}")
        with self.lock:
            fault = self.sim.inject_fault(kind, None, severity)
            t = int(self.rows[-1]["t"]) if self.rows else 0
        info = {"kind": kind, "severity": severity, "t": t, "start_t": fault.start_t}
        self.faults.append(info)
        self.incident = None
        self._calm_steps = 0
        return info

    def reset(self, seed: int | None = None) -> None:
        """Replace the live machine by a fresh healthy one."""
        self._start_machine(seed)

    # ------------------------------------------------------------------------ events
    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        """Register a WebSocket client."""
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=400)
        self.subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        """Drop a WebSocket client."""
        self.subscribers.discard(queue)

    def publish(self, event: dict[str, Any]) -> None:
        """Broadcast ``event`` to every subscriber (slow clients drop frames, never block)."""
        payload = jsonable(event)
        for queue in list(self.subscribers):
            if queue.full():
                with_suppress_get(queue)
            queue.put_nowait(payload)

    async def _loop(self) -> None:
        tick = 0.25
        carry = 0.0
        while self.running:
            started = time.perf_counter()
            carry += self.speed * tick
            n = int(carry)
            carry -= n
            watched = bool(self.subscribers) or not self.cfg.pause_without_viewers
            held = self.cfg.hold_during_analysis and self._analysing
            if n > 0 and self.sim is not None and watched and not held:
                events = await asyncio.to_thread(self.advance, n)
                for ev in events:
                    self.publish(ev)
                    if ev["type"] == "fault_detected":
                        self._analysis_task = asyncio.create_task(self._analyse_and_publish())
            await asyncio.sleep(max(0.0, tick - (time.perf_counter() - started)))

    async def _analyse_and_publish(self) -> None:
        try:
            incident = await asyncio.to_thread(self.analyse)
        finally:
            self._analysing = False
        self.incident = incident
        self.publish({"type": "root_cause_found", "t": incident.detected_t, "incident": incident.id,
                      "postmortem": incident.postmortem.to_dict()})
        self.publish({"type": "recommendation_updated", "t": incident.detected_t,
                      "incident": incident.id, "result": incident.result.to_dict(),
                      "explanations": incident.explanations, "baseline": incident.baseline,
                      "timing": incident.timing, "integrity": incident.integrity})

    def start(self, speed: float | None = None) -> None:
        """Start the live stream (idempotent)."""
        if speed is not None:
            self.speed = float(max(0.5, min(speed, 60.0)))
        if self.running:
            return
        self.running = True
        self.loop = asyncio.get_running_loop()
        self._task = asyncio.create_task(self._loop())
        self.publish({"type": "status", **self.status_view()})

    def stop(self) -> None:
        """Pause the live stream."""
        self.running = False
        self.publish({"type": "status", **self.status_view()})


def with_suppress_get(queue: asyncio.Queue[dict[str, Any]]) -> None:
    """Discard the oldest queued event."""
    with contextlib.suppress(asyncio.QueueEmpty):
        queue.get_nowait()

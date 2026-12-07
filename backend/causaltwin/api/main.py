"""FastAPI application: REST endpoints + a WebSocket stream for the CausalTwin dashboard.

Run: ``uvicorn causaltwin.api.main:app --reload`` (from ``backend/``). The twin trains on startup
(cached on disk afterwards); until it is ready the model endpoints answer ``503``.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import re
import threading
from collections.abc import AsyncIterator
from dataclasses import asdict
from pathlib import Path
from typing import Any

from fastapi import (
    Depends,
    FastAPI,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from causaltwin.api.config import Config, load_config
from causaltwin.api.report import build_incident_pdf
from causaltwin.api.service import TwinService, jsonable
from causaltwin.discovery.constraints import Constraints
from causaltwin.discovery.data import prepare
from causaltwin.discovery.ensemble import run_discovery
from causaltwin.evaluation.verify import Action
from causaltwin.explain.llm import explain
from causaltwin.hierarchy import LIVE_MACHINE, LIVE_MACHINES, LIVE_SEEDS, build_hierarchy
from causaltwin.ingestion import TimeSeriesStore, align, numeric_columns, read_table
from causaltwin.safety import DEFAULT_LIMITS, SafetyLimits
from causaltwin.scm.model import Intervention
from causaltwin.simulator.spec import ACTIONABLE, SPEC_BY_NAME


# ------------------------------------------------------------------------------- schemas
class ActionIn(BaseModel):
    """One change: ``var`` by ``delta_pct`` percent (optionally delayed)."""

    var: str
    delta_pct: float = Field(ge=-50, le=50)
    delay: int = Field(default=0, ge=0, le=200)


class LabExperimentIn(BaseModel):
    """One candidate experiment."""

    var: str
    delta_pct: float = Field(ge=-50, le=50)


class LabIn(BaseModel):
    """``POST /lab/analyse`` body; every field is optional (defaults come from ``/lab/config``)."""

    hypotheses: list[str] | None = None
    observed: list[str] | None = None
    experiments: list[LabExperimentIn] | None = None


class LabRunIn(BaseModel):
    """``POST /lab/run`` body."""

    analysis_id: str
    experiment: str


class MultiverseIn(BaseModel):
    """``POST /multiverse`` body; everything optional (defaults: the two recommended fixes)."""

    t_branch: int | None = None
    interventions: list[LabExperimentIn] | None = None
    horizon: int = Field(default=10, ge=0, le=60)


class WhatIfIn(BaseModel):
    """``POST /whatif`` body: a single action or a list of actions."""

    var: str | None = None
    delta_pct: float | None = Field(default=None, ge=-50, le=50)
    value: float | None = Field(default=None, description="absolute do(X = value) instead of a %")
    actions: list[ActionIn] | None = None
    horizon: int = Field(default=50, ge=5, le=200)


class StartIn(BaseModel):
    """``POST /simulate/start`` body."""

    speed: float | None = Field(default=None, ge=0.5, le=60)
    reset: bool = False
    seed: int | None = None


class FaultIn(BaseModel):
    """``POST /simulate/fault`` body."""

    kind: str = "coolant_degradation"
    severity: float = Field(default=0.8, ge=0.1, le=1.0)


class SensorFaultIn(BaseModel):
    """``POST /simulate/sensor-fault`` body: make one sensor report wrongly (physics unchanged)."""

    var: str = "coolant_pressure"
    kind: str = "offset"
    magnitude: float = Field(default=0.25, ge=0.05, le=1.0)


class HypothesisIn(BaseModel):
    """``POST /hypothesis`` body: either ``text`` or ``source`` + ``target``."""

    text: str | None = Field(default=None, max_length=200)
    source: str | None = None
    target: str | None = None
    max_lag: int = Field(default=5, ge=1, le=10)


class HypothesisExperimentIn(BaseModel):
    """``POST /hypothesis/experiment`` body."""

    source: str
    target: str
    delta_pct: float = Field(ge=-20, le=20)


class HypothesisAcceptIn(BaseModel):
    """``POST /hypothesis/accept`` body."""

    source: str
    target: str
    lag: int = Field(ge=1, le=5)


class VerifyIn(BaseModel):
    """``POST /verify`` body."""

    rec_id: str | None = None
    apply: bool = False
    actions: list[ActionIn] | None = None


class ConstraintIn(BaseModel):
    """One operator constraint on an edge (``lag=None`` forbids every lag)."""

    source: str
    target: str
    lag: int | None = None


class ConstraintsIn(BaseModel):
    """``POST /constraints`` body."""

    forbidden: list[ConstraintIn] = []
    required: list[ConstraintIn] = []


class AskIn(BaseModel):
    """``POST /ask`` body."""

    question: str = Field(min_length=3, max_length=300)
    #: the previous answer's ``context`` (intent, variable, delta_pct, machine) so a follow-up can be understood
    context: dict[str, Any] | None = None


# --------------------------------------------------------------------------------- app
MAX_UPLOAD_BYTES = 20_000_000


def create_app(
    config: Config | None = None, service: TwinService | None = None, train: bool = True
) -> FastAPI:
    """Build the application. ``train=False`` skips background training (used by tests)."""
    cfg = config or load_config()
    svc = service or TwinService(cfg)

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.service = svc
        task: asyncio.Task[None] | None = None
        if train:

            async def boot() -> None:
                if not svc.ready:  # a serverless host loads the model before the app starts
                    await asyncio.to_thread(svc.train)
                    svc.publish({"type": "model_ready", **svc.status_view()})
                svc.start()

            task = asyncio.create_task(boot())
        yield
        for m in machines.values():
            m.running = False
        if task is not None and not task.done():
            task.cancel()

    app = FastAPI(
        title="CausalTwin API",
        version="0.1.0",
        description="Causal digital twin: discover why a system fails and recommend the smallest fix.",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware, allow_origins=cfg.cors_origins, allow_methods=["*"], allow_headers=["*"]
    )
    app.state.service = svc
    machines: dict[str, TwinService] = {LIVE_MACHINE: svc}
    app.state.machines = machines

    spawning = threading.Lock()

    def machine_of(name: str | None) -> TwinService:
        """Runtime for ``?machine=``; the primary machine when omitted. Never silently falls back."""
        if name is None or name == LIVE_MACHINE:
            return svc
        if name in machines:
            return machines[name]
        if name in LIVE_MACHINES and cfg.autostart_machines and svc.ready:
            # several server instances may run: create the machine on the one that got the request
            with spawning:
                if name not in machines:
                    machines[name] = svc.spawn_machine(name, LIVE_SEEDS[name])
            return machines[name]
        if name in LIVE_MACHINES:
            raise HTTPException(409, f"machine {name} is not started; POST /machines/{name}/start first")
        raise HTTPException(404, f"unknown machine {name!r}")

    def get_service(request: Request) -> TwinService:
        # /fleet is line-wide and already uses ``machine`` for the simulated machine it perturbs
        if request.url.path == "/fleet":
            return svc
        return machine_of(request.query_params.get("machine"))

    def ready(s: TwinService = Depends(get_service)) -> TwinService:
        if not s.ready:
            raise HTTPException(503, f"model is {s.status}; try again shortly")
        return s

    def admin() -> None:
        if cfg.lock_admin:
            raise HTTPException(403, "This action is disabled on the public demo. Run CausalTwin locally to use it.")

    locked = [Depends(admin)]

    # ---- health / status
    @app.get("/health")
    def health(s: TwinService = Depends(get_service)) -> dict[str, Any]:
        return {"ok": True, "status": s.status, "ready": s.ready}

    @app.get("/ready")
    def readiness(s: TwinService = Depends(ready)) -> dict[str, Any]:
        """``200`` once the model is trained and the simulator exists, ``503`` until then."""
        return {"ready": True, "status": s.status, "machine": s.machine_id}

    @app.get("/status")
    def status(s: TwinService = Depends(get_service)) -> dict[str, Any]:
        return jsonable(s.status_view())  # type: ignore[no-any-return]

    @app.get("/frames")
    def frames(n: int = Query(200, ge=1, le=2000), s: TwinService = Depends(ready)) -> dict[str, Any]:
        return jsonable({"frames": s.recent_frames(n)})  # type: ignore[no-any-return]

    # ---- ingestion
    @app.post("/ingest", dependencies=locked)
    async def ingest(
        file: UploadFile = File(...),
        events: UploadFile | None = File(None),
        rate: str = "1min",
        name: str = "uploaded",
        s: TwinService = Depends(get_service),
    ) -> dict[str, Any]:
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", name):
            raise HTTPException(422, "name must be a letter or underscore followed by letters, digits or underscores (max 64)")
        raw = await file.read(MAX_UPLOAD_BYTES + 1)
        extra = await events.read(MAX_UPLOAD_BYTES + 1) if events else b""
        if max(len(raw), len(extra)) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, f"upload exceeds {MAX_UPLOAD_BYTES // 1_000_000} MB per file")
        try:
            series = read_table(raw, file.filename or "upload.csv")
            ev = read_table(extra, events.filename or "events.csv") if events else None
        except Exception as exc:
            raise HTTPException(400, f"could not read upload: {exc}") from exc
        grid = align(series, ev, rate)
        cols = numeric_columns(grid)
        if len(grid) < 200 or len(cols) < 3:
            raise HTTPException(422, "need at least 200 rows and 3 numeric, non-constant columns")
        store = TimeSeriesStore(s.cfg.path(s.cfg.data_dir) / "causaltwin.duckdb")
        try:
            rows = store.write(name, grid[cols])
        finally:
            store.close()
        data = prepare(grid[cols])
        result = await asyncio.to_thread(run_discovery, data, ("own_pc",), 5, 20)
        graph = result.ensemble
        s.uploaded = {
            "name": name, "rows": rows, "columns": cols,
            "graph": {"source": "uploaded", "method": graph.method, "n_samples": graph.n_samples,
                      "nodes": [{"id": c, "label": c, "unit": "", "actionable": False} for c in cols],
                      "edges": [e.to_dict() for e in graph.cross_edges()], "accuracy": None},
        }
        return jsonable({"rows": rows, "columns": cols, "n_edges": len(graph.cross_edges())})  # type: ignore[no-any-return]

    # ---- simulator control
    @app.post("/simulate/start")
    async def simulate_start(body: StartIn | None = None, s: TwinService = Depends(ready)) -> dict[str, Any]:
        body = body or StartIn()
        if body.reset:
            await asyncio.to_thread(s.reset, body.seed)
        s.start(body.speed)
        return jsonable(s.status_view())  # type: ignore[no-any-return]

    @app.post("/simulate/stop")
    def simulate_stop(s: TwinService = Depends(ready)) -> dict[str, Any]:
        s.stop()
        return jsonable(s.status_view())  # type: ignore[no-any-return]

    @app.post("/simulate/reset")
    async def simulate_reset(body: StartIn | None = None, s: TwinService = Depends(ready)) -> dict[str, Any]:
        await asyncio.to_thread(s.reset, body.seed if body else None)
        s.publish({"type": "reset", **s.status_view()})
        return jsonable(s.status_view())  # type: ignore[no-any-return]

    @app.post("/simulate/fault")
    def simulate_fault(body: FaultIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        try:
            info = s.inject_fault(body.kind, body.severity)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        s.publish({"type": "fault_injected", **info})
        return jsonable(info)  # type: ignore[no-any-return]

    @app.post("/simulate/sensor-fault")
    def simulate_sensor_fault(body: SensorFaultIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        try:
            info = s.inject_sensor_fault(body.var, body.kind, body.magnitude)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        s.publish({"type": "sensor_fault_injected", **info})
        return jsonable(info)  # type: ignore[no-any-return]

    @app.get("/integrity")
    def integrity(s: TwinService = Depends(ready)) -> dict[str, Any]:
        """Sensor Truth Check: per-sensor integrity, classification and inferred value."""
        return jsonable(s.integrity())  # type: ignore[no-any-return]

    # ---- machines (independent simulated runtimes sharing the primary's trained model)
    def machine_row(mid: str) -> dict[str, Any]:
        m = machines.get(mid)
        return {"id": mid, "started": m is not None, "running": bool(m and m.running),
                "status": m.status if m else "not started", "primary": mid == LIVE_MACHINE,
                "data_source": "live_simulator",
                "t": int(m.rows[-1]["t"]) if m and m.rows else 0,
                "risk": m._recent_risk() if m and m.rows else None,
                "incident": m.incident.id if m and m.incident else None,
                "faults": [f.get("kind") for f in m.faults] if m else []}

    @app.get("/machines")
    def list_machines() -> dict[str, Any]:
        """Which live-simulator machines exist and whether each runs. Others start on demand."""
        return jsonable({"machines": [machine_row(m) for m in LIVE_MACHINES]})  # type: ignore[no-any-return]

    @app.post("/machines/{machine_id}/start")
    async def start_machine(machine_id: str) -> dict[str, Any]:
        """Create (if needed) and start one machine's simulator stream. Idempotent."""
        if machine_id not in LIVE_MACHINES:
            raise HTTPException(404, f"unknown machine {machine_id!r}")
        if not svc.ready:
            raise HTTPException(503, f"model is {svc.status}; try again shortly")
        if machine_id not in machines:
            machines[machine_id] = await asyncio.to_thread(svc.spawn_machine, machine_id, LIVE_SEEDS[machine_id])
        machines[machine_id].start()
        return jsonable(machine_row(machine_id))  # type: ignore[no-any-return]

    @app.post("/machines/{machine_id}/stop")
    def stop_machine(machine_id: str) -> dict[str, Any]:
        """Pause one started machine's stream (its state is kept)."""
        if machine_id not in LIVE_MACHINES:
            raise HTTPException(404, f"unknown machine {machine_id!r}")
        if machine_id not in machines:
            raise HTTPException(409, f"machine {machine_id} is not started")
        machines[machine_id].stop()
        return jsonable(machine_row(machine_id))  # type: ignore[no-any-return]

    # ---- asset hierarchy (static description; adds no telemetry)
    @app.get("/hierarchy")
    def hierarchy_tree() -> dict[str, Any]:
        """Factory → Zone → Machine → Component → Sensor, with each machine's data source stated."""
        return build_hierarchy().to_dict()

    @app.get("/hierarchy/machines/{machine_id}")
    def hierarchy_machine(machine_id: str) -> dict[str, Any]:
        """One machine with its zone; 404 for ids that are not in the registry."""
        tree = build_hierarchy()
        m = tree.machine(machine_id)
        z = tree.zone_of(machine_id)
        if m is None or z is None:
            raise HTTPException(404, f"unknown machine {machine_id!r}")
        return {"factory": tree.id, "zone": z.id, "machine": asdict(m)}

    # ---- fleet causal diff
    @app.get("/fleet")
    async def fleet(
        machine: str = "M-3",
        source: str = "vibration",
        target: str = "acoustic_noise",
        gain: float = Query(2.0, ge=0.0, le=4.0),
        s: TwinService = Depends(ready),
    ) -> dict[str, Any]:
        """Edge-by-machine deviation matrix for a simulated fleet (``gain=1`` means all healthy)."""
        try:
            out = await asyncio.to_thread(s.fleet, machine, source, target, gain)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return jsonable(out)  # type: ignore[no-any-return]

    # ---- hypothesis court
    @app.post("/hypothesis")
    async def hypothesis(body: HypothesisIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        try:
            out = await asyncio.to_thread(s.judge_hypothesis, body.text, body.source, body.target, body.max_lag)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return jsonable(out)  # type: ignore[no-any-return]

    @app.post("/hypothesis/experiment")
    async def hypothesis_experiment(body: HypothesisExperimentIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        try:
            out = await asyncio.to_thread(s.hypothesis_experiment, body.source, body.target, body.delta_pct)
        except LookupError as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return jsonable(out)  # type: ignore[no-any-return]

    @app.post("/hypothesis/accept", dependencies=locked)
    async def hypothesis_accept(body: HypothesisAcceptIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        try:
            out = await asyncio.to_thread(s.accept_hypothesis, body.source, body.target, body.lag)
        except LookupError as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return jsonable(out)  # type: ignore[no-any-return]

    # ---- failure memory
    @app.get("/fingerprints")
    def fingerprints(s: TwinService = Depends(ready)) -> dict[str, Any]:
        return jsonable(s.fingerprint_library())  # type: ignore[no-any-return]

    @app.get("/fingerprints/match")
    def fingerprints_match(s: TwinService = Depends(ready)) -> dict[str, Any]:
        return jsonable(s.fingerprint_match())  # type: ignore[no-any-return]

    @app.get("/fingerprints/{entry_id}")
    def fingerprint_one(entry_id: str, s: TwinService = Depends(ready)) -> dict[str, Any]:
        try:
            return jsonable(s.fingerprint_entry(entry_id))  # type: ignore[no-any-return]
        except KeyError as exc:
            raise HTTPException(404, f"unknown incident {entry_id!r}") from exc

    # ---- graph
    @app.get("/graph")
    def graph(source: str = Query("live", pattern="^(live|trained|uploaded)$"),
              s: TwinService = Depends(get_service)) -> dict[str, Any]:
        if source == "uploaded":
            if s.uploaded is None:
                raise HTTPException(404, "nothing uploaded yet; POST /ingest first")
            return jsonable(s.uploaded["graph"])  # type: ignore[no-any-return]
        if not s.ready:
            raise HTTPException(503, f"model is {s.status}; try again shortly")
        return jsonable(s.graph_view(source))  # type: ignore[no-any-return]

    @app.get("/graph/truth")
    def graph_truth(s: TwinService = Depends(get_service)) -> dict[str, Any]:
        return jsonable(s.truth_view())  # type: ignore[no-any-return]

    @app.get("/graph/history")
    def graph_history(s: TwinService = Depends(ready)) -> dict[str, Any]:
        return jsonable({"snapshots": s.graph_log})  # type: ignore[no-any-return]

    # ---- what-if / recommend / baseline / verify / explain
    @app.post("/whatif")
    async def whatif(body: WhatIfIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        assert s.twin is not None
        hist = s.history()
        if body.actions:
            plan = tuple(Intervention(a.var, a.delta_pct, a.delay) for a in body.actions)
        elif body.var is not None and (body.delta_pct is not None or body.value is not None):
            delta = (
                body.delta_pct if body.delta_pct is not None
                else s.twin.scm.delta_for_value(hist, body.var, float(body.value or 0))
            )
            plan = (Intervention(body.var, float(delta)),)
        else:
            raise HTTPException(422, "give var + delta_pct (or value), or a list of actions")
        for iv in plan:
            if iv.var not in s.twin.names:
                raise HTTPException(422, f"unknown variable {iv.var!r}")
        result = await asyncio.to_thread(s.twin.whatif, hist, plan, body.horizon)
        return jsonable(result.to_dict())  # type: ignore[no-any-return]

    @app.get("/recommend")
    async def recommend(
        threshold: float | None = Query(None, ge=0.01, le=0.95),
        top_k: int | None = Query(None, ge=1, le=6),
        mode: str = Query("standard", pattern="^(standard|robust)$"),
        s: TwinService = Depends(ready),
    ) -> dict[str, Any]:
        if mode == "robust":
            try:
                return jsonable(await asyncio.to_thread(s.robust, threshold))  # type: ignore[no-any-return]
            except ValueError as exc:
                raise HTTPException(409, str(exc)) from exc
        inc = s.incident
        custom = (threshold is not None and threshold != s.cfg.threshold) or (
            top_k is not None and top_k != s.cfg.top_k
        )
        if inc is None or custom:
            inc = await asyncio.to_thread(s.analyse, threshold, top_k, False)
        return jsonable({  # type: ignore[no-any-return]
            "incident": s.incident.id if s.incident else None,
            "result": inc.result.to_dict(),
            "explanations": inc.explanations,
            "baseline": inc.baseline,
            "postmortem": inc.postmortem.to_dict(),
            "timing": inc.timing,
        })

    @app.get("/baseline")
    async def baseline(s: TwinService = Depends(ready)) -> dict[str, Any]:
        return jsonable(await asyncio.to_thread(s.baseline_now))  # type: ignore[no-any-return]

    @app.post("/verify")
    async def verify_endpoint(body: VerifyIn | None = None, s: TwinService = Depends(ready)) -> dict[str, Any]:
        body = body or VerifyIn()
        try:
            if body.actions:
                actions = [Action(a.var, a.delta_pct) for a in body.actions]
                none = await asyncio.to_thread(s.verify_actions, [])
                out = await asyncio.to_thread(s.verify_actions, actions)
                return jsonable({"no_action": none, "custom": out})  # type: ignore[no-any-return]
            verified = await asyncio.to_thread(s.verify_incident, body.rec_id, body.apply)
        except LookupError as exc:
            raise HTTPException(409, str(exc)) from exc
        s.publish({"type": "verification_result", **verified})
        return jsonable(verified)  # type: ignore[no-any-return]

    @app.get("/scenarios/demo")
    async def scenario_demo(s: TwinService = Depends(ready)) -> dict[str, Any]:
        """Recorded simulation (fault, SHAP fix, causal fix) used by the landing page."""
        return jsonable(await asyncio.to_thread(s.recorded_scenario))  # type: ignore[no-any-return]

    @app.get("/explain/{rec_id}")
    async def explain_endpoint(rec_id: str, s: TwinService = Depends(ready)) -> dict[str, Any]:
        inc = s.incident
        if inc is None or rec_id not in inc.explanations:
            raise HTTPException(404, f"no recommendation {rec_id!r}; call /recommend first")
        text = await asyncio.to_thread(explain, inc.facts[rec_id], s.llm)
        inc.explanations[rec_id] = text.to_dict()
        return jsonable({"rec_id": rec_id, "facts": inc.facts[rec_id], **text.to_dict()})  # type: ignore[no-any-return]

    # ---- extended features
    @app.get("/postmortem/{event_id}")
    def postmortem(event_id: str, s: TwinService = Depends(ready)) -> dict[str, Any]:
        inc = s.incident
        if inc is None or event_id not in (inc.id, "latest"):
            raise HTTPException(404, f"no incident {event_id!r}")
        return jsonable(s.incident_view(inc))  # type: ignore[no-any-return]

    @app.get("/timing")
    async def timing(
        var: str | None = None, direction: int = Query(1), s: TwinService = Depends(ready)
    ) -> dict[str, Any]:
        assert s.twin is not None
        chosen = var
        if chosen is None and s.incident and s.incident.result.recommendations:
            first = s.incident.result.recommendations[0].plan[0]
            chosen, direction = first.var, 1 if first.delta_pct > 0 else -1
        chosen = chosen or "coolant_pressure"
        if chosen not in ACTIONABLE:
            raise HTTPException(422, f"{chosen!r} is not an actionable variable")
        res = await asyncio.to_thread(
            s.twin.timing, s.history(), chosen, 1 if direction >= 0 else -1, s.cfg.threshold
        )
        return jsonable(res.to_dict())  # type: ignore[no-any-return]

    @app.post("/constraints", dependencies=locked)
    async def constraints(body: ConstraintsIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        for c in [*body.forbidden, *body.required]:
            if c.source not in SPEC_BY_NAME or c.target not in SPEC_BY_NAME:
                raise HTTPException(422, f"unknown variable in {c.source!r} -> {c.target!r}")
        if any(c.lag is None for c in body.required):
            raise HTTPException(422, "required edges need a concrete lag")
        cons = Constraints.from_dict(body.model_dump())
        return jsonable(await asyncio.to_thread(s.apply_constraints, cons))  # type: ignore[no-any-return]

    @app.get("/safety/limits")
    def safety_limits(s: TwinService = Depends(ready)) -> dict[str, Any]:
        return {"limits": s.limits.to_dict(), "defaults": DEFAULT_LIMITS.to_dict()}

    @app.post("/safety/limits", dependencies=locked)
    async def set_safety_limits(body: dict[str, float], s: TwinService = Depends(ready)) -> dict[str, Any]:
        """Change operating limits (partial update) and re-run the analysis with them."""
        try:
            s.limits = SafetyLimits.from_dict({**s.limits.to_dict(), **body})
        except (ValueError, TypeError) as exc:
            raise HTTPException(422, str(exc)) from exc
        if s.incident is not None:
            await asyncio.to_thread(s.refresh_incident)
        return {"limits": s.limits.to_dict()}

    @app.get("/uncertainty")
    def uncertainty(graph: str = Query("live", pattern="^(live|trained)$"), s: TwinService = Depends(ready)) -> dict[str, Any]:
        return jsonable(s.uncertainty(graph))  # type: ignore[no-any-return]

    @app.get("/model/versions")
    def model_versions(s: TwinService = Depends(ready)) -> dict[str, Any]:
        return jsonable(s.model_state())  # type: ignore[no-any-return]

    @app.post("/model/refit", dependencies=locked)
    async def model_refit(force: bool = False, s: TwinService = Depends(ready)) -> dict[str, Any]:
        """Refit the structural model; only happens when drift is suspected and the refit validates."""
        return jsonable(await asyncio.to_thread(s.refit_model, force))  # type: ignore[no-any-return]

    @app.get("/timemachine")
    async def timemachine(t: int | None = None, s: TwinService = Depends(ready)) -> dict[str, Any]:
        try:
            return jsonable(await asyncio.to_thread(s.timemachine, t))  # type: ignore[no-any-return]
        except LookupError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.get("/preventability/{event_id}")
    async def preventability(event_id: str, s: TwinService = Depends(ready)) -> dict[str, Any]:
        """Point of no return: the last moment a safe fix still prevented (or will prevent) the failure."""
        try:
            return jsonable(await asyncio.to_thread(s.preventability, event_id))  # type: ignore[no-any-return]
        except KeyError as exc:
            raise HTTPException(404, f"unknown event {event_id}") from exc
        except (LookupError, ValueError) as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.post("/multiverse")
    async def multiverse(body: MultiverseIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        """Counterfactual branches of the recorded incident (model-based, labelled as such)."""
        try:
            ivs = [(e.var, e.delta_pct) for e in body.interventions] if body.interventions else None
            return jsonable(await asyncio.to_thread(s.multiverse, body.t_branch, ivs, body.horizon))  # type: ignore[no-any-return]
        except (LookupError, ValueError) as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.get("/lab/config")
    def lab_config(s: TwinService = Depends(ready)) -> dict[str, Any]:
        return s.lab_config()

    @app.post("/lab/analyse")
    async def lab_analyse(body: LabIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        """Which experiment can separate the competing hypotheses? (simulated, not real-world evidence)"""
        try:
            exps = [(e.var, e.delta_pct) for e in body.experiments] if body.experiments else None
            return jsonable(await asyncio.to_thread(s.lab_analyse, body.hypotheses, body.observed, exps))  # type: ignore[no-any-return]
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        except LookupError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.post("/lab/run")
    async def lab_run(body: LabRunIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        """Execute one analysed experiment on a fork of the simulated machine."""
        try:
            return jsonable(await asyncio.to_thread(s.lab_run, body.analysis_id, body.experiment))  # type: ignore[no-any-return]
        except PermissionError as exc:
            raise HTTPException(409, str(exc)) from exc
        except LookupError as exc:
            raise HTTPException(404, str(exc)) from exc

    @app.get("/experiments")
    def experiments(s: TwinService = Depends(ready)) -> dict[str, Any]:
        return jsonable({"experiments": s.experiments()})  # type: ignore[no-any-return]

    @app.get("/diagnosis")
    async def diagnosis(llm: bool = True, s: TwinService = Depends(ready)) -> dict[str, Any]:
        """Evidence-grounded diagnosis; ``llm=false`` skips the local model."""
        return jsonable(await asyncio.to_thread(s.diagnosis, llm))  # type: ignore[no-any-return]

    @app.get("/drift")
    def drift(s: TwinService = Depends(ready)) -> dict[str, Any]:
        return jsonable(s.drift())  # type: ignore[no-any-return]

    @app.get("/impact")
    def impact(s: TwinService = Depends(ready)) -> dict[str, Any]:
        if s.incident is None:
            raise HTTPException(409, "no active incident")
        return jsonable(s.impact_view(s.incident))  # type: ignore[no-any-return]

    @app.get("/report/{event_id}.pdf")
    def report(event_id: str, s: TwinService = Depends(ready)) -> Response:
        inc = s.incident
        if inc is None or event_id not in (inc.id, "latest") or not inc.result.recommendations:
            raise HTTPException(404, f"no incident {event_id!r} with recommendations")
        pdf = build_incident_pdf(jsonable(s.incident_view(inc)))
        return Response(pdf, media_type="application/pdf",
                        headers={"Content-Disposition": f'inline; filename="{inc.id}.pdf"'})

    @app.post("/ask")
    async def ask(body: AskIn, s: TwinService = Depends(ready)) -> dict[str, Any]:
        peers = {m: machine_row(m) for m in LIVE_MACHINES}
        answer = await asyncio.to_thread(s.ask_question, body.question, body.context, peers)
        return jsonable(answer)  # type: ignore[no-any-return]

    # ---- metrics
    @app.get("/metrics")
    def metrics(s: TwinService = Depends(get_service)) -> dict[str, Any]:
        out: dict[str, Any] = {"llm_runtime": {"available": s.llm.available, "note": s.llm.error}}
        folder = s.cfg.path(s.cfg.metrics_dir)
        if folder.exists():
            for file in sorted(Path(folder).glob("*.json")):
                try:
                    out[file.stem] = json.loads(file.read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError):
                    continue
        if s.ready:
            view = s.graph_view("live")
            out["live_graph_accuracy"] = view["accuracy"]
        return jsonable(out)  # type: ignore[no-any-return]

    # ---- websocket
    @app.websocket("/ws/stream")
    async def stream(ws: WebSocket) -> None:
        await ws.accept()
        name = ws.query_params.get("machine")
        if cfg.autostart_machines and name in LIVE_MACHINES and name not in machines and svc.ready:
            await asyncio.to_thread(machine_of, name)
        target = machines.get(name or LIVE_MACHINE)
        if target is None:
            await ws.close(code=4404, reason=f"machine {name} is not started")
            return
        svc_ = target
        queue = svc_.subscribe()
        try:
            await ws.send_json({"type": "hello", **jsonable(svc_.status_view())})
            if svc_.ready:
                await ws.send_json(jsonable({"type": "snapshot", "frames": svc_.recent_frames(200),
                                             "graph": svc_.graph_view("live")}))
                if svc_.incident is not None:
                    inc = svc_.incident
                    await ws.send_json(jsonable({
                        "type": "recommendation_updated", "t": inc.detected_t,
                        "incident": inc.id, "result": inc.result.to_dict(),
                        "explanations": inc.explanations, "baseline": inc.baseline,
                        "timing": inc.timing, "integrity": inc.integrity}))
                    await ws.send_json(jsonable({"type": "root_cause_found", "t": inc.detected_t,
                                                 "incident": inc.id,
                                                 "postmortem": inc.postmortem.to_dict()}))

            async def pump() -> None:
                while True:
                    await ws.send_json(await queue.get())

            async def listen() -> None:
                while True:
                    await ws.receive_text()  # raises WebSocketDisconnect when the client leaves

            def retrieve(task: asyncio.Task[None]) -> None:
                # a client leaving can fail the sender and the receiver together: collect both errors
                if not task.cancelled():
                    task.exception()

            tasks = {asyncio.create_task(pump()), asyncio.create_task(listen())}
            for task in tasks:
                task.add_done_callback(retrieve)
            done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()
            for task in done:  # no further await: the server may cancel this handler once the client is gone
                task.result()
        except WebSocketDisconnect:
            pass
        finally:
            svc_.unsubscribe(queue)

    return app


app = create_app()

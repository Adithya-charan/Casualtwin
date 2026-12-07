"""Competition demo rehearsal: walks the 14-step story against a RUNNING backend and prints the real responses.

    python scripts/demo_rehearsal.py [--api http://localhost:8000] [--machine M-01]

It resets the simulator first (so it is repeatable), injects a simulated coolant fault, waits for the incident,
then calls the same endpoints the dashboard uses. Nothing is mocked; every figure printed is a backend response.
Use a backend whose simulator state you do not mind resetting. Exit code 1 if a step fails.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from typing import Any


class Api:
    def __init__(self, base: str, machine: str) -> None:
        self.base, self.machine = base.rstrip("/"), machine

    def call(self, path: str, body: dict[str, Any] | None = None, post: bool = False) -> Any:
        if self.machine != "M-01" and not path.startswith(("/machines", "/health")):
            path += ("&" if "?" in path else "?") + f"machine={self.machine}"
        data = json.dumps(body or {}).encode() if (body is not None or post) else None
        req = urllib.request.Request(self.base + path, data=data, headers={"content-type": "application/json"},
                                     method="POST" if data is not None else "GET")
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"{path} -> HTTP {e.code}: {e.read().decode()[:200]}") from e


def pct(x: float) -> str:
    return f"{100 * x:.0f}%"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default="http://localhost:8000")
    ap.add_argument("--severity", type=float, default=0.8, help="coolant fault severity 0.3-1.0")
    ap.add_argument("--machine", default="M-01", choices=["M-01", "M-02", "M-03"])
    args = ap.parse_args()
    api = Api(args.api, args.machine)
    step = 0
    failed: list[str] = []

    def show(title: str, text: str) -> None:
        nonlocal step
        step += 1
        print(f"\n[{step:2d}] {title}\n     {text}")

    def guard(title: str, fn: Any) -> Any:
        try:
            return fn()
        except Exception as exc:  # report and continue so the rest of the story still runs
            failed.append(title)
            show(title, f"FAILED: {exc}")
            return None

    print("CausalTwin demo rehearsal (all data is simulated)")
    for _ in range(60):  # 1. launch: wait for the twin to be trained
        try:
            if api.call("/health").get("ready"):
                break
        except (urllib.error.URLError, RuntimeError):
            pass
        time.sleep(3)
    else:
        print("backend not ready")
        return 1
    show("Launch", "backend ready (twin trained)")

    if args.machine != "M-01":
        api.call(f"/machines/{args.machine}/start", post=True)
    show("Open twin / select machine", f"machine {args.machine}: " + json.dumps(
        next((m for m in api.call("/machines")["machines"] if m["id"] == args.machine), {})))

    api.call("/simulate/reset", {})
    api.call("/simulate/start", {})
    fault = api.call("/simulate/fault", {"kind": "coolant_degradation", "severity": args.severity})
    show("Inject simulated fault", f"coolant_degradation, severity {args.severity}, starts at simulated step {fault.get('start_t')}")

    status: dict[str, Any] = {}
    for _ in range(40):
        status = api.call("/status")
        if status.get("incident"):
            break
        time.sleep(1)
    api.call("/simulate/stop", {})  # hold the simulation at the alarm so the story is told at the moment it matters
    show("Sensor changes", f"incident {status.get('incident')}, failure risk {pct(status.get('risk') or 0)} at step {status.get('t')} (simulation paused at the alarm)")

    rec: dict[str, Any] = guard("Causal diagnosis", lambda: api.call("/recommend")) or {}
    result = rec.get("result", {})
    recs = result.get("recommendations", [])
    top = recs[0] if recs else None
    if top:
        show("Causal diagnosis + recommendation",
             f"{top['label']}: risk {pct(top['risk_before'])} -> {pct(top['risk_after']['value'])} "
             f"(range {pct(top['risk_after']['low'])}-{pct(top['risk_after']['high'])}), cost {top['cost']}")
    else:
        show("Causal diagnosis", f"verdict {result.get('verdict')}: {result.get('message')}")

    graph = guard("Causal graph", lambda: api.call("/graph"))
    if graph:
        show("Causal graph", f"{len(graph['edges'])} edges ({graph['source']}, {graph['method']}), accuracy vs truth {graph.get('accuracy')}")

    if top:
        show("Safety Guardian", f"verdict {result.get('verdict')}; safe={top.get('safe')}; meets target={top.get('meets_threshold')}; "
             f"side effects outside range: {[s['var'] for s in top.get('side_effects', []) if s.get('outside_safe_range')] or 'none'}")
    base = guard("SHAP baseline", lambda: api.call("/baseline"))
    if base:
        show("SHAP baseline (for comparison)", f"recommends {base['label']} (top feature {base['top_feature']})")
    if top:
        w = guard("What-If", lambda: api.call("/whatif", {"var": top["actions"][0]["var"], "delta_pct": top["actions"][0]["delta_pct"]}))
        if w:
            show("What-If (Predicted, model)", f"{top['label']}: risk {pct(w['baseline_risk']['value'])} -> {pct(w['risk']['value'])}")
        v = guard("Verify in simulator", lambda: api.call("/verify", {"rec_id": top["rec_id"]}))
        if v:
            show("Verify (simulator fork, not the running machine)", json.dumps(v, default=str)[:260])

    prev = guard("Preventability", lambda: api.call("/preventability/live"))
    if prev:
        show("Preventability window", f"status {prev.get('status')}: {prev.get('message')}")
    mv = guard("Multiverse", lambda: api.call("/multiverse", {}))
    if mv:
        names = [b.get("label") for b in mv.get("branches", [])]
        show("Multiverse rewind (Counterfactual, model)", f"branch at step {mv['t_branch']}; branches: {names}")
    met = guard("Evaluation evidence", lambda: api.call("/metrics"))
    if met:
        show("Evaluation evidence", "result files: " + ", ".join(k for k in met if k != "llm_runtime"))

    api.call("/simulate/reset", {})
    print("\nSimulator reset: the rehearsal can be run again.")
    print(f"{'FAILED steps: ' + ', '.join(failed) if failed else 'All steps returned backend responses.'}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

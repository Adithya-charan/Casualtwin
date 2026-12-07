import { API_URL } from "./api";
import { labelOf } from "./format";
import { withMachine } from "./machine";
import type { StreamEvent } from "./types";
import { useGraphStore, useInterventionStore, useSimStore } from "../state/stores";

// API_URL may be absolute (local backend) or a same-origin path such as "/api".
const wsUrl = (): string =>
  new URL(API_URL + withMachine("/ws/stream"), window.location.href).href.replace(/^http/, "ws");

function handle(ev: StreamEvent): void {
  const sim = useSimStore.getState();
  const graph = useGraphStore.getState();
  const inter = useInterventionStore.getState();
  switch (ev.type) {
    case "hello": {
      const { type: _t, ...status } = ev;
      void _t;
      sim.setStatus(status);
      break;
    }
    case "snapshot":
      sim.replaceFrames(ev.frames);
      graph.setGraph(ev.graph);
      break;
    case "sensor_frame":
      sim.pushFrames(ev.frames, ev.risk);
      sim.setStatus({ t: ev.t, risk: ev.risk });
      break;
    case "fault_injected":
      sim.setFault(ev.kind);
      sim.addAlert({
        t: ev.t,
        level: "danger",
        persistent: true,
        message: `Fault injected: ${ev.kind.replaceAll("_", " ")} (severity ${Math.round(ev.severity * 100)}%)`,
      });
      inter.clearIncident();
      break;
    case "fault_detected":
      sim.addAlert({
        t: ev.t,
        level: "danger",
        persistent: true,
        message: `Fault detected: failure risk ${Math.round(ev.risk * 100)}%. Analysing root cause…`,
      });
      break;
    case "graph_diff": {
      graph.setGraph(ev.graph);
      const n = ev.diff.added.length + ev.diff.removed.length + ev.diff.strengthened.length + ev.diff.weakened.length;
      if (n > 0) {
        sim.addAlert({
          t: ev.t,
          level: "info",
          message: `Causal graph updated: +${ev.diff.added.length} −${ev.diff.removed.length} ~${ev.diff.strengthened.length + ev.diff.weakened.length}`,
        });
      }
      break;
    }
    case "root_cause_found": {
      inter.setPostmortem(ev.postmortem);
      graph.setRootCause(ev.postmortem.chain, ev.postmortem.blame[0]?.var ?? null);
      const top = ev.postmortem.blame[0];
      if (top) {
        sim.addAlert({
          t: ev.t,
          level: "warning",
          message: `Root cause: ${labelOf(top.var)} (${Math.round(top.share * 100)}% of the risk)`,
        });
      }
      break;
    }
    case "recommendation_updated": {
      inter.setRecommendation({
        incident: ev.incident,
        result: ev.result,
        explanations: ev.explanations,
        baseline: ev.baseline,
        postmortem: inter.postmortem ?? { risk: 0, risk_if_all_fixed: 0, blame: [], chain: [] },
        timing: ev.timing,
      });
      sim.setStatus({ incident: ev.incident });
      const top = ev.result.recommendations[0];
      if (top) {
        sim.addAlert({ t: ev.t, level: "info", message: `Recommended: ${labelOf(top.actions[0]?.var ?? "")} ${top.actions[0] ? signed(top.actions[0].delta_pct) : ""}` });
      }
      break;
    }
    case "verification_result":
      inter.setVerified(ev);
      inter.setVerifying(null);
      sim.addAlert({
        t: sim.status?.t ?? 0,
        level: ev.causaltwin_prevented ? "success" : "warning",
        message: ev.causaltwin_prevented ? "Verified in simulation: failure prevented" : "Prediction not confirmed in simulation",
      });
      break;
    case "drift_alert":
      sim.addAlert({ t: ev.t, level: "warning", message: "Mechanism drift: a causal effect changed since training" });
      break;
    case "incident_resolved":
      sim.addAlert({ t: ev.t, level: "success", message: "Incident resolved: risk back to normal" });
      sim.setFault(null);
      sim.setStatus({ incident: null });
      break;
    case "status":
    case "model_ready": {
      const { type: _t, ...status } = ev;
      void _t;
      sim.setStatus(status);
      break;
    }
    case "reset": {
      const { type: _t, ...status } = ev;
      void _t;
      sim.setStatus(status);
      sim.replaceFrames([]);
      sim.setFault(null);
      inter.clearIncident();
      graph.setRootCause([], null);
      break;
    }
  }
}

function signed(x: number): string {
  return `${x > 0 ? "+" : ""}${x.toFixed(0)}%`;
}

// delays grow to 8 s, so this is about five minutes of trying before the user has to press Retry
export const MAX_RECONNECTS = 40;

/** Open the stream; each call owns its socket so React StrictMode's double mount cannot leave a duplicate. */
export function startStream(): () => void {
  let stopped = false;
  let retry = 0;
  let timer: number | undefined;
  let socket: WebSocket | null = null;

  const connect = (): void => {
    if (stopped) return;
    useSimStore.getState().setConnection(retry === 0 ? "connecting" : "reconnecting");
    const ws = new WebSocket(wsUrl());
    socket = ws;
    ws.onopen = () => {
      retry = 0;
      useSimStore.getState().setConnection("connected");
    };
    ws.onmessage = (m: MessageEvent<string>) => {
      if (stopped) return;
      try {
        handle(JSON.parse(m.data) as StreamEvent);
      } catch (err) {
        console.error("bad stream message", err);
      }
    };
    ws.onclose = () => {
      if (stopped) return;
      retry += 1;
      useSimStore.getState().setConnection(retry > 6 ? "disconnected" : "reconnecting");
      if (retry > MAX_RECONNECTS) return;
      timer = window.setTimeout(connect, Math.min(8000, 500 * 2 ** retry));
    };
    ws.onerror = () => ws.close();
  };

  connect();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    socket?.close();
  };
}

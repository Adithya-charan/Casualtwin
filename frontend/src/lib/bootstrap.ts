import { useEffect, useState } from "react";
import { api, ApiError } from "./api";
import { activeMachine, PRIMARY_MACHINE } from "./machine";
import { startStream } from "./ws";
import { useGraphStore, useInterventionStore, useSimStore, useTwinStore } from "../state/stores";
import { componentOfVariable } from "../twin/componentMap";

const MAX_STATUS_FAILURES = 60; // two minutes or more; then the user decides with Retry

/** Load backend state once the model is ready and keep derived stores in sync with incidents. */
export function useBackendBootstrap(opts: { analysis?: boolean } = {}): { error: string | null; retry: () => void } {
  const analysis = opts.analysis ?? true;
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const status = useSimStore((s) => s.status);
  const connection = useSimStore((s) => s.connection);
  const ready = status?.ready ?? false;
  const incident = status?.incident ?? null;

  useEffect(() => startStream(), [nonce]); // Retry opens a fresh socket

  // poll status until the model has finished training
  useEffect(() => {
    if (ready) return;
    let stop = false;
    let failures = 0;
    let busy = false;
    let id: number | undefined;
    const tick = async (): Promise<void> => {
      if (busy) return;
      busy = true;
      try {
        const s = await api.status();
        failures = 0;
        if (!stop) {
          useSimStore.getState().setStatus(s);
          setError(null);
        }
      } catch (e) {
        // a restarted backend forgets extra machines: start the one this tab is looking at again
        if (e instanceof ApiError && e.status === 409 && activeMachine() !== PRIMARY_MACHINE) {
          await api.startMachine(activeMachine()).catch(() => undefined);
        }
        if (!stop) setError((e as Error).message);
        failures += 1;
        if (failures >= MAX_STATUS_FAILURES) window.clearInterval(id);
      } finally {
        busy = false;
      }
    };
    void tick();
    id = window.setInterval(() => void tick(), 2000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [ready, nonce]);

  // once ready: pull graph, truth and history, then start the live machine
  useEffect(() => {
    if (!ready) return;
    let stop = false;
    void (async () => {
      try {
        const [g, t, f, s] = await Promise.all([api.graph(), api.truth(), api.frames(300), api.status()]);
        if (stop) return;
        useGraphStore.getState().setGraph(g);
        useGraphStore.getState().setTruth(t.edges);
        useSimStore.getState().replaceFrames(f.frames);
        useSimStore.getState().setStatus(s);
        if (!s.running) useSimStore.getState().setStatus(await api.start());
      } catch (e) {
        if (!stop) setError((e as Error).message);
      }
    })();
    return () => {
      stop = true;
    };
  }, [ready, nonce, connection === "connected"]); // eslint-disable-line react-hooks/exhaustive-deps

  // an incident exists: fetch the recommendation + post-mortem (also covers page reloads)
  useEffect(() => {
    if (!analysis || !incident) return;
    let stop = false;
    void (async () => {
      try {
        const [r, pm] = await Promise.all([api.recommend(), api.postmortem()]);
        if (stop) return;
        useInterventionStore.getState().setRecommendation(r);
        useInterventionStore.getState().setPostmortem(pm.postmortem);
        useGraphStore.getState().setRootCause(pm.postmortem.chain, pm.postmortem.blame[0]?.var ?? null);
        if (pm.verified) useInterventionStore.getState().setVerified(pm.verified);
      } catch {
        /* analysis may still be running; the WebSocket delivers it when ready */
      }
    })();
    return () => {
      stop = true;
    };
  }, [incident]);

  // no incident any more: clear root-cause overlays
  useEffect(() => {
    if (analysis && ready && incident === null) {
      useInterventionStore.getState().clearIncident();
      useGraphStore.getState().setRootCause([], null);
    }
  }, [ready, incident]);

  // verification outcome -> 3D overlay: predicted (dashed blue) becomes verified (green) or failed (red)
  const verified = useInterventionStore((s) => s.verified);
  const rec = useInterventionStore((s) => s.recommendation);
  useEffect(() => {
    if (!analysis || !verified) return;
    const top = rec?.result.recommendations.find((r) => r.rec_id === verified.rec_id) ?? rec?.result.recommendations[0];
    const comps = (top?.actions ?? verified.causaltwin.actions ?? [])
      .map((a) => componentOfVariable(a.var)?.id)
      .filter((x): x is NonNullable<typeof x> => !!x);
    useTwinStore.getState().setOverlay({ mode: verified.causaltwin_prevented ? "verified" : "failed", components: comps, at: Date.now() });
    const settle = window.setTimeout(() => useTwinStore.getState().setOverlay(null), 3000);
    return () => window.clearTimeout(settle);
  }, [verified, rec]);

  return { error, retry: () => setNonce((n) => n + 1) };
}


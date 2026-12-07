import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { CausalGraphData, Metrics, Scenario } from "../lib/types";
import { COMPONENTS, componentOfVariable } from "../twin/componentMap";
import { MACHINE_SCALE } from "../immersive/World";

/** Mutable scroll state shared between the DOM (writes) and the R3F canvas (reads each frame). */
export const stage = { s: 0, explore: false, reduced: false, mobile: false, cam: [0, 0, 0] as [number, number, number] };

export interface Key {
  pos: [number, number, number];
  tgt: [number, number, number];
  fov: number;
}

/** One camera keyframe per section (metres, machine at the origin, bay 24 x 18 m). */
export const KEYS: Key[] = [
  { pos: [5.4, 2.7, 6.0], tgt: [1.5, 0.7, -0.9], fov: 40 }, // 0 hero: the machine and its production line
  { pos: [-1.1, 1.05, 2.5], tgt: [-0.4, 0.5, 0], fov: 34 }, // 1 trap: motor
  { pos: [4.6, 2.0, 1.9], tgt: [2.2, 0.9, -1.2], fov: 38 }, // 2 observe: the robotic cell
  { pos: [0.1, 1.5, 3.9], tgt: [0, 0.9, 0], fov: 42 }, // 3 discover
  { pos: [2.1, 1.2, 2.8], tgt: [0.1, 0.65, 0], fov: 36 }, // 4 intervene
  { pos: [2.4, 1.4, 2.7], tgt: [0, 0.6, 0], fov: 36 }, // 5 verify
  { pos: [0, 2.4, 5.8], tgt: [0, 0.6, 0.6], fov: 44 }, // 6 proof
  { pos: [-3.2, 2.2, 6.8], tgt: [0, 0.4, 0], fov: 40 }, // 7 metrics (dim)
  { pos: [0, 15.6, 8.6], tgt: [0, 13.6, 0], fov: 40 }, // 8 architecture (above the bay)
  { pos: [4.5, 14.8, 5.5], tgt: [3, 13.6, 0], fov: 38 }, // 9 CausalExplain
  { pos: [4.6, 1.65, 6.6], tgt: [0, 1.15, 0], fov: 62 }, // 10 walk teaser
  { pos: [5.4, 1.65, 7.0], tgt: [0, 1.0, 0], fov: 62 }, // 11 footer
];

export const SECTION_COUNT = KEYS.length;

/** Anchor of a variable's component in world space. */
export function anchorOf(variable: string): [number, number, number] | null {
  const comp = componentOfVariable(variable);
  if (!comp) return null;
  const a = COMPONENTS[comp.id].anchor;
  return [a[0] * MACHINE_SCALE - 0.18, a[1] * MACHINE_SCALE + 0.08, a[2] * MACHINE_SCALE];
}

export interface LandingData {
  scenario: Scenario | null;
  graph: CausalGraphData | null;
  metrics: Metrics | null;
  error: string | null;
}

/** All landing data comes from the backend; nothing here is typed in by hand. */
export function useLandingData(ready: boolean): LandingData {
  const [d, setD] = useState<LandingData>({ scenario: null, graph: null, metrics: null, error: null });
  useEffect(() => {
    if (!ready) return;
    let stop = false;
    void (async () => {
      const [scenario, graph, metrics] = await Promise.allSettled([api.scenario(), api.graph("trained"), api.metrics()]);
      if (stop) return;
      setD({
        scenario: scenario.status === "fulfilled" ? scenario.value : null,
        graph: graph.status === "fulfilled" ? graph.value : null,
        metrics: metrics.status === "fulfilled" ? metrics.value : null,
        error: scenario.status === "rejected" ? (scenario.reason as Error).message : null,
      });
    })();
    return () => {
      stop = true;
    };
  }, [ready]);
  return d;
}

/** Shortest directed path of variables from ``from`` to ``to`` over the learned graph (BFS). */
export function causalPath(graph: CausalGraphData | null, from: string, to: string): string[] {
  if (!graph) return [];
  const next = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.autocorrelation || e.confidence < 0.5) continue;
    next.set(e.source, [...(next.get(e.source) ?? []), e.target]);
  }
  const prev = new Map<string, string>();
  const q = [from];
  const seen = new Set([from]);
  while (q.length) {
    const v = q.shift() as string;
    if (v === to) break;
    for (const n of next.get(v) ?? []) {
      if (!seen.has(n)) {
        seen.add(n);
        prev.set(n, v);
        q.push(n);
      }
    }
  }
  if (!seen.has(to)) return [];
  const out = [to];
  while (out[0] !== from) out.unshift(prev.get(out[0] as string) as string);
  return out;
}

export const smooth = (t: number): number => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

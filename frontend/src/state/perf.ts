import { create } from "zustand";

export interface BenchResult {
  /** ms per render with the shadow map cached (typical frame) */
  steadyMs: number;
  /** ms per render when the shadow map is refreshed too */
  withShadowMs: number;
  frames: number;
  at: number;
}

export interface PerfState {
  fps: number;
  avgMs: number;
  worstMs: number;
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  /** unmasked WebGL renderer string, when the browser exposes it */
  renderer: string | null;
  vendor: string | null;
  /** true when the renderer string looks like a software rasteriser */
  software: boolean;
  dpr: number;
  canvas: [number, number];
  zonesLoaded: number;
  zonesTotal: number;
  /** objects currently showing full detail / total LOD-managed objects */
  detailOn: number;
  detailTotal: number;
  bench: BenchResult | null;
  benchRunning: boolean;
  runBench: (() => void) | null;
  set: (p: Partial<PerfState>) => void;
}

export const usePerfStore = create<PerfState>((set) => ({
  fps: 0,
  avgMs: 0,
  worstMs: 0,
  calls: 0,
  triangles: 0,
  geometries: 0,
  textures: 0,
  renderer: null,
  vendor: null,
  software: false,
  dpr: 1,
  canvas: [0, 0],
  zonesLoaded: 0,
  zonesTotal: 0,
  detailOn: 0,
  detailTotal: 0,
  bench: null,
  benchRunning: false,
  runBench: null,
  set: (p) => set(p),
}));

/** Cheap counters updated from inside the scene without React renders. */
export const lodStats = { on: 0, total: 0 };
export const zoneStats = { loaded: 0, total: 0 };

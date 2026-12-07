import { create } from "zustand";
import type {
  Action,
  CausalGraphData,
  Explanation,
  Frame,
  GraphEdge,
  PostMortem,
  RecommendResponse,
  Status,
  Timing,
  Values,
  Verification,
  WhatIfResult,
} from "../lib/types";

export type Connection = "connecting" | "connected" | "reconnecting" | "disconnected";
export type CameraPreset = "full" | "motor" | "cooling" | "bearing" | "fault" | "line" | "cnc" | "robot" | "conveyor" | "inspection" | "top" | "iso";

export interface AlertItem {
  id: number;
  t: number;
  level: "info" | "warning" | "danger" | "success";
  message: string;
  persistent?: boolean;
  acknowledged?: boolean;
}

// ----------------------------------------------------------------------------- twin (3D UI)
interface TwinState {
  selectedComponent: string | null;
  hoveredComponent: string | null;
  selectedSensor: string | null;
  cameraPreset: CameraPreset;
  renderMode: "3d" | "2d";
  /** predicted (dashed blue) / verified (solid green) / failed outlines on components */
  overlay: { mode: "predicted" | "verified" | "failed"; components: string[]; at: number } | null;
  lowFps: boolean;
  /** reduced render quality: no shadows, 1x pixel density */
  lowQuality: boolean;
  setLowQuality: (v: boolean) => void;
  /** draw the non-instrumented context models (CNC, robot, conveyor, barriers) */
  showContext: boolean;
  setShowContext: (v: boolean) => void;
  setOverlay: (o: TwinState["overlay"]) => void;
  setLowFps: (v: boolean) => void;
  setSelected: (id: string | null) => void;
  setHovered: (id: string | null) => void;
  setSensor: (id: string | null) => void;
  setCamera: (p: CameraPreset) => void;
  /** zoom button request; `n` increments so repeated clicks re-fire */
  zoomRequest: { dir: 1 | -1; n: number };
  requestZoom: (dir: 1 | -1) => void;
  setRenderMode: (m: "3d" | "2d") => void;
}

export const useTwinStore = create<TwinState>((set) => ({
  selectedComponent: null,
  hoveredComponent: null,
  selectedSensor: null,
  cameraPreset: "line",
  renderMode: "3d",
  overlay: null,
  lowFps: false,
  lowQuality: false,
  setLowQuality: (lowQuality) => set({ lowQuality }),
  showContext: true,
  setShowContext: (showContext) => set({ showContext }),
  setOverlay: (overlay) => set({ overlay }),
  setLowFps: (lowFps) => set({ lowFps }),
  setSelected: (id) => set({ selectedComponent: id }),
  setHovered: (id) => set({ hoveredComponent: id }),
  setSensor: (id) => set({ selectedSensor: id }),
  setCamera: (p) => set({ cameraPreset: p }),
  zoomRequest: { dir: 1, n: 0 },
  requestZoom: (dir) => set((s) => ({ zoomRequest: { dir, n: s.zoomRequest.n + 1 } })),
  setRenderMode: (m) => set({ renderMode: m }),
}));

// ----------------------------------------------------------------------------- simulation
const MAX_HISTORY = 400;

interface SimState {
  connection: Connection;
  status: Status | null;
  latest: Frame | null;
  history: Frame[];
  risk: number;
  lastFrameAt: number;
  alerts: AlertItem[];
  activeFaultKind: string | null;
  faultPulseAt: number;
  setConnection: (c: Connection) => void;
  setStatus: (s: Partial<Status>) => void;
  pushFrames: (frames: Frame[], risk?: number) => void;
  replaceFrames: (frames: Frame[]) => void;
  addAlert: (a: Omit<AlertItem, "id">) => void;
  ackAlert: (id: number) => void;
  setFault: (kind: string | null) => void;
}

let alertId = 1;

export const useSimStore = create<SimState>((set) => ({
  connection: "connecting",
  status: null,
  latest: null,
  history: [],
  risk: 0,
  lastFrameAt: 0,
  alerts: [],
  activeFaultKind: null,
  faultPulseAt: 0,
  setConnection: (connection) => set({ connection }),
  setStatus: (s) =>
    set((state) => ({
      status: { ...(state.status ?? ({} as Status)), ...s } as Status,
      activeFaultKind:
        s.faults !== undefined ? (s.faults.length > 0 ? (s.faults[s.faults.length - 1]?.kind ?? null) : null) : state.activeFaultKind,
    })),
  pushFrames: (frames, risk) =>
    set((state) => {
      if (frames.length === 0) return state;
      const history = [...state.history, ...frames].slice(-MAX_HISTORY);
      const latest = frames[frames.length - 1] ?? state.latest;
      return {
        history,
        latest,
        risk: risk ?? latest?.values.failure_prob ?? state.risk,
        lastFrameAt: performance.now(),
      };
    }),
  replaceFrames: (frames) =>
    set({
      history: frames.slice(-MAX_HISTORY),
      latest: frames[frames.length - 1] ?? null,
      risk: frames[frames.length - 1]?.values.failure_prob ?? 0,
      lastFrameAt: performance.now(),
    }),
  addAlert: (a) => set((state) => ({ alerts: [{ ...a, id: alertId++ }, ...state.alerts].slice(0, 60) })),
  ackAlert: (id) =>
    set((state) => ({ alerts: state.alerts.map((a) => (a.id === id ? { ...a, acknowledged: true } : a)) })),
  setFault: (kind) => set({ activeFaultKind: kind, faultPulseAt: performance.now() }),
}));

// ----------------------------------------------------------------------------- graph
interface GraphState {
  graph: CausalGraphData | null;
  truthEdges: { source: string; target: string; lag: number }[] | null;
  selectedNode: string | null;
  selectedEdge: string | null;
  rootCausePath: GraphEdge[];
  rootCauseVar: string | null;
  confidenceThreshold: number;
  showTruth: boolean;
  setGraph: (g: CausalGraphData) => void;
  setTruth: (e: { source: string; target: string; lag: number }[]) => void;
  selectNode: (id: string | null) => void;
  selectEdge: (id: string | null) => void;
  setRootCause: (path: GraphEdge[], variable: string | null) => void;
  setThreshold: (v: number) => void;
  toggleTruth: () => void;
}

export const edgeId = (e: { source: string; target: string; lag: number }): string => `${e.source}>${e.target}@${e.lag}`;

export const useGraphStore = create<GraphState>((set) => ({
  graph: null,
  truthEdges: null,
  selectedNode: null,
  selectedEdge: null,
  rootCausePath: [],
  rootCauseVar: null,
  confidenceThreshold: 0.5,
  showTruth: false,
  setGraph: (graph) => set({ graph }),
  setTruth: (truthEdges) => set({ truthEdges }),
  selectNode: (selectedNode) => set({ selectedNode }),
  selectEdge: (selectedEdge) => set({ selectedEdge }),
  setRootCause: (rootCausePath, rootCauseVar) => set({ rootCausePath, rootCauseVar }),
  setThreshold: (confidenceThreshold) => set({ confidenceThreshold }),
  toggleTruth: () => set((s) => ({ showTruth: !s.showTruth })),
}));

// ----------------------------------------------------------------------------- intervention
interface InterventionState {
  incident: string | null;
  recommendation: RecommendResponse | null;
  postmortem: PostMortem | null;
  timing: Timing | null;
  explanations: Record<string, Explanation>;
  draft: Record<string, number>; // var -> delta_pct slider
  predicted: WhatIfResult | null;
  verified: Verification | null;
  verifyingRec: string | null;
  setIncident: (id: string | null) => void;
  setRecommendation: (r: RecommendResponse | null) => void;
  setPostmortem: (p: PostMortem | null) => void;
  setDraft: (v: string, delta: number) => void;
  clearDraft: () => void;
  setPredicted: (p: WhatIfResult | null) => void;
  setVerified: (v: Verification | null) => void;
  setVerifying: (rec: string | null) => void;
  clearIncident: () => void;
}

export const draftActions = (draft: Record<string, number>): Action[] =>
  Object.entries(draft)
    .filter(([, d]) => Math.abs(d) >= 0.5)
    .map(([v, d]) => ({ var: v, delta_pct: d }));

export const useInterventionStore = create<InterventionState>((set) => ({
  incident: null,
  recommendation: null,
  postmortem: null,
  timing: null,
  explanations: {},
  draft: {},
  predicted: null,
  verified: null,
  verifyingRec: null,
  setIncident: (incident) => set({ incident }),
  setRecommendation: (recommendation) =>
    set({
      recommendation,
      timing: recommendation?.timing ?? null,
      explanations: recommendation?.explanations ?? {},
      incident: recommendation?.incident ?? null,
    }),
  setPostmortem: (postmortem) => set({ postmortem }),
  setDraft: (v, delta) => set((s) => ({ draft: { ...s.draft, [v]: delta } })),
  clearDraft: () => set({ draft: {}, predicted: null }),
  setPredicted: (predicted) => set({ predicted }),
  setVerified: (verified) => set({ verified }),
  setVerifying: (verifyingRec) => set({ verifyingRec }),
  clearIncident: () =>
    set({ incident: null, recommendation: null, postmortem: null, timing: null, explanations: {}, verified: null, predicted: null }),
}));

export type { Values };

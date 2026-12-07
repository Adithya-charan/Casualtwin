import { withMachine } from "./machine";
import type {
  Action,
  AskContext,
  AskResponse,
  BaselineRec,
  CausalGraphData,
  DriftResponse,
  Experiment,
  Explanation,
  Frame,
  Impact,
  LabAnalysis,
  LabConfig,
  LabRun,
  ModelState,
  Multiverse,
  CourtExperiment,
  CourtRuling,
  FingerprintEntry,
  Diagnosis,
  Evaluations,
  FingerprintMatch,
  FleetReport,
  IntegrityReport,
  Preventability,
  RobustRecommendation,
  Radar,
  RefitReport,
  SafetyLimitsMap,
  TimeMachine,
  Metrics,
  Scenario,
  PostMortemResponse,
  RecommendResponse,
  Status,
  Timing,
  TruthGraph,
  Verification,
  WhatIfResult,
} from "./types";

// Production builds call the backend on the same origin under /api (see vercel.json);
// the dev server talks to a local uvicorn. VITE_API_URL overrides both.
export const API_URL: string =
  (import.meta.env.VITE_API_URL as string | undefined) ?? (import.meta.env.PROD ? "/api" : "http://localhost:8000");

/** Health checks fail fast; analysis requests (graph re-discovery) may take minutes on a small server. */
const timeoutFor = (path: string): number => (/^\/(status|health|ready)/.test(path) ? 20_000 : 300_000);

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${withMachine(path)}`, {
      signal: AbortSignal.timeout(timeoutFor(path)),
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiError(0, "Cannot reach the CausalTwin backend");
  }
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = String(body.detail);
    } catch {
      /* keep status text */
    }
    throw new ApiError(res.status, detail);
  }
  return (await res.json()) as T;
}

const post = <T>(path: string, body?: unknown): Promise<T> =>
  request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

export interface HierarchySensor { id: string; variable: string; label: string; unit: string; actionable: boolean; kind: "measured" | "derived" }
export interface HierarchyComponent { id: string; label: string; sensors: HierarchySensor[] }
export interface HierarchyMachine { id: string; label: string; data_source: "live_simulator" | "simulated_comparison"; live_telemetry: boolean; components: HierarchyComponent[] }
export interface HierarchyTree { id: string; label: string; simulated: boolean; zones: { id: string; label: string; machines: HierarchyMachine[] }[] }

export interface MachineRow { id: string; started: boolean; running: boolean; status: string; primary: boolean; data_source: string; t: number; risk: number | null; incident: string | null; faults: string[] }

export const api = {
  machines: () => request<{ machines: MachineRow[] }>("/machines"),
  startMachine: (id: string) => post<MachineRow>(`/machines/${id}/start`),
  hierarchy: () => request<HierarchyTree>("/hierarchy"),
  status: () => request<Status>("/status"),
  frames: (n = 200) => request<{ frames: Frame[] }>(`/frames?n=${n}`),
  graph: (source: "live" | "trained" = "live") => request<CausalGraphData>(`/graph?source=${source}`),
  truth: () => request<TruthGraph>("/graph/truth"),
  start: (speed?: number) => post<Status>("/simulate/start", speed ? { speed } : {}),
  stop: () => post<Status>("/simulate/stop"),
  reset: () => post<Status>("/simulate/reset", {}),
  fault: (kind: string, severity: number) => post("/simulate/fault", { kind, severity }),
  whatif: (actions: Action[], horizon = 50) => post<WhatIfResult>("/whatif", { actions, horizon }),
  recommend: () => request<RecommendResponse>("/recommend"),
  baseline: () => request<BaselineRec>("/baseline"),
  verify: (recId: string | null) => post<Verification>("/verify", recId ? { rec_id: recId } : {}),
  verifyActions: (actions: Action[]) =>
    post<{ no_action: Verification["no_action"]; custom: Verification["no_action"] }>("/verify", { actions }),
  explain: (recId: string) =>
    request<Explanation & { rec_id: string; facts: Record<string, unknown> }>(`/explain/${recId}`),
  postmortem: () => request<PostMortemResponse>("/postmortem/latest"),
  timing: (variable?: string, direction = 1) =>
    request<Timing>(`/timing?direction=${direction}${variable ? `&var=${variable}` : ""}`),
  constraints: (forbidden: { source: string; target: string; lag?: number }[], required: { source: string; target: string; lag?: number }[]) =>
    post<{ before: Record<string, number>; after: Record<string, number>; f1_gain: number; constraints: unknown }>("/constraints", { forbidden, required }),
  experiments: () => request<{ experiments: Experiment[] }>("/experiments"),
  drift: () => request<DriftResponse>("/drift"),
  impact: () => request<Impact & { basis: string }>("/impact"),
  ask: (question: string, context?: AskContext | null) => post<AskResponse>("/ask", { question, context: context ?? null }),
  metrics: () => request<Metrics>("/metrics"),
  scenario: () => request<Scenario>("/scenarios/demo"),
  safetyLimits: () => request<{ limits: SafetyLimitsMap; defaults: SafetyLimitsMap }>("/safety/limits"),
  setSafetyLimits: (body: SafetyLimitsMap) => post<{ limits: SafetyLimitsMap }>("/safety/limits", body),
  uncertainty: (graph: "live" | "trained" = "live") => request<Radar>(`/uncertainty?graph=${graph}`),
  modelState: () => request<ModelState>("/model/versions"),
  refit: (force = false) => post<RefitReport>(`/model/refit?force=${force}`),
  timemachine: (t?: number) => request<TimeMachine>(`/timemachine${t === undefined ? "" : `?t=${t}`}`),
  labConfig: () => request<LabConfig>("/lab/config"),
  labAnalyse: (body: { hypotheses?: string[]; observed?: string[]; experiments?: { var: string; delta_pct: number }[] }) => post<LabAnalysis>("/lab/analyse", body),
  labRun: (analysis_id: string, experiment: string) => post<LabRun>("/lab/run", { analysis_id, experiment }),
  preventability: (id = "latest") => request<Preventability>(`/preventability/${id}`),
  multiverse: (body: { t_branch?: number; interventions?: { var: string; delta_pct: number }[]; horizon?: number } = {}) => post<Multiverse>("/multiverse", body),
  integrity: () => request<IntegrityReport>("/integrity"),
  sensorFault: (v: string, kind: string, magnitude = 0.25) => post("/simulate/sensor-fault", { var: v, kind, magnitude }),
  recommendRobust: () => request<RobustRecommendation>("/recommend?mode=robust"),
  fingerprints: () => request<{ entries: FingerprintEntry[] }>("/fingerprints"),
  fingerprintMatch: () => request<FingerprintMatch>("/fingerprints/match"),
  judge: (body: { text?: string; source?: string; target?: string; max_lag?: number }) => post<CourtRuling>("/hypothesis", body),
  courtExperiment: (source: string, target: string, delta_pct: number) => post<CourtExperiment>("/hypothesis/experiment", { source, target, delta_pct }),
  acceptHypothesis: (source: string, target: string, lag: number) => post("/hypothesis/accept", { source, target, lag }),
  fleet: (machine: string, source: string, target: string, gain: number) =>
    request<FleetReport>(`/fleet?machine=${machine}&source=${source}&target=${target}&gain=${gain}`),
  diagnosis: (llm: boolean) => request<Diagnosis>(`/diagnosis?llm=${llm}`),
  evaluations: () => request<Evaluations>("/metrics"),
  reportUrl: (id = "latest") => `${API_URL}/report/${id}.pdf`,
};

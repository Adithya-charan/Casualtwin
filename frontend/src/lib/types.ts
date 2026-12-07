// Types mirror the FastAPI responses (backend/causaltwin/api). The backend is the source of truth.

export type Values = Record<string, number>;

export interface Frame {
  t: number;
  values: Values;
}

export interface Band {
  value: number;
  low: number;
  high: number;
}

export interface GraphNode {
  id: string;
  label: string;
  unit: string;
  actionable: boolean;
  value: number | null;
  nominal: number;
  cost_per_pct?: number;
  safe_range: [number, number] | null;
  confounder: boolean;
}

export interface GraphEdge {
  source: string;
  target: string;
  lag: number;
  strength: number;
  p_value: number;
  methods: string[];
  agreement: number;
  stability: number;
  confidence: number;
  autocorrelation: boolean;
}

export interface GraphAccuracy {
  precision: number;
  recall: number;
  f1: number;
  shd: number;
  tp: number;
  fp: number;
  fn: number;
}

export interface CausalGraphData {
  source: string;
  method: string;
  n_samples: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  accuracy: GraphAccuracy | null;
}

export interface TruthGraph {
  nodes?: unknown[];
  edges: { source: string; target: string; lag: number }[];
}

export interface FaultInfo {
  kind: string;
  severity: number;
  t: number;
  start_t: number;
}

export interface Status {
  status: string;
  ready: boolean;
  running: boolean;
  speed: number;
  t: number;
  risk: number;
  faults: FaultInfo[];
  incident: string | null;
  step_seconds: number;
  horizon: number;
  threshold: number;
  llm: { available: boolean; note?: string };
  fault_kinds: Record<string, string>;
  actionable: string[];
}

export interface Action {
  var: string;
  delta_pct: number;
  delay?: number;
}

export interface SideEffect {
  var: string;
  baseline: number;
  predicted: number;
  change_pct: number;
  outside_safe_range: boolean;
}

export interface Refutation {
  name: string;
  passed: boolean;
  original_effect: number;
  refuted_effect: number;
  detail: string;
}

export interface Recommendation {
  rec_id: string;
  label: string;
  actions: Action[];
  kind: "single" | "combined";
  cost: number;
  risk_before: number;
  risk_after: Band;
  reduction: Band;
  meets_threshold: boolean;
  safe: boolean;
  side_effects: SideEffect[];
  causal_path: GraphEdge[];
  refutations: Refutation[];
  refutation_status: "passed" | "failed" | "not_run";
  confidence: number;
  low_confidence: string[];
  executable?: boolean;
  safety?: SafetyReport | null;
}

export type GuardianDecision = "APPROVED" | "WARNING" | "REJECTED" | "HUMAN_REVIEW";

export interface SafetyCheck {
  name: string;
  kind: "hard" | "soft";
  limit: number;
  direction: "max" | "min";
  baseline: number;
  predicted: number;
  status: "pass" | "warn" | "fail";
  unit: string;
  detail: string;
}

export interface SafetyReport {
  decision: GuardianDecision;
  executable: boolean;
  reasons: string[];
  violated: string[];
  checks: SafetyCheck[];
  alternatives: string[];
}

export type SafetyLimitsMap = Record<string, number>;

export interface Ineffective {
  var: string;
  label: string;
  best_delta_pct: number;
  best_reduction: number;
  risk_after: number;
}

export interface Explanation {
  text: string;
  source: "llm" | "template";
  validator: { ok: boolean; bad_numbers: number[]; unknown_variables: string[] };
  note: string;
}

export interface BaselineRec {
  variable: string;
  label: string;
  delta_pct: number;
  top_feature: string;
  importance: [string, number][];
  local_shap: Record<string, number>;
  rationale: string;
  predicted_risk: number;
  failure_probability_now: number;
  model_auc: number;
}

export interface Blame {
  var: string;
  label: string;
  share: number;
  observed: number;
  healthy: number;
}

export interface PostMortem {
  risk: number;
  risk_if_all_fixed: number;
  blame: Blame[];
  chain: GraphEdge[];
}

export interface Outcome {
  actions?: Action[];
  failure_probability: number;
  failure_rate: number;
  cost: number;
  final_state: Values;
}

export interface Impact {
  assumptions: Record<string, number>;
  causaltwin: { failures_prevented: number; saved_inr: number; intervention_cost_inr: number; net_inr: number };
  shap_baseline: { failures_prevented: number; saved_inr: number; intervention_cost_inr: number; net_inr: number };
  extra_saved_vs_baseline_inr: number;
}

export interface Verification {
  rec_id: string | null;
  no_action: Outcome;
  causaltwin: Outcome;
  baseline: Outcome;
  threshold: number;
  causaltwin_prevented: boolean;
  baseline_prevented: boolean;
  impact: Impact;
}

export interface RecommendResult {
  verdict?: string;
  message?: string;
  safety_limits?: SafetyLimitsMap | null;
  risk_now: Band;
  threshold: number;
  horizon: number;
  n_evaluated: number;
  recommendations: Recommendation[];
  ineffective: Ineffective[];
}

export interface RecommendResponse {
  incident: string | null;
  result: RecommendResult;
  explanations: Record<string, Explanation>;
  baseline: BaselineRec;
  postmortem: PostMortem;
  timing: Timing;
  verified?: Verification & { recommendation: Recommendation };
}

export interface DelayOption {
  delay_steps: number;
  delay_minutes: number;
  delta_pct: number | null;
  cost: number | null;
  risk: number | null;
}

export interface Timing {
  risk_now: number;
  cumulative_failure: number[];
  time_to_failure_p50_min: number | null;
  time_to_failure_p90_min: number | null;
  fix_variable: string | null;
  options: DelayOption[];
  latest_delay_steps: number | null;
  latest_delay_minutes: number | null;
}

export interface Trajectory {
  var: string;
  baseline: number[];
  intervened: number[];
  low: number[];
  high: number[];
}

export interface WhatIfResult {
  actions: Action[];
  horizon: number;
  baseline_risk: Band;
  risk: Band;
  delta: number;
  trajectories: Record<string, Trajectory>;
  cumulative_baseline: number[];
  cumulative_intervened: number[];
  side_effects: SideEffect[];
  safe: boolean;
  prediction_type?: string;
  assumptions?: string[];
  effects?: VariableEffect[];
}

export interface VariableEffect {
  var: string;
  total_effect: number;
  low: number;
  high: number;
  peak_effect: number;
  time_to_effect: number | null;
  kind: "direct" | "indirect" | "mixed" | "unconnected";
  routes: { path: string[]; lags: number[]; delay: number; hops: number }[];
}

export interface PostMortemResponse {
  id: string;
  detected_t: number;
  risk_now: number;
  postmortem: PostMortem;
  baseline: BaselineRec;
  verified?: Verification;
  recommendation?: Recommendation;
  explanation?: Explanation;
  facts?: Record<string, unknown>;
}

export interface DriftResponse {
  alert: boolean;
  changed: { old: GraphEdge; new: GraphEdge; delta: number }[];
  appeared: GraphEdge[];
  vanished: GraphEdge[];
}

export interface Metrics {
  llm_runtime: { available: boolean; note?: string };
  recommendations?: { summary: RecSummary; incidents: unknown[] } | null;
  live_graph_accuracy?: GraphAccuracy | null;
  [key: string]: unknown;
}

export interface RecSummary {
  incidents: number;
  needing_a_fix: number;
  failure_prevented_rate: { causaltwin: number; shap_baseline: number };
  mean_true_risk_after: { no_action: number; causaltwin: number; shap_baseline: number };
  mean_cost: { causaltwin: number; shap_baseline: number };
  oracle_feasible_rate?: number;
  minimality_cost_ratio_vs_oracle?: number | null;
  effect_mae_risk: { twin_recommendation: number; baseline_recommendation: number; all: number };
  brier: { causaltwin: number; shap_baseline: number };
  root_cause_accuracy: number;
  by_kind: Record<string, { n: number; causaltwin_prevented: number; baseline_prevented: number }>;
  ineffective_reported_correctly: number;
}

export interface AskContext {
  intent?: string | null;
  variable?: string | null;
  delta_pct?: number | null;
  machine?: string | null;
}

export interface AskResponse {
  text: string;
  source: string;
  /** which engine or document produced the answer, in words */
  source_label?: string;
  needs_clarification?: boolean;
  follow_ups?: string[];
  /** send back with the next question so a follow-up is understood */
  context?: AskContext;
  llm_used?: boolean;
  intent?: { name: string; machine: string; variable: string | null; delta_pct: number | null; confidence: number; follow_up: boolean };
  validator?: Explanation["validator"];
  kind?: string;
  facts?: Record<string, unknown>;
  model_status?: {
    llm_available: boolean;
    llm_error: string;
    explanation_source: string;
  };
}

// ---- WebSocket events
export interface GraphDiff {
  added: GraphEdge[];
  removed: GraphEdge[];
  strengthened: [GraphEdge, GraphEdge][];
  weakened: [GraphEdge, GraphEdge][];
}

export type StreamEvent =
  | ({ type: "hello" } & Status)
  | { type: "snapshot"; frames: Frame[]; graph: CausalGraphData }
  | { type: "sensor_frame"; t: number; frames: Frame[]; risk: number }
  | { type: "fault_injected"; kind: string; severity: number; t: number; start_t: number }
  | { type: "fault_detected"; t: number; risk: number }
  | { type: "graph_diff"; t: number; diff: GraphDiff; graph: CausalGraphData }
  | { type: "root_cause_found"; t: number; incident: string; postmortem: PostMortem }
  | ({ type: "recommendation_updated"; t: number; incident: string } & Omit<RecommendResponse, "incident" | "postmortem" | "verified">)
  | ({ type: "verification_result" } & Verification & { recommendation?: Recommendation })
  | { type: "drift_alert"; t: number; edges: unknown[] }
  | { type: "incident_resolved"; t: number; incident: string }
  | ({ type: "status" } & Partial<Status>)
  | ({ type: "model_ready" } & Partial<Status>)
  | ({ type: "reset" } & Partial<Status>);

export interface Experiment {
  edge: GraphEdge;
  probe: { var: string; delta_pct: number; duration_steps: number };
  watch: string;
  why: string;
  expected_change_sd: number;
  cost: number;
  safe: boolean;
}

export interface ScenarioBranch {
  actions: { var: string; delta_pct: number }[];
  series: Record<string, number[]>;
  failure_probability: number;
}

/** A real recorded simulation (`GET /scenarios/demo`): fault, SHAP fix and causal fix rolled forward. */
export interface Scenario {
  source: string;
  recorded_at: string;
  fault: { kind: string; severity: number };
  variables: string[];
  pre: Record<string, number[]>;
  predicted: { variable: string; delta_pct: number; risk_before: number; risk_after: number };
  baseline: { variable: string; delta_pct: number; predicted_risk: number };
  branches: { no_action: ScenarioBranch; baseline: ScenarioBranch; causaltwin: ScenarioBranch };
  threshold: number;
}


// ---- Uncertainty radar, model state, time machine, experiment lab -------------------------
export type EvidenceClass = "high" | "medium" | "low";

export interface RadarEdge extends GraphEdge {
  evidence: EvidenceClass;
  sample_size: number;
  lag_uncertain: boolean;
  lag_alternatives: number[];
  reasons: string[];
  in_ground_truth?: boolean;
}

export interface Radar {
  verdict: "ok" | "insufficient_evidence";
  message: string;
  sample_size: number;
  counts: Record<EvidenceClass, number>;
  edges: RadarEdge[];
  assumptions: string[];
  note: string;
  graph: string;
  ground_truth_note?: string;
}

export interface ModelState {
  active_version: number;
  versions: { version: number; reason: string; created_t: number; holdout_error: number | null; active: boolean }[];
  outcomes: { rec_id: string; plan: string; predicted: number; low: number; high: number; actual: number; error: number; outside_interval: boolean; t: number }[];
  drift: { status: "insufficient_evidence" | "drift_suspected" | "no_drift"; n: number; message: string; mae?: number };
}

export interface RefitReport {
  refit: boolean;
  reason: string;
}

export interface TimeMachine {
  fault_start_t: number | null;
  alarm_t: number | null;
  early_warnings: { var: string; label: string; first_deviation_t: number; lead_steps: number | null; direction: "up" | "down"; z: number }[];
  graph_changes: { t: number; added: number; removed: number; changed: number }[];
  series: Record<string, number[]>;
  faults: { kind: string; severity: number; t: number; start_t: number }[];
  claim: string;
  counterfactual?: {
    at_t: number;
    plan: string;
    type: string;
    risk_no_action: number;
    risk_with_fix: number;
    path_no_action: number[];
    path_with_fix: number[];
    observed_risk_after: number[];
  };
}

export interface LabConfig {
  hypotheses: { kind: string; description: string; variable: string }[];
  sensors: { name: string; label: string }[];
  default_observed: string[];
  experiments: { name: string; var: string; delta_pct: number }[];
  min_information_gain: number;
  evidence_type: string;
}

export interface LabExperiment {
  name: string;
  var: string;
  delta_pct: number;
  expected_information_gain: number;
  bayes_accuracy: number;
  cost: number;
  safety: "safe" | "unsafe";
  safety_detail: string;
  recommendation: "recommended" | "acceptable" | "rejected" | "not_needed";
  reason: string;
  score: number;
  outcome_sensors: string[];
}

export interface LabAnalysis {
  analysis_id: string;
  observed_sensors: string[];
  hypotheses: { kind: string; description: string; variable: string; prior: number; posterior: number }[];
  uncertainty_nats: number;
  resolved_by_observation: boolean;
  min_information_gain: number;
  experiments: LabExperiment[];
  best_experiment: string | null;
  message: string;
}

export interface LabRun {
  experiment: string;
  observed_effect: Record<string, number>;
  posterior_before: Record<string, number>;
  posterior_after: Record<string, number>;
  most_plausible: string;
  confidence: number;
  informative: boolean;
  evidence_type: string;
}


// ---- Preventability window and multiverse --------------------------------------------------
export interface PrevPoint {
  t: number;
  clock?: number;
  steps_before_failure: number;
  feasible: boolean;
  min_cost: number | null;
  var: string | null;
  delta_pct: number | null;
  label: string | null;
  risk_after: number | null;
}

export interface Preventability {
  status: "preventable_until" | "preventable_throughout" | "too_late" | "not_failing" | "insufficient_history" | "no_failure_projected" | "already_late";
  message: string;
  label?: string;
  failure_step?: number;
  clock_failure?: number;
  threshold?: number;
  no_action_risk?: number;
  curve?: PrevPoint[];
  point_of_no_return?: null | {
    t: number;
    clock?: number;
    steps_before_failure?: number;
    seconds_before_failure?: number;
    ci_low_t?: number;
    ci_high_t?: number;
    n_models: number;
    last_fix: PrevPoint;
  };
  preventable_for_steps?: number;
  preventable_for_seconds?: number;
  ci_low_steps?: number;
  ci_high_steps?: number;
  projected_failure_in?: number;
  risk_now?: number;
}

export interface Branch {
  name: string;
  label: string;
  cost: number;
  kind: string;
  outcome: "failure" | "at_risk" | "survived";
  failure_t: number | null;
  peak_risk: number;
  series: Record<string, number[]>;
  t_branch?: number;
  t?: number[];
}

export interface Multiverse {
  label: string;
  t_branch: number;
  failure_t: number;
  t: number[];
  variables: string[];
  actual: { label: string; series: Record<string, number[]>; outcome: { outcome: string; failure_t: number | null; peak_risk: number } };
  branches: Branch[];
  earlier?: Branch;
  replayed_factual: { series: Record<string, number[]> };
}

export interface SensorVerdictView {
  var: string;
  label: string;
  unit: string;
  status: "ok" | "real_change" | "sensor_fault_suspected" | "ambiguous";
  integrity: number;
  reported: number;
  imputed: number | null;
  imputed_label: string | null;
  excess: number;
  shift_sigma: number;
  n_children: number;
  reason: string;
}

export interface IntegrityReport {
  status: "ready" | "insufficient_data";
  sensors: SensorVerdictView[];
  counts: Record<string, number>;
  trusted: string[];
  imputed: string[];
  excluded: string[];
  injected_sensor_faults: { var: string; kind: string; start_t: number; magnitude: number }[];
  labels: { reported: string; imputed: string };
  injected_note: string;
}

export interface RobustPlanView {
  plan: { var: string; delta_pct: number }[];
  label: string;
  cost: number;
  robustness: number;
  worst_risk: number;
  median_risk: number;
  meets_threshold_in_all: boolean;
  risk_by_variant: { variant: string; risk: number; meets: boolean }[];
}

export interface RobustRecommendation {
  label: string;
  mode: "robust";
  threshold: number;
  n_variants: number;
  variants: { name: string; description: string; risk_now: number }[];
  robust: RobustPlanView | null;
  standard: RobustPlanView | null;
  same_plan: boolean;
  no_plan_robust_everywhere: boolean;
  no_action_needed: boolean;
  message: string;
  current_risk: number;
  guardian_note: string;
  standard_source: string;
}

export interface FingerprintEntry {
  id: string;
  kind: string;
  source: string;
  date: string;
  fingerprint: { root: string | null; order: [string, number][]; affected: string[]; n_steps: number };
  fix_label: string;
  verified: boolean | null;
  risk_after: number | null;
  x?: number;
  y?: number;
}

export interface FingerprintMatch {
  status: "no_anomaly" | "empty_library" | "match" | "uncertain";
  message: string;
  match?: FingerprintEntry;
  current?: FingerprintEntry["fingerprint"];
  note?: string;
}

export interface CourtRuling {
  label: string;
  hypothesis: { source: string; target: string; max_lag: number; text: string };
  verdict: "supported" | "contradicted" | "insufficient_evidence";
  reason: string;
  evidence: { name: string; favours: boolean | null; detail: string }[];
  experiment: { possible: boolean; var?: string; delta_pct?: number; predicted_effect_sd?: number; reason: string } | null;
  note: string;
  parsed_from: string;
  evidence_lag: number;
}

export interface CourtExperiment {
  label: string;
  var: string;
  delta_pct: number;
  effect_sd: number;
  low: number;
  high: number;
  effect_seen: boolean;
  conclusive: boolean;
}

export interface FleetCell { effect: number; fleet: number; z: number; ratio: number | null; flagged: boolean }
export interface FleetReport {
  label: string;
  machines: string[];
  edges: { source: string; target: string; lag: number; cells: Record<string, FleetCell> }[];
  flags: { machine: string; source: string; target: string; lag: number; component: string; message: string }[];
  sensor_gap_sd: Record<string, number>;
  compared_edges: number;
  note: string;
  injected: { machine: string; source: string; target: string; gain: number } | null;
  injected_note: string;
  measured: {
    healthy_fleets_with_a_false_flag: string;
    covered_edge_identified: number;
    all_machine_detected: number;
    transfer: { samples: number; f1_scratch: number; f1_transfer: number }[];
  } | null;
}

export interface Diagnosis {
  machine: string;
  label: string;
  why_failing: string;
  causal_links: string[];
  evidence: string[];
  root_cause: string;
  recommendation: string;
  why_preferred: string;
  alternatives: string[];
  counterfactual: string;
  uncertainty: string[];
  preventability: string;
  summary: { text: string; source: string; model: string; status: string; reason: string; latency_ms: number };
}
/** The parts of GET /metrics shown on the Assistant page; absent until the scripts have been run. */
export interface Evaluations {
  counterfactual?: { summary: { overall: { risk_mae_model: number; risk_mae_no_effect: number }; factual_consistency_max_error_sd: number } };
  discovery_v2?: { rows: { method: string; precision: number; recall: number; f1: number; stability_jaccard: number }[] };
  narrator?: { results: { model: string; n: number; faithful_rate: number; evidence_coverage: number; latency_s_median: number }[] };
}

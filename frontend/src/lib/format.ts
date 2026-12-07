// Display metadata for the 14 simulator variables. Labels/units come from the backend graph when
// available; this table only provides stable short names for chips before the graph has loaded.
export const VARIABLE_LABELS: Record<string, string> = {
  ambient_temp: "Ambient Temperature",
  coolant_pressure: "Coolant Pressure",
  coolant_flow: "Coolant Flow",
  load: "Machine Load",
  rpm: "Shaft Speed",
  lubricant_level: "Lubricant Level",
  bearing_wear: "Bearing Wear",
  motor_current: "Motor Current",
  temperature: "Machine Temperature",
  vibration: "Vibration",
  acoustic_noise: "Acoustic Noise",
  power_draw: "Power Draw",
  failure_prob: "Failure Probability",
  failure_event: "Failure Event",
};

export const VARIABLE_UNITS: Record<string, string> = {
  ambient_temp: "°C",
  coolant_pressure: "bar",
  coolant_flow: "L/min",
  load: "×",
  rpm: "rpm",
  lubricant_level: "%",
  bearing_wear: "idx",
  motor_current: "A",
  temperature: "°C",
  vibration: "mm/s",
  acoustic_noise: "dB",
  power_draw: "kW",
  failure_prob: "",
  failure_event: "",
};

export const labelOf = (v: string): string => VARIABLE_LABELS[v] ?? v.replaceAll("_", " ");

export const pct = (x: number, digits = 0): string => `${(100 * x).toFixed(digits)}%`;

export const signedPct = (x: number, digits = 0): string => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(digits)}%`;

export function fmtValue(v: number | undefined | null, unit = ""): string {
  if (v === undefined || v === null || Number.isNaN(v)) return "—";
  const a = Math.abs(v);
  const s = a >= 1000 ? v.toFixed(0) : a >= 100 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3);
  return unit ? `${s} ${unit}` : s;
}

export type RiskLevel = "ok" | "warn" | "danger";

/** Risk scale from DESIGN.md: 0–30% success, 30–60% warning, 60–100% danger. */
export const riskLevel = (p: number): RiskLevel => (p < 0.3 ? "ok" : p < 0.6 ? "warn" : "danger");

export const RISK_COLOR: Record<RiskLevel, string> = { ok: "#22C55E", warn: "#F59E0B", danger: "#EF4444" };

export const riskColor = (p: number): string => RISK_COLOR[riskLevel(p)];

export const confidenceLevel = (c: number): "High" | "Medium" | "Low" => (c >= 0.8 ? "High" : c >= 0.6 ? "Medium" : "Low");

export const inr = (x: number): string => `₹${Math.round(x).toLocaleString("en-IN")}`;

export const clockTime = (t: number, stepSeconds = 60): string => {
  const total = Math.round(t * stepSeconds);
  const h = Math.floor(total / 3600) % 24;
  const m = Math.floor((total % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

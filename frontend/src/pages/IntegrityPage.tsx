import { RefreshCw } from "lucide-react";
import { useEffect } from "react";
import { Button, Chip, EmptyState, ErrorState, Mono, Panel, Skeleton } from "../components/ui";
import { api } from "../lib/api";
import type { SensorVerdictView } from "../lib/types";
import { useFetch } from "../lib/useFetch";

const STATUS: Record<SensorVerdictView["status"], { text: string; tone: "success" | "warning" | "danger" | "muted"; stroke: string }> = {
  ok: { text: "Trusted", tone: "success", stroke: "#34D399" },
  real_change: { text: "Real physical change", tone: "muted", stroke: "#22D3EE" },
  sensor_fault_suspected: { text: "Sensor fault suspected", tone: "warning", stroke: "#F59E0B" },
  ambiguous: { text: "Ambiguous: check on site", tone: "danger", stroke: "#F43F5E" },
};

/** Integrity ring: arc length = integrity score; striped amber when the shown value is inferred. */
function Ring({ v }: { v: SensorVerdictView }) {
  const s = STATUS[v.status];
  const r = 20;
  const c = 2 * Math.PI * r;
  const inferred = v.status === "sensor_fault_suspected";
  return (
    <svg width="52" height="52" viewBox="0 0 52 52" role="img" aria-label={`${v.label} integrity ${Math.round(v.integrity * 100)} percent`}>
      <defs>
        <pattern id={`stripe-${v.var}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="3" height="6" fill="#F59E0B" />
        </pattern>
      </defs>
      <circle cx="26" cy="26" r={r} fill="none" stroke="#2A323C" strokeWidth="5" />
      <circle cx="26" cy="26" r={r} fill="none" stroke={inferred ? `url(#stripe-${v.var})` : s.stroke} strokeWidth="5" strokeDasharray={`${c * v.integrity} ${c}`} transform="rotate(-90 26 26)" />
      <text x="26" y="30" textAnchor="middle" fontSize="11" fill="currentColor" className="font-mono">{Math.round(v.integrity * 100)}</text>
    </svg>
  );
}

const fmt = (x: number): string => (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(2));

/** Sensor Truth Check: is a reading a physical change or a lying sensor? */
export default function IntegrityPage() {
  const { data, error, loading, reload } = useFetch(() => api.integrity());
  useEffect(() => {
    const id = window.setInterval(() => { if (!document.hidden) reload(); }, 4000); // no polling in a hidden tab
    return () => window.clearInterval(id);
  }, [reload]);

  return (
    <div className="grid gap-3 p-3">
      <Panel
        title="Sensor Truth Check"
        action={
          <Button className="h-7 px-2 text-xs" onClick={reload} loading={loading} aria-label="Run sensor check now" title="Re-run the check now (it also refreshes every 4 s). To inject a sensor fault into the simulator use Break a Sensor in the top bar.">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Run sensor check
          </Button>
        }
      >
        <p className="mb-3 text-xs text-muted">
          Each reading is checked against the causal model: do its causes explain it, and do the sensors it drives agree with it? Readings that only the sensor
          itself supports are flagged and replaced by a model-inferred value (<b>Inferred (model)</b>) before any recommendation is computed. Physical faults
          are not flagged, because the rest of the machine confirms them.
        </p>
        {loading && !data && <Skeleton className="h-48" />}
        {error && !data && <ErrorState message={error} onRetry={reload} />}
        {data && data.status === "insufficient_data" && <EmptyState title="Collecting data" hint="The check needs 40 observed steps." />}
        {data && data.status === "ready" && (
          <>
            <div className="mb-3 flex flex-wrap gap-2 text-xs" role="status">
              <Chip tone="success">{data.trusted.length} trusted</Chip>
              <Chip tone="warning">{data.imputed.length} using inferred value</Chip>
              <Chip tone="danger">{data.excluded.length} excluded</Chip>
              {data.injected_sensor_faults.map((f) => (
                <Chip key={`${f.var}-${f.start_t}`} title={data.injected_note}>simulator: {f.var.replaceAll("_", " ")} {f.kind} from t={f.start_t}</Chip>
              ))}
            </div>
            <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {data.sensors.map((v) => {
                const s = STATUS[v.status];
                return (
                  <li key={v.var} className="flex gap-3 rounded-panel border border-border p-3">
                    <Ring v={v} />
                    <div className="min-w-0 text-xs">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">{v.label} <Chip tone={s.tone}>{s.text}</Chip></p>
                      <p className="mt-1 text-muted">
                        Observed <Mono>{fmt(v.reported)}</Mono>{v.unit}
                        {v.imputed !== null && (
                          <> · <span className="inline-block px-1 text-warning" style={{ borderBottom: "3px solid transparent", borderImage: "repeating-linear-gradient(45deg,#F59E0B 0 4px,transparent 4px 8px) 3" }}>Inferred (model) <Mono>{fmt(v.imputed)}</Mono>{v.unit}</span></>
                        )}
                      </p>
                      <p className="mt-1">{v.reason}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Panel>
    </div>
  );
}

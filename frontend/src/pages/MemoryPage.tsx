import { useState } from "react";
import { Chip, EmptyState, ErrorState, Mono, Panel, Skeleton } from "../components/ui";
import { api } from "../lib/api";
import type { FingerprintEntry } from "../lib/types";
import { useFetch } from "../lib/useFetch";

const COLORS: Record<string, string> = {
  coolant_degradation: "#22D3EE",
  bearing_wear_acceleration: "#A78BFA",
  load_spike: "#F59E0B",
  lubricant_leak: "#34D399",
};
const color = (k: string): string => COLORS[k] ?? "#8A94A3";
const nice = (v: string): string => v.replaceAll("_", " ");

function Map2D({ entries, selected, onSelect }: { entries: FingerprintEntry[]; selected: string | null; onSelect: (id: string) => void }) {
  const xs = entries.map((e) => e.x ?? 0);
  const ys = entries.map((e) => e.y ?? 0);
  const scale = (v: number, all: number[]): number => 20 + (360 * (v - Math.min(...all))) / (Math.max(...all) - Math.min(...all) || 1);
  return (
    <svg viewBox="0 0 400 400" className="w-full max-w-xl" role="group" aria-label="Map of past incidents">
      {entries.map((e) => (
        <circle
          key={e.id}
          cx={scale(e.x ?? 0, xs)}
          cy={scale(e.y ?? 0, ys)}
          r={selected === e.id ? 10 : 7}
          fill={color(e.kind)}
          stroke={selected === e.id ? "currentColor" : "none"}
          strokeWidth="2"
          tabIndex={0}
          role="button"
          aria-label={`Incident ${e.id}, ${nice(e.kind)}`}
          className="cursor-pointer"
          onClick={() => onSelect(e.id)}
          onKeyDown={(k) => k.key === "Enter" && onSelect(e.id)}
        />
      ))}
    </svg>
  );
}

function Detail({ title, e }: { title: string; e: FingerprintEntry["fingerprint"] }) {
  return (
    <div className="text-xs">
      <p className="text-sm font-medium">{title}</p>
      <p className="text-muted">First to move: <Mono>{e.root ? nice(e.root) : "—"}</Mono></p>
      <ol className="mt-1 list-decimal pl-4">
        {e.order.map(([v, t]) => <li key={v}>{nice(v)} <span className="text-muted">+{t} steps</span></li>)}
      </ol>
    </div>
  );
}

/** Failure memory: past incidents as a 2D map, with the current incident's resemblance. */
export default function MemoryPage() {
  const lib = useFetch(() => api.fingerprints());
  const live = useFetch(() => api.fingerprintMatch());
  const [selected, setSelected] = useState<string | null>(null);
  const entries = lib.data?.entries ?? [];
  const chosen = entries.find((e) => e.id === (selected ?? live.data?.match?.id)) ?? null;
  return (
    <div className="grid gap-3 p-3 xl:grid-cols-2">
      <Panel title="Failure memory · Observed">
        {lib.loading && <><p className="mb-2 text-xs text-muted">The first visit builds a library of simulated past incidents (about a minute).</p><Skeleton className="h-64" /></>}
        {lib.error && <ErrorState message={lib.error} onRetry={lib.reload} />}
        {lib.data && entries.length === 0 && <EmptyState title="No incidents remembered" hint="Verify a fix and the incident is stored here." />}
        {entries.length > 0 && (
          <>
            <div className="mb-2 flex flex-wrap gap-2 text-xs">
              {[...new Set(entries.map((e) => e.kind))].map((k) => (
                <Chip key={k}><span className="h-2 w-2 rounded-full" style={{ background: color(k) }} aria-hidden /> {nice(k)}</Chip>
              ))}
            </div>
            <Map2D entries={entries} selected={chosen?.id ?? null} onSelect={setSelected} />
            <p className="text-xs text-muted">Positions are a PCA of the fingerprint vectors: nearby points behaved alike. History is simulated unless marked live.</p>
          </>
        )}
      </Panel>
      <Panel title="Compare">
        {live.data && <p className="mb-2 text-sm" role="status">{live.data.message}</p>}
        {live.data?.note && <p className="mb-2 text-xs text-muted">{live.data.note}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          {live.data?.current && <Detail title="Now" e={live.data.current} />}
          {chosen && (
            <div>
              <Detail title={`Incident ${chosen.id} (${nice(chosen.kind)})`} e={chosen.fingerprint} />
              <p className="mt-2 text-xs">Fix then: <Mono>{chosen.fix_label}</Mono>{" "}
                {chosen.verified === true && <Chip tone="success">Verified (simulator)</Chip>}
                {chosen.verified === false && <Chip tone="danger">Did not prevent failure</Chip>}
              </p>
              <p className="text-xs text-muted">{chosen.source}</p>
            </div>
          )}
        </div>
        {!chosen && !live.data?.current && <EmptyState title="Select a point" hint="Click an incident on the map to see how it unfolded and what fixed it." />}
      </Panel>
    </div>
  );
}

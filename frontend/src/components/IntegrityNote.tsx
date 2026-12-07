import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { api } from "../lib/api";
import { useFetch } from "../lib/useFetch";
import { Mono } from "./ui";

const name = (v: string): string => v.replaceAll("_", " ");

/** Which sensors the recommendations rely on: trusted, replaced by inferred values, or excluded. Hidden while all are trusted. */
export function IntegrityNote({ onOpen }: { onOpen?: () => void }) {
  const { data, reload } = useFetch(() => api.integrity());
  useEffect(() => {
    const id = window.setInterval(reload, 5000);
    return () => window.clearInterval(id);
  }, [reload]);
  if (!data || data.status !== "ready" || (data.imputed.length === 0 && data.excluded.length === 0)) return null;
  return (
    <div
      role="status"
      className="rounded-panel border border-warning/40 p-3 text-xs"
      style={{ background: "repeating-linear-gradient(45deg,#F59E0B14,#F59E0B14 6px,transparent 6px,transparent 12px)" }}
    >
      <p className="mb-1 flex items-center gap-1 font-medium text-warning"><TriangleAlert className="h-3.5 w-3.5" aria-hidden /> Sensor integrity</p>
      {data.imputed.length > 0 && (
        <p>Using <b>Inferred (model)</b> values for: <Mono>{data.imputed.map(name).join(", ")}</Mono> (sensor fault suspected).</p>
      )}
      {data.excluded.length > 0 && <p>Ambiguous, check on site: <Mono>{data.excluded.map(name).join(", ")}</Mono>.</p>}
      <p className="text-muted">{data.trusted.length} other sensors trusted as reported.</p>
      {onOpen && <button type="button" onClick={onOpen} className="mt-1 text-cause underline">Details</button>}
    </div>
  );
}

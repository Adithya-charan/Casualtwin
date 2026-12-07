import { History } from "lucide-react";
import { useEffect } from "react";
import { api } from "../lib/api";
import { useFetch } from "../lib/useFetch";

/** "This looks like incident X" alert; shown only for a confident match to a past incident. */
export function MemoryNote({ onOpen }: { onOpen: () => void }) {
  const { data, reload } = useFetch(() => api.fingerprintMatch());
  useEffect(() => {
    const id = window.setInterval(reload, 6000);
    return () => window.clearInterval(id);
  }, [reload]);
  if (!data || data.status !== "match") return null;
  return (
    <div role="status" className="rounded-panel border border-cause/40 bg-cause/10 p-3 text-xs">
      <p className="mb-1 flex items-center gap-1 font-medium text-cause"><History className="h-3.5 w-3.5" aria-hidden /> Seen before</p>
      <p>{data.message}</p>
      <button type="button" onClick={onOpen} className="mt-1 text-cause underline">Open failure memory</button>
    </div>
  );
}

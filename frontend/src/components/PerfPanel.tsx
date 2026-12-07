import { Activity, Gauge, X } from "lucide-react";
import { usePerfStore } from "../state/perf";
import { useTwinStore } from "../state/stores";
import { Button, Mono } from "./ui";

const fmt = (n: number, d = 1): string => (Number.isFinite(n) ? n.toFixed(d) : "—");

/** Live render statistics. Every value is read from the running renderer; nothing is estimated. */
export function PerfPanel({ onClose }: { onClose: () => void }) {
  const p = usePerfStore();
  const lowQuality = useTwinStore((s) => s.lowQuality);
  const setLowQuality = useTwinStore((s) => s.setLowQuality);
  const hw = p.renderer === null ? "unknown (browser hides it)" : p.software ? "SOFTWARE rendering" : /nvidia|geforce|rtx/i.test(p.renderer) ? "NVIDIA GPU" : /intel/i.test(p.renderer) ? "Intel integrated GPU" : "GPU (other)";
  const row = (k: string, v: string) => (
    <div className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd><Mono>{v}</Mono></dd></div>
  );
  return (
    <aside aria-label="Performance monitor" className="absolute left-3 top-3 z-30 w-[280px] rounded-panel border border-border bg-surface/90 p-3 text-xs shadow-lg backdrop-blur-md">
      <header className="mb-2 flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Activity className="h-4 w-4" aria-hidden /> Performance</h3>
        <button type="button" aria-label="Close performance monitor" onClick={onClose} className="rounded p-1 text-muted hover:bg-surface2 hover:text-text"><X className="h-4 w-4" aria-hidden /></button>
      </header>
      <dl className="space-y-0.5">
        {row("FPS (animation frames)", fmt(p.fps))}
        {row("Frame time avg / worst", `${fmt(p.avgMs)} / ${fmt(p.worstMs)} ms`)}
        {row("Draw calls", String(p.calls))}
        {row("Triangles", p.triangles.toLocaleString())}
        {row("Geometries / textures", `${p.geometries} / ${p.textures}`)}
        {row("Canvas", `${p.canvas[0]}×${p.canvas[1]} @ ${fmt(p.dpr, 2)}x`)}
        {row("Zones loaded", `${p.zonesLoaded} / ${p.zonesTotal}`)}
        {row("Full-detail objects", `${p.detailOn} / ${p.detailTotal}`)}
        {row("Quality mode", lowQuality ? "low" : "high")}
      </dl>
      <div className="mt-2 border-t border-border pt-2">
        <p className="text-muted">Renderer</p>
        <p className="break-words font-mono text-[11px]">{p.renderer ?? "n/a"}</p>
        <p className={p.software ? "text-danger" : "text-muted"}>{hw}</p>
      </div>
      <div className="mt-2 border-t border-border pt-2">
        <p className="mb-1 text-muted">Render cost benchmark (independent of animation-frame throttling)</p>
        <Button className="h-7 px-2 text-xs" disabled={!p.runBench || p.benchRunning} onClick={() => p.runBench?.()}>
          <Gauge className="mr-1 h-3.5 w-3.5" aria-hidden /> {p.benchRunning ? "Running…" : "Run benchmark"}
        </Button>
        {p.bench && (
          <dl className="mt-1 space-y-0.5">
            {row("Typical frame", `${fmt(p.bench.steadyMs, 2)} ms`)}
            {row("With shadow refresh", `${fmt(p.bench.withShadowMs, 2)} ms`)}
            <p className="text-[10px] text-muted">Mean of {p.bench.frames} renders on this machine, in this browser, at this camera view.</p>
          </dl>
        )}
      </div>
      <label className="mt-2 flex items-center gap-2 border-t border-border pt-2">
        <input type="checkbox" checked={lowQuality} onChange={(e) => setLowQuality(e.target.checked)} /> Low quality (no shadows, 1x pixels)
      </label>
    </aside>
  );
}

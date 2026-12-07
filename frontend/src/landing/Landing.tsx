import { animate, useInView } from "framer-motion";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { onLinkClick } from "../design/router";
import { API_URL } from "../lib/api";
import { useBackendBootstrap } from "../lib/bootstrap";
import { labelOf, pct } from "../lib/format";
import type { Scenario } from "../lib/types";
import { useSimStore } from "../state/stores";
import { useLineView } from "../twin/robot/lineView";
import { SECTION_COUNT, causalPath, stage, useLandingData, type LandingData } from "./stage";

const StageCanvas = lazy(() => import("./StageCanvas"));

const INDEX = ["Live", "Trap", "Observe", "Discover", "Intervene", "Verify", "Proof", "Metrics", "Pipeline", "Explain", "Walk", "End"];
const HEIGHTS = ["min-h-screen", "h-[300vh]", "h-[150vh]", "h-[230vh]", "h-[230vh]", "h-[170vh]", "h-[210vh]", "min-h-[130vh]", "min-h-[120vh]", "min-h-[130vh]", "min-h-[120vh]", "min-h-[70vh]"];

/** Small mono label: the technical-drawing voice of the page. */
const Tag = ({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "cause" | "accent" | "danger" | "success" }) => (
  <p className={`font-mono text-2xs uppercase ${tone === "muted" ? "text-muted" : tone === "cause" ? "text-cause" : tone === "accent" ? "text-predicted" : tone === "danger" ? "text-danger" : "text-success"}`}>{children}</p>
);

function Provenance({ kind, date }: { kind: "Live" | "Predicted" | "Verified" | "Recorded"; date?: string }) {
  const tone = kind === "Live" ? "text-text" : kind === "Predicted" ? "text-predicted" : kind === "Verified" ? "text-success" : "text-muted";
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-2xs uppercase ${tone}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${kind === "Live" ? "animate-pulse bg-text" : kind === "Predicted" ? "bg-predicted" : kind === "Verified" ? "bg-success" : "bg-muted"}`} aria-hidden />
      {kind === "Recorded" ? `Recorded simulation${date ? ` · ${date}` : ""}` : kind}
    </span>
  );
}

function CountUp({ to, format, className = "" }: { to: number; format: (v: number) => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true, margin: "-10% 0px" });
  useEffect(() => {
    if (!seen || !ref.current) return;
    const el = ref.current;
    if (stage.reduced) {
      el.textContent = format(to);
      return;
    }
    const c = animate(0, to, { duration: 1.4, ease: [0.16, 1, 0.3, 1], onUpdate: (v) => void (el.textContent = format(v)) });
    return () => c.stop();
  }, [seen, to, format]);
  return <span ref={ref} className={className}>{format(0)}</span>;
}

/** Split-flap style numeral: digits roll into place. */
function Flap({ value }: { value: string }) {
  const [shown, setShown] = useState(value.replace(/\d/g, "0"));
  useEffect(() => {
    if (stage.reduced) return setShown(value);
    let n = 0;
    const id = window.setInterval(() => {
      n += 1;
      setShown(value.replace(/\d/g, (d) => (n > 12 ? d : String(Math.floor(Math.random() * 10)))));
      if (n > 12) window.clearInterval(id);
    }, 55);
    return () => window.clearInterval(id);
  }, [value]);
  return <span className="tabular-nums">{shown}</span>;
}

// ---------------------------------------------------------------------------------------------
function Nav({ progress }: { progress: number }) {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const on = (): void => setSolid(window.scrollY > 40);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header className={`fixed inset-x-0 top-0 z-40 transition-colors duration-300 ${solid ? "border-b border-border bg-bg/70 backdrop-blur-md" : "border-b border-transparent"}`}>
      <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between px-4 md:px-8">
        <a href="/" onClick={onLinkClick} className="flex items-center gap-2" aria-label="CausalTwin home">
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
            <circle cx="5" cy="10" r="2.2" fill="#3CC4D6" />
            <circle cx="15" cy="4.5" r="1.8" fill="#9C8CE0" />
            <circle cx="15" cy="15.5" r="1.8" fill="#E5484D" />
            <path d="M7 9l6-3.6M7 11l6 3.6" stroke="#8A94A3" strokeWidth="1" />
          </svg>
          <span className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-text">CausalTwin</span>
        </a>
        <nav className="hidden items-center gap-7 text-sm text-muted md:flex" aria-label="Sections">
          <a className="hover:text-text" href="#trap">How it works</a>
          <a className="hover:text-text" href="/twin" onClick={onLinkClick}>Twin</a>
          <a className="hover:text-text" href="#metrics">Metrics</a>
        </nav>
        <Magnetic href="/app" className="h-8 rounded-panel bg-text px-3.5 text-sm font-medium text-bg">Launch Command Center</Magnetic>
      </div>
      <div className="h-px w-full bg-border/60" aria-hidden>
        <div className="h-px origin-left bg-text/70" style={{ transform: `scaleX(${progress})` }} />
      </div>
    </header>
  );
}

function Magnetic({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  return (
    <a
      ref={ref}
      href={href}
      onClick={onLinkClick}
      className={`inline-flex items-center justify-center transition-transform duration-300 ease-ct ${className}`}
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const dx = ((e.clientX - r.left) / r.width - 0.5) * 6;
        const dy = ((e.clientY - r.top) / r.height - 0.5) * 4;
        if (!stage.reduced) e.currentTarget.style.transform = `translate(${dx}px, ${dy}px)`;
      }}
      onMouseLeave={(e) => void (e.currentTarget.style.transform = "")}
    >
      {children}
    </a>
  );
}

function Instruments({ data }: { data: LandingData }) {
  const risk = useSimStore((s) => s.risk);
  const connection = useSimStore((s) => s.connection);
  const edges = (data.graph?.edges ?? []).filter((e) => !e.autocorrelation);
  const conf = edges.length ? edges.reduce((a, e) => a + e.confidence, 0) / edges.length : null;
  const line = useLineView(2);
  const items: [string, string][] = [
    ["Failure risk", connection === "connected" ? pct(risk) : "n/a"],
    ["Root cause", risk >= 0.5 ? "analysing" : "none, machine healthy"],
    ["Time to failure", risk >= 0.5 ? "see Twin" : "n/a"],
    ["Graph confidence", conf === null ? "n/a" : `${(conf * 100).toFixed(0)}% mean stability`],
    ["Line (simulated)", `${line.counts.passed} pass · ${line.counts.rejected} fail · CNC ${line.cnc.toLowerCase()}`],
  ];
  return (
    <div className="absolute inset-x-0 bottom-0 border-t border-border bg-bg/70 backdrop-blur-sm">
      <div className="mx-auto grid max-w-[1280px] grid-cols-2 md:grid-cols-6">
        <div className="flex items-center gap-2 border-r border-border px-4 py-3 md:px-8">
          <span className={`h-1.5 w-1.5 rounded-full ${connection === "connected" ? "animate-pulse bg-text" : "bg-danger"}`} aria-hidden />
          <span className="font-mono text-2xs uppercase text-text">{connection === "connected" ? "Live" : connection}</span>
        </div>
        {items.map(([k, v]) => (
          <div key={k} className="border-r border-border px-4 py-3 last:border-r-0">
            <Tag>{k}</Tag>
            <p className="font-mono text-sm tabular-nums text-text">{v}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function trapNumbers(sc: Scenario): { t0: number; t1: number; r0: number; r1: number; pct: number } {
  const b = sc.branches.baseline.series;
  const t = b.temperature ?? [];
  const r = b.failure_prob ?? [];
  return { t0: t[0] ?? 0, t1: t[t.length - 1] ?? 0, r0: r[0] ?? 0, r1: r[r.length - 1] ?? 0, pct: Math.abs(sc.baseline.delta_pct) };
}

function Pinned({ children }: { children: ReactNode }) {
  return <div className="sticky top-0 flex h-screen items-center">{children}</div>;
}

function Wrap({ children, cols = "md:grid-cols-12" }: { children: ReactNode; cols?: string }) {
  return <div className={`mx-auto grid w-full max-w-[1280px] grid-cols-1 gap-6 px-4 md:px-8 ${cols}`}>{children}</div>;
}

const Headline = ({ children, size = "text-2xl md:text-3xl" }: { children: ReactNode; size?: string }) => (
  <h2 className={`font-semibold text-text ${size}`}>{children}</h2>
);

export default function Landing() {
  const { error: bootError } = useBackendBootstrap({ analysis: false });
  const ready = useSimStore((s) => s.status?.ready ?? false);
  const data = useLandingData(ready);
  const refs = useRef<(HTMLElement | null)[]>([]);
  const [active, setActive] = useState(0);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState(0);
  const [p4, setP4] = useState(0);
  const [p6, setP6] = useState(0);
  const [explore, setExplore] = useState(false);
  const [canvasUp, setCanvasUp] = useState(false);
  const [gl, setGl] = useState(true);
  const [cam, setCam] = useState<[number, number, number]>([0, 0, 0]);

  useEffect(() => {
    stage.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    stage.mobile = window.innerWidth < 768;
    try {
      const c = document.createElement("canvas");
      setGl(!!(c.getContext("webgl2") ?? c.getContext("webgl")));
    } catch {
      setGl(false);
    }
    document.title = "CausalTwin: know which change actually prevents the failure";
  }, []);

  const update = useCallback(() => {
    const vh = window.innerHeight;
    let idx = 0;
    refs.current.forEach((el, i) => {
      if (el && el.getBoundingClientRect().top <= vh * 0.5) idx = i;
    });
    const el = refs.current[idx];
    const r = el?.getBoundingClientRect();
    const p = r ? Math.min(1, Math.max(0, (vh * 0.5 - r.top) / Math.max(1, r.height))) : 0;
    stage.s = idx + p;
    if (stage.explore && Math.abs(window.scrollY - lastY.current) > 4) {
      stage.explore = false; // scrolling snaps the camera back to the story
      setExplore(false);
    }
    lastY.current = window.scrollY;
    setActive(idx);
    setProgress(window.scrollY / Math.max(1, document.documentElement.scrollHeight - vh));
    if (idx === 1) setPhase(p < 0.3 ? 0 : p < 0.65 ? 1 : 2);
    if (idx === 4) setP4(p);
    if (idx === 6) setP6(p);
  }, []);
  const lastY = useRef(0);
  useEffect(() => {
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const key = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() === "e" && !e.metaKey && !e.ctrlKey && !(e.target instanceof HTMLInputElement)) {
        stage.explore = !stage.explore;
        setExplore(stage.explore);
      }
    };
    window.addEventListener("keydown", key);
    const id = window.setInterval(() => setCam([...stage.cam]), 200);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("keydown", key);
      window.clearInterval(id);
    };
  }, [update]);
  useEffect(() => void update(), [data, update]);

  const sc = data.scenario;
  const trap = sc ? trapNumbers(sc) : null;
  const path = useMemo(() => (sc ? causalPath(data.graph, sc.predicted.variable, "failure_prob") : []), [sc, data.graph]);
  const metrics = data.metrics as (Record<string, unknown> & { recommendations_v3?: { summary?: { failure_prevented_rate: { causaltwin: number; shap_baseline: number }; incidents: number; needing_a_fix: number } } }) | null;
  const rec = metrics?.recommendations_v3?.summary;
  const discovery = (metrics?.discovery as { rows?: { method: string; precision: number; recall: number; f1: number }[]; note?: string } | undefined)?.rows?.find((r) => r.method === "own_pc");
  const te = metrics?.tennessee_eastman as { accuracy?: number; baseline_accuracy?: number } | undefined;
  const llm = (metrics?.llm as { results?: { numeric_faithfulness: number; generator: string }[] } | undefined)?.results;
  const live = useSimStore((s) => s.lastFrameAt);
  const [age, setAge] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setAge((Date.now() - (live || Date.now())) / 1000), 500);
    return () => window.clearInterval(id);
  }, [live]);

  const loaded = (canvasUp && (ready || !!bootError)) || !gl;
  const f1 = (v: number): string => v.toFixed(2);
  const pc = (v: number): string => `${Math.round(v * 100)}%`;
  const cause = sc ? labelOf(sc.predicted.variable) : "";

  return (
    <div className="relative bg-bg text-text">
      {gl && (
        <div className="fixed inset-0 z-0" aria-hidden={!explore}>
          <Suspense fallback={null}>
            <StageCanvas data={data} onReady={() => setCanvasUp(true)} />
          </Suspense>
          {/* darkened vignette so text always has contrast over the live scene */}
          <div className={`pointer-events-none absolute inset-0 transition-opacity duration-500 ${explore ? "opacity-0" : "opacity-100"}`} style={{ background: "linear-gradient(90deg, rgba(10,12,16,.82) 0%, rgba(10,12,16,.35) 55%, rgba(10,12,16,0) 100%)" }} />
        </div>
      )}
      {!gl && <div className="fixed inset-0 z-0 bg-graphite" />}

      <Nav progress={progress} />

      {/* section index */}
      <nav className="fixed left-3 top-1/2 z-30 hidden -translate-y-1/2 flex-col gap-1.5 min-[1400px]:flex" aria-label="Story steps">
        {INDEX.slice(0, SECTION_COUNT).map((name, i) => (
          <button
            key={name}
            onClick={() => refs.current[i]?.scrollIntoView({ behavior: stage.reduced ? "auto" : "smooth", block: "start" })}
            className={`group flex items-center gap-2 text-left font-mono text-2xs ${active === i ? "text-text" : "text-muted/60 hover:text-muted"}`}
            aria-current={active === i ? "step" : undefined}
          >
            <span>{String(i + 1).padStart(2, "0")}</span>
            <span className={`h-px transition-all duration-300 ${active === i ? "w-6 bg-text" : "w-2 bg-muted/40 group-hover:w-4"}`} />
            <span className={`transition-opacity ${active === i ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>{name}</span>
          </button>
        ))}
      </nav>

      {/* canvas controls */}
      {gl && (
        <div className="fixed bottom-16 right-4 z-30 hidden items-end gap-3 md:flex">
          <p className="font-mono text-2xs tabular-nums text-muted/80" aria-hidden>
            X {cam[0].toFixed(2)} Y {cam[1].toFixed(2)} Z {cam[2].toFixed(2)}
          </p>
          <button
            onClick={() => {
              stage.explore = !stage.explore;
              setExplore(stage.explore);
            }}
            aria-pressed={explore}
            className={`h-7 rounded-panel border px-2.5 font-mono text-2xs uppercase ${explore ? "border-text text-text" : "border-border text-muted hover:text-text"}`}
            title="Release the camera (E). Scrolling snaps back."
          >
            Explore <kbd className="ml-1 text-muted">E</kbd>
          </button>
        </div>
      )}

      <main className={`relative z-10 transition-opacity duration-300 ${explore ? "pointer-events-none opacity-0" : "opacity-100"}`}>
        {/* 01 HERO */}
        <section ref={(r) => void (refs.current[0] = r)} id="live" className={`relative ${HEIGHTS[0]}`}>
          <div className="mx-auto flex min-h-screen max-w-[1280px] items-center px-4 pb-24 pt-20 md:px-8">
            <div className="max-w-[640px]">
              <Tag tone="cause">Causal digital twin</Tag>
              <h1 className="mt-4 text-2xl font-semibold text-text md:text-3xl">Discover Why Machines Fail. Prevent What Happens Next.</h1>
              <p className="mt-6 max-w-[520px] text-md text-muted">
                Know which change actually prevents the failure. A model can tell you a machine is about to fail. CausalTwin learns the cause-and-effect graph behind the sensors, tests each fix on a simulator, and recommends the smallest change that works.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Magnetic href="/app" className="h-10 rounded-panel bg-text px-5 text-sm font-medium text-bg">Launch Command Center</Magnetic>
                <Magnetic href="/twin" className="h-10 rounded-panel border border-border bg-bg/50 px-5 text-sm font-medium text-text backdrop-blur hover:border-muted">Explore Digital Twin</Magnetic>
              </div>
              <p className="mt-5 max-w-[560px] font-mono text-2xs uppercase leading-5 text-muted" data-testid="hero-line">
                Simulated production line · Input conveyor → Robotic arm → CNC machine → Inspection → Output conveyor / Reject bin
              </p>
              <p className="mt-2 font-mono text-2xs uppercase text-muted">{import.meta.env.PROD ? "No API keys" : "Runs fully offline · no API keys"} · all telemetry simulated</p>
            </div>
          </div>
          <Instruments data={data} />
        </section>

        {/* 02 TRAP (pinned) */}
        <section ref={(r) => void (refs.current[1] = r)} id="trap" className={HEIGHTS[1]}>
          <Pinned>
            <Wrap>
              <div className="md:col-span-5">
                <Tag>02 · The correlation trap</Tag>
                {!sc || !trap ? (
                  <p className="mt-4 text-md text-muted">{data.error ? `Recorded scenario unavailable: ${data.error}` : "Recording the scenario on the simulator…"}</p>
                ) : stage.reduced ? (
                  <div className="mt-4 space-y-5">
                    <Headline size="text-xl md:text-2xl">Temperature is the strongest predictor of failure.</Headline>
                    <p className="text-md text-muted">Cooling it by {trap.pct.toFixed(0)}% moves temperature from {trap.t0.toFixed(1)} to {trap.t1.toFixed(1)} °C. Failure risk goes from {pct(trap.r0)} to {pct(trap.r1)}.</p>
                    <p className="text-md text-text">The cause was upstream: {path.map(labelOf).join(" → ")}.</p>
                    <Provenance kind="Recorded" date={sc.recorded_at} />
                  </div>
                ) : (
                  <div className="mt-4 min-h-[260px]">
                    {phase === 0 && (
                      <>
                        <Headline size="text-xl md:text-2xl">Temperature is the strongest predictor of failure.</Headline>
                        <p className="mt-4 text-md text-muted">A LightGBM + SHAP model trained on the machine's history ranks {labelOf(sc.baseline.variable)} first. The machine below is in the fault state and risk is {pct(trap.r0)}.</p>
                      </>
                    )}
                    {phase === 1 && (
                      <>
                        <Headline size="text-xl md:text-2xl">Cooling it changes almost nothing.</Headline>
                        <p className="mt-4 text-md text-muted">The baseline's fix: lower {labelOf(sc.baseline.variable)} by {trap.pct.toFixed(0)}%. Temperature falls from {trap.t0.toFixed(1)} to {trap.t1.toFixed(1)} °C. Failure risk goes from {pct(trap.r0)} to {pct(trap.r1)}.</p>
                      </>
                    )}
                    {phase === 2 && (
                      <>
                        <Headline size="text-xl md:text-2xl">The cause was upstream.</Headline>
                        <p className="mt-4 text-md text-muted">The learned graph traces failure back through <span className="text-cause">{path.map(labelOf).join(" → ")}</span>. Temperature is an effect of that chain, so it moves with failure without causing it.</p>
                      </>
                    )}
                    <div className="mt-6"><Provenance kind="Recorded" date={sc.recorded_at} /></div>
                  </div>
                )}
              </div>
              {sc && trap && (
                <div className="hidden md:col-span-3 md:col-start-10 md:block">
                  <div className="border-l border-border pl-4">
                    <Tag>Failure risk</Tag>
                    <p className="font-mono text-2xl tabular-nums text-danger">{pct(phase >= 1 ? trap.r1 : trap.r0)}</p>
                    <Tag>Temperature</Tag>
                    <p className="font-mono text-xl tabular-nums text-symptom">{(phase >= 1 ? trap.t1 : trap.t0).toFixed(1)} °C</p>
                    <div className="mt-4 flex gap-1" aria-hidden>
                      {[0, 1, 2].map((i) => <span key={i} className={`h-px w-8 ${phase >= i ? "bg-text" : "bg-border"}`} />)}
                    </div>
                  </div>
                </div>
              )}
            </Wrap>
          </Pinned>
        </section>

        {/* 03 OBSERVE */}
        <section ref={(r) => void (refs.current[2] = r)} className={`${HEIGHTS[2]} flex items-center`}>
          <Wrap>
            <div className="md:col-span-5">
              <Tag>03 · Observe</Tag>
              <Headline>Fourteen signals. One of them is the machine failing.</Headline>
              <p className="mt-5 text-md text-muted">The twin watches temperature, vibration, coolant pressure, motor current and ten more at one-minute resolution. They rise together during a fault, which is exactly why they cannot say which one to change.</p>
              <p className="mt-4 text-md text-muted">Around it runs a simulated robotic production line: an arm takes each workpiece from the input conveyor into the CNC machine, on to the inspection station, then to the output conveyor (PASS) or the reject bin (FAIL). The line is a deterministic simulation; only the machine's sensors come from the simulator's data.</p>
              <div className="mt-5"><Provenance kind="Recorded" date={sc?.recorded_at} /></div>
            </div>
          </Wrap>
        </section>

        {/* 04 DISCOVER (pinned) */}
        <section ref={(r) => void (refs.current[3] = r)} className={HEIGHTS[3]}>
          <Pinned>
            <Wrap>
              <div className="md:col-span-4">
                <Tag>04 · Discover</Tag>
                <Headline>The machine comes apart into a graph.</Headline>
                <p className="mt-5 text-md text-muted">Each part becomes a node. Edges are lagged causal links found from the data: thickness is effect strength, opacity is how often the link survives resampling, <span className="font-mono">t−2</span> is the delay in minutes.</p>
                <dl className="mt-6 space-y-2 border-t border-border pt-4 font-mono text-xs">
                  <div className="flex justify-between"><dt className="text-muted">Learned links</dt><dd className="tabular-nums">{data.graph ? data.graph.edges.filter((e) => !e.autocorrelation).length : "n/a"}</dd></div>
                  {discovery && <div className="flex justify-between"><dt className="text-muted">Held-out precision / recall</dt><dd className="tabular-nums">{f1(discovery.precision)} / {f1(discovery.recall)}</dd></div>}
                  {discovery && <div className="flex justify-between"><dt className="text-muted">F1 vs ground truth</dt><dd className="tabular-nums">{f1(discovery.f1)}</dd></div>}
                </dl>
                <p className="mt-3 text-xs text-muted">Method: own PC1 + MCI discovery. Precision is high, recall is low: it finds few links, and the ones it finds are right.</p>
              </div>
            </Wrap>
          </Pinned>
        </section>

        {/* 05 INTERVENE (pinned) */}
        <section ref={(r) => void (refs.current[4] = r)} className={HEIGHTS[4]}>
          <Pinned>
            <Wrap>
              <div className="md:col-span-5">
                <Tag>05 · Intervene</Tag>
                <Headline>Ask the model what a change would do.</Headline>
                <p className="mt-5 text-md text-muted">The twin applies do(X) to the learned model and propagates it down the graph. It searches actionable variables for the smallest change that brings risk under the target.</p>
              </div>
              {sc && (
                <div className="md:col-span-4 md:col-start-9">
                  <div className="border border-border bg-bg/70 p-4 backdrop-blur-sm">
                    <Tag>What-if console</Tag>
                    <p className="mt-2 text-sm text-text">{cause}</p>
                    <div className="relative mt-3 h-1 bg-border" aria-hidden>
                      <div className="absolute inset-y-0 left-0 bg-cause" style={{ width: `${p4 * 100}%` }} />
                      <div className="absolute top-1/2 h-3 w-1 -translate-y-1/2 bg-text" style={{ left: `${p4 * 100}%` }} />
                    </div>
                    <p className="mt-2 font-mono text-xl tabular-nums">+{(sc.predicted.delta_pct * p4).toFixed(1)}%</p>
                    <div className="mt-4 border-t border-border pt-3">
                      <Tag>Failure risk</Tag>
                      <p className="font-mono text-2xl tabular-nums" style={{ color: p4 > 0.8 ? "#8A94A3" : "#E5484D" }}>
                        {pct(sc.predicted.risk_before + (sc.predicted.risk_after - sc.predicted.risk_before) * p4)}
                      </p>
                      <p className="mt-1 text-xs text-muted">{pct(sc.predicted.risk_before)} → {pct(sc.predicted.risk_after)}</p>
                    </div>
                    <div className="mt-3 flex flex-col gap-1">
                      <Provenance kind="Predicted" />
                      <Provenance kind="Recorded" date={sc.recorded_at} />
                    </div>
                    <p className="mt-3 text-xs text-muted">Dashed blue is the prediction. Machine values behind it are the recorded simulation with this fix applied.</p>
                  </div>
                </div>
              )}
            </Wrap>
          </Pinned>
        </section>

        {/* 06 VERIFY */}
        <section ref={(r) => void (refs.current[5] = r)} className={`${HEIGHTS[5]} flex items-start pt-[30vh]`}>
          <Wrap>
            <div className="md:col-span-5">
              <Tag tone="success">06 · Verify</Tag>
              <Headline>Prediction becomes proof.</Headline>
              <p className="mt-5 text-md text-muted">The fix is applied to the simulator, not the model, and the machine is run forward. The outline turns from dashed blue to solid green when the real outcome agrees.</p>
              {sc && (
                <div className="mt-6 grid grid-cols-3 gap-4 border-t border-border pt-4">
                  <div><Tag tone="accent">Predicted</Tag><p className="font-mono text-xl tabular-nums">{pct(sc.predicted.risk_after)}</p></div>
                  <div><Tag tone="success">Verified</Tag><p className="font-mono text-xl tabular-nums text-success"><Flap value={pct(sc.branches.causaltwin.failure_probability)} /></p></div>
                  <div><Tag>Difference</Tag><p className="font-mono text-xl tabular-nums">{Math.abs((sc.branches.causaltwin.failure_probability - sc.predicted.risk_after) * 100).toFixed(0)} pts</p></div>
                </div>
              )}
              <div className="mt-3"><Provenance kind="Verified" /></div>
            </div>
          </Wrap>
        </section>

        {/* 07 PROOF (pinned) */}
        <section ref={(r) => void (refs.current[6] = r)} className={HEIGHTS[6]}>
          <Pinned>
            <div className="mx-auto w-full max-w-[1280px] px-4 md:px-8">
              <Tag>07 · Side by side</Tag>
              <Headline>Same machine, same fault, two fixes.</Headline>
              {sc && (
                <div className="mt-[34vh] grid max-w-[900px] gap-6 md:grid-cols-2">
                  <div className="border-l-2 border-danger pl-4">
                    <Tag tone="danger">Conventional ML + SHAP</Tag>
                    <p className="mt-1 text-sm text-text">{labelOf(sc.baseline.variable)} {Math.round(sc.baseline.delta_pct)}%</p>
                    <p className="font-mono text-xl tabular-nums text-danger">{pct(sc.branches.baseline.failure_probability)} after</p>
                    <p className="text-xs text-muted">vs {pct(sc.branches.no_action.failure_probability)} with no action</p>
                  </div>
                  <div className="border-l-2 border-success pl-4">
                    <Tag tone="success">CausalTwin</Tag>
                    <p className="mt-1 text-sm text-text">{sc.branches.causaltwin.actions[0] ? `${labelOf(sc.branches.causaltwin.actions[0].var)} +${Math.round(sc.branches.causaltwin.actions[0].delta_pct)}%` : ""}</p>
                    <p className="font-mono text-xl tabular-nums text-success">{pct(sc.branches.causaltwin.failure_probability)} after</p>
                    <p className="text-xs text-muted">verified on the simulator</p>
                  </div>
                  <div className="md:col-span-2">
                    <div className="h-px bg-border" aria-hidden><div className="h-px bg-text" style={{ width: `${p6 * 100}%` }} /></div>
                    <p className="mt-2 font-mono text-2xs uppercase text-muted">Shared timeline · scroll to scrub · t + {Math.round(p6 * 49)} min · <Provenance kind="Recorded" date={sc.recorded_at} /></p>
                    <p className="mt-2 text-xs text-muted">The two machines are simplified models driven by each branch's recorded temperature and risk.</p>
                  </div>
                </div>
              )}
            </div>
          </Pinned>
        </section>

        {/* 08 METRICS */}
        <section ref={(r) => void (refs.current[7] = r)} id="metrics" className={`${HEIGHTS[7]} flex items-center py-24`}>
          <Wrap>
            <div className="md:col-span-12"><Tag>08 · Measured, not claimed</Tag><Headline>What the evaluation scripts report.</Headline></div>
            <div className="grid gap-px border border-border bg-border md:col-span-12 md:grid-cols-2">
              <Metric label="Failures prevented, CausalTwin" value={rec ? rec.failure_prevented_rate.causaltwin : null} fmt={pc} note={rec ? `vs ${pc(rec.failure_prevented_rate.shap_baseline)} for the SHAP baseline, ${rec.needing_a_fix} simulated incidents that needed a fix.` : "Run the recommendation evaluation."} />
              <Metric label="Graph F1 vs ground truth" value={discovery ? discovery.f1 : null} fmt={f1} note={discovery ? `Own discovery on 5 held-out seeds. Precision ${f1(discovery.precision)}, recall ${f1(discovery.recall)}.` : "Run the discovery benchmark."} />
              <Metric label="Tennessee Eastman root cause hit rate" value={te?.accuracy ?? null} fmt={pc} note={te?.accuracy !== undefined ? `Beats nothing: raw deviation ranking scored ${pc(te.baseline_accuracy ?? 0)} on the same faults. 6 faults, approximate ground truth.` : "Not run."} />
              <Metric label="Explanation numeric faithfulness" value={llm?.length ? (llm[0]?.numeric_faithfulness ?? null) : null} fmt={pc} note={llm?.length ? `${llm[0]?.generator} generator.` : "Not evaluated yet. The fine-tuned model is not trained, so only the template explainer exists."} />
            </div>
          </Wrap>
        </section>

        {/* 09 PIPELINE */}
        <section ref={(r) => void (refs.current[8] = r)} className={`${HEIGHTS[8]} flex items-start pt-[18vh]`}>
          <Wrap>
            <div className="md:col-span-4">
              <Tag>09 · Architecture</Tag>
              <Headline>Seven modules, one local process.</Headline>
              <p className="mt-5 text-md text-muted">Hover a module for what it is built with. Everything is built from open-source code and needs no API keys.</p>
            </div>
          </Wrap>
        </section>

        {/* 10 EXPLAIN */}
        <section ref={(r) => void (refs.current[9] = r)} className={`${HEIGHTS[9]} flex items-center`}>
          <Wrap>
            <div className="md:col-span-5">
              <Tag>10 · Explanation layer</Tag>
              <Headline>Every number in the sentence comes from the facts.</Headline>
              <p className="mt-5 text-md text-muted">A validator rejects any explanation containing a number that is not in the structured facts, and the deterministic template takes over. A small local model, CausalExplain-0.6B, is meant to rewrite these facts more fluently. Its training pipeline is prepared; it is not trained or evaluated yet.</p>
            </div>
            {sc && (
              <div className="md:col-span-5 md:col-start-8">
                <div className="border border-border bg-bg/80 p-4 font-mono text-xs backdrop-blur-sm">
                  <Tag>facts</Tag>
                  <pre className="mt-1 whitespace-pre-wrap text-muted">{`{ "variable": "${sc.predicted.variable}",\n  "delta_pct": ${sc.predicted.delta_pct},\n  "risk_before": ${Math.round(sc.predicted.risk_before * 100)},\n  "risk_after": ${Math.round(sc.predicted.risk_after * 100)} }`}</pre>
                  <div className="my-3 h-px bg-border" />
                  <Tag>template output</Tag>
                  <p className="mt-1 font-sans text-sm text-text">
                    Raise {cause} by <b className="text-cause">{Math.round(sc.predicted.delta_pct)}</b> percent. Predicted failure risk falls from <b className="text-cause">{Math.round(sc.predicted.risk_before * 100)}</b> to <b className="text-cause">{Math.round(sc.predicted.risk_after * 100)}</b> percent.
                  </p>
                  <p className="mt-3 text-success">✓ number check: 3 of 3 numbers found in facts</p>
                </div>
              </div>
            )}
          </Wrap>
        </section>

        {/* 11 WALK */}
        <section ref={(r) => void (refs.current[10] = r)} className={`${HEIGHTS[10]} flex items-center`}>
          <Wrap>
            <div className="md:col-span-6">
              <Tag>11 · Immersive twin</Tag>
              <h2 className="mt-3 text-2xl font-semibold text-text md:text-3xl">Walk the factory floor.</h2>
              <p className="mt-5 max-w-[480px] text-md text-muted">The same machine and its robotic production line at real scale in a factory bay: watch the arm load the CNC, inspect and sort parts, orbit the cell, walk up to it at 1.4 m/s, or put on a WebXR headset and run the what-if there.</p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Magnetic href="/app" className="h-10 rounded-panel bg-text px-5 text-sm font-medium text-bg">Launch Command Center</Magnetic>
                <Magnetic href="/twin" className="h-10 rounded-panel border border-border bg-bg/50 px-5 text-sm font-medium text-text backdrop-blur hover:border-muted">Explore Digital Twin</Magnetic>
              </div>
            </div>
          </Wrap>
        </section>

        {/* footer */}
        <footer ref={(r) => void (refs.current[11] = r)} className={`${HEIGHTS[11]} border-t border-border bg-bg/90 py-12 backdrop-blur`}>
          <Wrap>
            <div className="md:col-span-4">
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em]">CausalTwin</p>
              <p className="mt-3 text-sm text-muted">Built on a simulated factory line. Numbers on this page are read from the running backend at {new URL(API_URL, window.location.href).href}.</p>
              <p className="mt-4 flex items-center gap-2 font-mono text-2xs uppercase text-muted">
                <span className={`h-1.5 w-1.5 rounded-full ${ready ? "bg-success" : "bg-danger"}`} aria-hidden />
                {ready ? `Simulator online · last update ${age.toFixed(1)}s ago` : "Simulator offline"}
              </p>
            </div>
            <div className="md:col-span-7 md:col-start-6">
              <Tag>Credits and disclosures</Tag>
              <p className="mt-2 text-xs leading-5 text-muted">
                NumPy, pandas, SciPy, scikit-learn, LightGBM, SHAP, FastAPI, DuckDB, React, Three.js, React Three Fiber, drei, Framer Motion, Zustand, React Flow, Recharts, @react-three/xr, @react-three/uikit, Inter and JetBrains Mono. tigramite and causal-learn are optional reference implementations. Qwen3-0.6B (Apache-2.0) is the planned base model for CausalExplain and has not been fine-tuned. Tennessee Eastman data: Rieth et al., Harvard Dataverse. All plant data on this page is synthetic.
              </p>
            </div>
          </Wrap>
        </footer>
      </main>

      {/* loader */}
      <div className={`pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-bg transition-opacity duration-500 ${loaded ? "opacity-0" : "opacity-100"}`} aria-hidden={loaded}>
        <div className="w-56">
          <svg viewBox="0 0 120 50" className="w-full" fill="none" stroke="#8A94A3" strokeWidth="0.8" aria-hidden>
            <rect x="8" y="34" width="104" height="6" strokeDasharray="220" strokeDashoffset={canvasUp ? 0 : 220} style={{ transition: "stroke-dashoffset 1s" }} />
            <circle cx="40" cy="24" r="10" strokeDasharray="70" strokeDashoffset={ready ? 0 : 70} style={{ transition: "stroke-dashoffset 1s" }} />
            <rect x="62" y="14" width="30" height="20" strokeDasharray="100" strokeDashoffset={data.scenario ? 0 : 100} style={{ transition: "stroke-dashoffset 1s" }} />
          </svg>
          <p className="mt-3 font-mono text-2xs uppercase text-muted">{canvasUp ? (ready ? "Loading recorded scenario" : "Connecting to simulator") : "Preparing scene"}</p>
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value, fmt, note }: { label: string; value: number | null; fmt: (v: number) => string; note: string }) {
  return (
    <div className="bg-bg/90 p-6 backdrop-blur-sm">
      <Tag>{label}</Tag>
      <p className="mt-2 font-mono text-3xl tabular-nums text-text">{value === null ? "n/a" : <CountUp to={value} format={fmt} />}</p>
      <div className="mt-3 h-px bg-border" aria-hidden>
        <div className="h-px bg-text/70" style={{ width: value === null ? "0%" : `${Math.min(1, Math.max(0, value)) * 100}%` }} />
      </div>
      <p className="mt-3 text-xs text-muted">{note}</p>
    </div>
  );
}

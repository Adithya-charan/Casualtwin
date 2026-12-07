import { useState } from "react";
import { Button, Chip, ErrorState, Mono, Panel } from "../components/ui";
import { api } from "../lib/api";
import type { CourtExperiment, CourtRuling } from "../lib/types";

const VARS = ["ambient_temp", "load", "lubricant_level", "coolant_pressure", "coolant_flow", "motor_current", "rpm", "temperature", "vibration", "bearing_wear", "acoustic_noise", "power_draw", "failure_prob"];
const nice = (v: string): string => v.replaceAll("_", " ");
const STAMP = {
  supported: { text: "SUPPORTED", color: "#34D399" },
  contradicted: { text: "CONTRADICTED", color: "#F43F5E" },
  insufficient_evidence: { text: "INSUFFICIENT EVIDENCE", color: "#F59E0B" },
} as const;
const field = "h-8 rounded border border-border bg-surface2 px-2 text-sm";

/** State a belief about cause and effect; the twin rules on it with evidence. */
export default function CourtPage() {
  const [source, setSource] = useState("temperature");
  const [target, setTarget] = useState("failure_prob");
  const [lag, setLag] = useState(5);
  const [text, setText] = useState("");
  const [ruling, setRuling] = useState<CourtRuling | null>(null);
  const [result, setResult] = useState<CourtExperiment | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const guard = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const judge = (body: Parameters<typeof api.judge>[0]) =>
    guard(async () => {
      setRuling(null);
      setResult(null);
      setSaved(false);
      setConfirmSave(false);
      const r = await api.judge(body);
      setRuling(r);
      setSource(r.hypothesis.source);
      setTarget(r.hypothesis.target);
      setLag(r.hypothesis.max_lag);
    });

  const h = ruling?.hypothesis;
  const exp = ruling?.experiment;
  return (
    <div className="grid gap-3 p-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <Panel title="State a hypothesis">
        <form className="flex flex-wrap items-center gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); void judge({ source, target, max_lag: lag }); }}>
          <select aria-label="Cause" value={source} onChange={(e) => setSource(e.target.value)} className={field}>
            {VARS.filter((v) => v !== "failure_prob").map((v) => <option key={v} value={v}>{nice(v)}</option>)}
          </select>
          causes
          <select aria-label="Effect" value={target} onChange={(e) => setTarget(e.target.value)} className={field}>
            {VARS.map((v) => <option key={v} value={v}>{nice(v)}</option>)}
          </select>
          within
          <input aria-label="Maximum lag in steps" type="number" min={1} max={10} value={lag} onChange={(e) => setLag(Number(e.target.value))} className={`${field} w-16`} />
          steps
          <Button type="submit" variant="primary" loading={busy}>Hear the case</Button>
        </form>
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void judge({ text }); }}>
          <input aria-label="Hypothesis as a sentence" value={text} onChange={(e) => setText(e.target.value)} placeholder="Or type: coolant pressure causes motor current" className={`${field} min-w-0 flex-1`} />
          <Button type="submit" disabled={busy || !text.trim()}>Parse and judge</Button>
        </form>
        <p className="mt-2 text-xs text-muted">Text is read by a simple keyword parser. Check the parsed hypothesis above the ruling.</p>
        {error && <div className="mt-2"><ErrorState message={error} onRetry={() => void judge({ source, target, max_lag: lag })} /></div>}
      </Panel>

      <Panel title="Ruling · Predicted (model)">
        {!ruling && <p className="text-sm text-muted">{busy ? "Gathering evidence…" : "No case heard yet."}</p>}
        {ruling && h && (
          <div className="space-y-3">
            <p className="text-sm">Parsed from {ruling.parsed_from}: <b>{h.text}</b></p>
            <p role="status" className="inline-block -rotate-2 rounded border-4 px-3 py-1 text-xl font-bold tracking-wider" style={{ color: STAMP[ruling.verdict].color, borderColor: STAMP[ruling.verdict].color }}>
              {STAMP[ruling.verdict].text}
            </p>
            <p className="text-sm">{ruling.reason}</p>
            <ul className="space-y-1 text-xs">
              {ruling.evidence.map((e) => (
                <li key={e.name} className="rounded-panel border border-border p-2">
                  <Chip tone={e.favours === null ? "muted" : e.favours ? "success" : "danger"}>{e.favours === null ? "no data" : e.favours ? "for" : "against"}</Chip>{" "}
                  <b>{e.name}</b>: <span className="text-muted">{e.detail}</span>
                </li>
              ))}
            </ul>
            {exp && (
              <div className="rounded-panel border border-border p-2 text-sm">
                <p>{exp.possible ? <>Experiment: change <Mono>{nice(exp.var ?? "")}</Mono> by <Mono>{exp.delta_pct}%</Mono>. {exp.reason}</> : exp.reason}</p>
                {exp.possible && exp.var && exp.delta_pct !== undefined && (
                  <Button className="mt-2" loading={busy} onClick={() => void guard(async () => setResult(await api.courtExperiment(h.source, h.target, exp.delta_pct as number)))}>Run suggested experiment</Button>
                )}
                {result && (
                  <p className="mt-2" role="status">
                    <Chip tone={result.effect_seen ? "success" : "warning"}>{result.label}</Chip>{" "}
                    {result.conclusive
                      ? <>{nice(h.target)} moved <Mono>{result.effect_sd}</Mono> healthy SD ({result.low} to {result.high}): {result.effect_seen ? "an effect is visible." : "no visible effect."}</>
                      : "Inconclusive: failure risk is already near zero on this healthy machine, so nothing could move it. Repeat while a fault is developing."}
                  </p>
                )}
              </div>
            )}
            {ruling.verdict === "supported" && (
              confirmSave && !saved ? (
                <div role="alertdialog" aria-label="Confirm operator constraint" className="space-y-2 rounded-panel border border-warning/50 bg-warning/10 p-2 text-xs">
                  <p>Add {nice(h.source)} → {nice(h.target)} as a required edge and re-learn the causal graph? Recommendations may change. Clear it later from the Causal Graph page.</p>
                  <div className="flex gap-2">
                    <Button variant="primary" loading={busy} onClick={() => void guard(async () => { await api.acceptHypothesis(h.source, h.target, ruling.evidence_lag); setSaved(true); setConfirmSave(false); })}>Confirm</Button>
                    <Button onClick={() => setConfirmSave(false)} disabled={busy}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <Button disabled={saved || busy} onClick={() => setConfirmSave(true)}>
                  {saved ? "Saved as a required edge" : "Save as operator constraint"}
                </Button>
              )
            )}
            <p className="text-xs text-muted">{ruling.note} Saving adds one required edge at the lag with the strongest evidence and re-learns the graph.</p>
          </div>
        )}
      </Panel>
    </div>
  );
}

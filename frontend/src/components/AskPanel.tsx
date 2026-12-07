import { Send, X } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { activeMachine } from "../lib/machine";
import type { AskContext, AskResponse } from "../lib/types";
import { Button, Chip, Mono, Panel } from "./ui";

/** Suggestions span every kind of question the assistant understands; each is only a starting point, any wording works. */
const GROUPS: { title: string; questions: string[] }[] = [
  { title: "Why", questions: ["Why is the machine overheating?", "Which variables contribute to this failure?", "Explain the root cause"] },
  { title: "What if", questions: ["What happens if coolant pressure increases by 5%?", "What if I reduce the machine load by 10%?"] },
  { title: "Fixes", questions: ["Which intervention has the lowest cost?", "Which fix is safest?", "Compare the available fixes"] },
  { title: "Time and safety", questions: ["Can this failure still be prevented?", "Is the recommended fix approved by the Safety Guardian?", "What limits were violated?"] },
  { title: "Graph and sensors", questions: ["Explain the relationship between temperature and coolant pressure", "Which sensor is potentially unreliable?"] },
  { title: "Machines and equipment", questions: ["Compare M-01 and M-02", "Why is the robot stopping?", "How does a robotic arm work?", "How does the CNC machine work?"] },
];

const SOURCE_NOTE: Record<string, string> = {
  equipment_docs: "General equipment documentation: not a reading from a real plant and not the state of any machine.",
  assistant: "No engine data was used for this reply.",
};

interface Turn { asked: string; answer: AskResponse; machine: string }

export function AskPanel() {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const context = useRef<AskContext | null>(null);
  const machine = activeMachine();

  const send = async (text: string): Promise<void> => {
    const asked = text.trim();
    if (!asked || busy) return;
    setBusy(true);
    setError(null);
    try {
      const answer = await api.ask(asked, context.current);
      context.current = answer.context ?? null;
      setTurns((t) => [...t.slice(-4), { asked, answer, machine }]);
      setQuestion("");
    } catch (e) {
      const msg = (e as Error).message;
      setError(/starting|503|not ready/i.test(msg) ? "The backend is still starting or training; try again in a moment." : /fetch|network|failed to/i.test(msg) ? "Cannot reach the backend. Check that it is running, then ask again." : `The question could not be answered: ${msg}`);
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    void send(question);
  };
  const clear = (): void => { setTurns([]); setError(null); context.current = null; };
  const last = turns[turns.length - 1];

  return (
    <Panel title="Ask CausalTwin">
      <p className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted" data-testid="ask-context">
        <Chip tone="muted">Answering for Machine {machine}</Chip>
        <span>the machine selected in the top bar. Answers use the platform's engines, never a guess; follow-up questions are understood.</span>
      </p>
      <form className="space-y-2" onSubmit={submit}>
        <label className="block text-xs text-muted" htmlFor="causal-query">
          Evidence-grounded operator question
        </label>
        <div className="flex gap-2">
          <input
            id="causal-query"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder={last ? "Ask a follow-up, e.g. “and for 10%?” or “why?”" : "Why is motor current high?"}
            className="min-w-0 flex-1 rounded-panel border border-border bg-surface2 px-3 py-2 text-sm text-text"
          />
          <Button type="submit" loading={busy} aria-label="Ask CausalTwin">
            <Send className="h-4 w-4" aria-hidden />
          </Button>
        </div>
      </form>
      {busy && <p role="status" className="mt-2 text-xs text-muted">Asking the engines…</p>}
      <div className="mt-2 space-y-1.5" aria-label="Example questions">
        {GROUPS.map((g) => (
          <div key={g.title} className="flex flex-wrap items-center gap-1">
            <span className="w-28 shrink-0 text-2xs uppercase tracking-[0.08em] text-muted">{g.title}</span>
            {g.questions.map((q) => (
              <button key={q} type="button" className="rounded border border-border px-2 py-1 text-left text-xs text-muted hover:text-text" onClick={() => setQuestion(q)}>
                {q}
              </button>
            ))}
          </div>
        ))}
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
      {turns.length > 0 && (
        <div className="mt-3 space-y-3 border-t border-border pt-3 text-sm" aria-live="polite">
          <div className="flex justify-end">
            <button type="button" aria-label="Clear answer" title="Clear" onClick={clear} className="rounded p-1 text-muted hover:bg-surface2 hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><X className="h-3.5 w-3.5" aria-hidden /></button>
          </div>
          {turns.map((t, i) => (
            <div key={`${i}-${t.asked}`} className="space-y-1.5" data-testid="ask-turn">
              <p className="text-xs text-muted">Q: {t.asked}</p>
              <p>{t.answer.text}</p>
              <p className="text-xs text-muted" data-testid="ask-source">
                Source: <Mono>{t.answer.source_label ?? t.answer.source}</Mono>
                {t.answer.kind ? <> · Intent: <Mono>{t.answer.kind}</Mono></> : null}
                {" · "}Machine {t.machine}
              </p>
              <p className="text-xs text-muted">
                {SOURCE_NOTE[t.answer.source] ?? "Computed by the platform's engines from this machine's simulator state; no language model was used. Predictions are model estimates, not measurements."}
              </p>
              {t.answer.needs_clarification && <p className="text-xs text-warning">I need a little more detail to answer this.</p>}
              {i === turns.length - 1 && (t.answer.follow_ups?.length ?? 0) > 0 && (
                <ul className="flex flex-wrap gap-1" aria-label="Suggested follow-up questions">
                  {t.answer.follow_ups!.map((f) => (
                    <li key={f}><button type="button" className="rounded border border-accent/50 px-2 py-1 text-xs text-text hover:bg-surface2" onClick={() => void send(f)}>{f}</button></li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

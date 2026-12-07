import dagre from "@dagrejs/dagre";
import { Table2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import ReactFlow, {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  type Edge,
  type EdgeMouseHandler,
  type Node,
  type NodeProps,
} from "reactflow";
import { Button, Chip, EmptyState, ErrorState, Mono, Panel, VarChip } from "../components/ui";
import { api } from "../lib/api";
import { fmtValue, labelOf, pct, VARIABLE_UNITS } from "../lib/format";
import type { CausalGraphData, GraphEdge, GraphNode } from "../lib/types";
import { edgeId, useGraphStore, useInterventionStore } from "../state/stores";
import { useRoles } from "../twin/useVisual";
import type { Role } from "../twin/componentMap";

const W = 156;
const H = 48;

interface NodeData {
  node: GraphNode;
  role: Role;
  selected: boolean;
}

const ROLE_STYLE: Record<Role, { border: string; bg: string; text: string }> = {
  cause: { border: "#22D3EE", bg: "rgba(34,211,238,0.10)", text: "#22D3EE" },
  path: { border: "#22D3EE", bg: "rgba(34,211,238,0.06)", text: "#E8ECF1" },
  symptom: { border: "#A78BFA", bg: "rgba(167,139,250,0.10)", text: "#A78BFA" },
  target: { border: "#F43F5E", bg: "rgba(244,63,94,0.12)", text: "#F43F5E" },
  none: { border: "#1E242C", bg: "#111418", text: "#E8ECF1" },
};

/** Node shapes encode type (never colour alone): square = cause/state, circle = symptom, hexagon = failure, dashed = not actionable, ghost = hidden confounder. */
function VarNode({ data }: NodeProps<NodeData>) {
  const { node, role, selected } = data;
  const st = ROLE_STYLE[role];
  const isTarget = node.id === "failure_prob" || node.id === "failure_event";
  const shape = isTarget ? "hexagon" : role === "symptom" ? "circle" : "square";
  return (
    <div
      title={`${node.id}${node.confounder ? " · confounder (may be hidden)" : ""}`}
      style={{
        width: W,
        height: H,
        borderColor: selected ? "#3B82F6" : st.border,
        background: node.confounder ? "transparent" : st.bg,
        color: st.text,
        borderStyle: node.actionable ? "solid" : "dashed",
        borderWidth: selected ? 2 : 1,
        opacity: node.confounder ? 0.7 : 1,
        clipPath: shape === "hexagon" ? "polygon(8% 0, 92% 0, 100% 50%, 92% 100%, 8% 100%, 0 50%)" : undefined,
        borderRadius: shape === "circle" ? 999 : shape === "square" ? 10 : 0,
      }}
      className="flex items-center justify-center gap-1 px-3 text-center text-xs font-medium leading-tight"
    >
      <Handle type="target" position={Position.Left} style={{ opacity: 0 }} />
      <span>{node.label}</span>
      <Handle type="source" position={Position.Right} style={{ opacity: 0 }} />
    </div>
  );
}

const nodeTypes = { variable: VarNode };

function layout(nodes: GraphNode[], edges: GraphEdge[]): Record<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 26, ranksep: 90 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, { width: W, height: H });
  for (const e of edges) if (e.source !== e.target) g.setEdge(e.source, e.target);
  dagre.layout(g);
  const out: Record<string, { x: number; y: number }> = {};
  for (const n of nodes) {
    const p = g.node(n.id);
    out[n.id] = { x: (p?.x ?? 0) - W / 2, y: (p?.y ?? 0) - H / 2 };
  }
  return out;
}

export default function CausalGraphPage({ focus }: { focus: string | null }) {
  const liveGraph = useGraphStore((s) => s.graph);
  const [source, setSource] = useState<"live" | "trained">("live");
  const [trained, setTrained] = useState<CausalGraphData | null>(null);
  const graph = source === "trained" && trained ? trained : liveGraph;
  const truth = useGraphStore((s) => s.truthEdges);
  const showTruth = useGraphStore((s) => s.showTruth);
  const toggleTruth = useGraphStore((s) => s.toggleTruth);
  const threshold = useGraphStore((s) => s.confidenceThreshold);
  const setThreshold = useGraphStore((s) => s.setThreshold);
  const selectedNode = useGraphStore((s) => s.selectedNode);
  const selectedEdge = useGraphStore((s) => s.selectedEdge);
  const selectNode = useGraphStore((s) => s.selectNode);
  const selectEdge = useGraphStore((s) => s.selectEdge);
  const setGraph = useGraphStore((s) => s.setGraph);
  const rootPath = useGraphStore((s) => s.rootCausePath);
  const roles = useRoles();
  const rec = useInterventionStore((s) => s.recommendation);

  const [method, setMethod] = useState("all");
  const [table, setTable] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; edge: GraphEdge } | null>(null);
  const [forbidden, setForbidden] = useState<{ source: string; target: string; lag?: number }[]>([]);
  const [required, setRequired] = useState<{ source: string; target: string; lag?: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (source !== "trained" || trained) return;
    api.graph("trained").then(setTrained).catch((e: Error) => setError(e.message));
  }, [source, trained]);

  // a live window dominated by fault data can lose most links; offer the trained graph then
  const liveLinks = (liveGraph?.edges ?? []).filter((e) => !e.autocorrelation).length;

  useEffect(() => {
    if (focus) selectNode(focus);
  }, [focus, selectNode]);

  const methods = useMemo(() => [...new Set((graph?.edges ?? []).flatMap((e) => e.methods))], [graph]);
  const edges = useMemo(
    () => (graph?.edges ?? []).filter((e) => !e.autocorrelation && e.confidence >= threshold && (method === "all" || e.methods.includes(method))),
    [graph, threshold, method],
  );
  const positions = useMemo(() => (graph ? layout(graph.nodes, edges) : {}), [graph, edges]);
  const activeIds = useMemo(() => new Set(rootPath.map(edgeId)), [rootPath]);
  const truthSet = useMemo(() => new Set((truth ?? []).map(edgeId)), [truth]);
  const foundSet = useMemo(() => new Set(edges.map(edgeId)), [edges]);

  const flowNodes: Node<NodeData>[] = useMemo(
    () =>
      (graph?.nodes ?? []).map((n) => ({
        id: n.id,
        type: "variable",
        position: positions[n.id] ?? { x: 0, y: 0 },
        data: { node: n, role: roles[n.id] ?? (n.id === "failure_prob" ? "target" : "none"), selected: selectedNode === n.id },
        draggable: true,
      })),
    [graph, positions, roles, selectedNode],
  );

  const flowEdges: Edge[] = useMemo(() => {
    const out: Edge[] = edges.map((e) => {
      const id = edgeId(e);
      const color = e.strength >= 0 ? "#38BDF8" : "#FB923C";
      const falsePos = showTruth && truth && !truthSet.has(id);
      return {
        id,
        source: e.source,
        target: e.target,
        label: `t−${e.lag}`,
        labelStyle: { fill: "#8A94A3", fontSize: 10, fontFamily: "JetBrains Mono, monospace" },
        labelBgStyle: { fill: "#111418" },
        labelBgPadding: [4, 2] as [number, number],
        className: activeIds.has(id) ? "edge-active" : undefined,
        animated: false,
        selected: selectedEdge === id,
        markerEnd: { type: MarkerType.ArrowClosed, color: falsePos ? "#EF4444" : color },
        style: {
          stroke: falsePos ? "#EF4444" : color,
          strokeWidth: 1 + Math.min(6, Math.abs(e.strength) * 20),
          opacity: 0.25 + 0.75 * e.confidence,
          strokeDasharray: activeIds.has(id) ? "8 4" : falsePos ? "2 4" : undefined,
        },
        data: e,
      };
    });
    if (showTruth && truth) {
      for (const t of truth) {
        const id = edgeId(t);
        if (foundSet.has(id)) continue;
        out.push({
          id: `truth:${id}`,
          source: t.source,
          target: t.target,
          label: `missed t−${t.lag}`,
          labelStyle: { fill: "#6B7280", fontSize: 9 },
          labelBgStyle: { fill: "#111418" },
          style: { stroke: "#6B7280", strokeDasharray: "3 5", strokeWidth: 1, opacity: 0.55 },
        });
      }
    }
    return out;
  }, [edges, activeIds, selectedEdge, showTruth, truth, truthSet, foundSet]);

  const onEdgeClick: EdgeMouseHandler = useCallback((_, e) => {
    if (!e.id.startsWith("truth:")) selectEdge(e.id);
    setMenu(null);
  }, [selectEdge]);

  const onEdgeContext: EdgeMouseHandler = useCallback((ev, e) => {
    ev.preventDefault();
    const data = e.data as GraphEdge | undefined;
    if (data) setMenu({ x: ev.clientX, y: ev.clientY, edge: data });
  }, []);

  const apply = async (f: typeof forbidden, r: typeof required): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await api.constraints(f, r);
      // POST /constraints reports accuracy only; the re-learned graph comes from GET /graph
      const [live, trainedG] = await Promise.all([api.graph("live"), api.graph("trained")]);
      setGraph(live);
      setTrained(trainedG);
      setForbidden(f);
      setRequired(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setMenu(null);
    }
  };

  if (!graph) return <EmptyState title="No causal graph yet" hint="The graph appears once the simulator has produced enough samples." />;
  const selEdge = edges.find((e) => edgeId(e) === selectedEdge) ?? null;
  const selNode = graph.nodes.find((n) => n.id === selectedNode) ?? null;
  const total = (truth ?? []).length;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center gap-3 rounded-panel border border-border bg-surface px-4 py-2 text-xs">
        <label className="flex items-center gap-2 text-muted">
          Min. stability <Mono className="w-9 text-text">{pct(threshold)}</Mono>
          <input type="range" min={0} max={1} step={0.05} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} aria-label="Minimum edge confidence" className="accent-accent" />
        </label>
        <label className="flex items-center gap-2 text-muted">
          Graph
          <select value={source} onChange={(e) => setSource(e.target.value as "live" | "trained")} className="rounded-panel border border-border bg-surface2 px-2 py-1 text-text" aria-label="Graph source">
            <option value="live">Live window</option>
            <option value="trained">Trained (healthy history)</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-muted">
          Method
          <select value={method} onChange={(e) => setMethod(e.target.value)} className="rounded-panel border border-border bg-surface2 px-2 py-1 text-text">
            <option value="all">Ensemble (all)</option>
            {methods.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={showTruth} onChange={toggleTruth} className="accent-accent" /> Ground-truth overlay
        </label>
        <Button variant="ghost" onClick={() => setTable((t) => !t)} aria-pressed={table}><Table2 className="h-4 w-4" aria-hidden /> Table view</Button>
        {(forbidden.length > 0 || required.length > 0) && (
          <>
            <Chip tone="warning">{forbidden.length} forbidden · {required.length} required</Chip>
            <Button variant="ghost" onClick={() => void apply([], [])} loading={busy}>Clear constraints</Button>
          </>
        )}
        <div className="ml-auto flex items-center gap-2 text-muted">
          {graph.accuracy && (
            <span>
              vs truth: P <Mono className="text-text">{pct(graph.accuracy.precision)}</Mono> · R <Mono className="text-text">{pct(graph.accuracy.recall)}</Mono> · F1 <Mono className="text-text">{graph.accuracy.f1.toFixed(2)}</Mono> · SHD <Mono className="text-text">{graph.accuracy.shd}</Mono>
              {showTruth && total > 0 && <> · truth edges <Mono className="text-text">{total}</Mono></>}
            </span>
          )}
        </div>
      </div>
      {source === "live" && liveLinks < 4 && (
        <p role="status" className="rounded-panel border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
          The live sliding window currently supports only {liveLinks} links (recent data is dominated by the fault, so many effects look constant). The twin keeps using its trained graph for recommendations; switch “Graph” to “Trained” to see it.
        </p>
      )}
      {error && <ErrorState message={error} onRetry={() => void apply(forbidden, required)} />}

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="relative min-h-[420px] overflow-hidden rounded-panel border border-border bg-graphite">
          {table ? (
            <div className="h-full overflow-auto p-3">
              <table className="w-full text-xs">
                <caption className="sr-only">Discovered causal links</caption>
                <thead className="text-left text-muted"><tr><th className="p-1">Cause</th><th>Effect</th><th>Lag</th><th>Strength</th><th>Stability</th><th>Methods</th></tr></thead>
                <tbody>
                  {edges.map((e) => (
                    <tr key={edgeId(e)} className="border-t border-border hover:bg-surface2" onClick={() => selectEdge(edgeId(e))}>
                      <td className="p-1">{labelOf(e.source)}</td><td>{labelOf(e.target)}</td><td><Mono>t−{e.lag}</Mono></td>
                      <td><Mono>{e.strength.toFixed(3)}</Mono></td><td><Mono>{pct(e.confidence)}</Mono></td><td>{e.methods.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.15 }}
              minZoom={0.3}
              maxZoom={1.8}
              proOptions={{ hideAttribution: true }}
              onNodeClick={(_, n) => { selectNode(n.id); selectEdge(null); }}
              onEdgeClick={onEdgeClick}
              onEdgeContextMenu={onEdgeContext}
              onPaneClick={() => { selectNode(null); selectEdge(null); setMenu(null); }}
            >
              <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#1E242C" />
              <Controls showInteractive={false} />
            </ReactFlow>
          )}
          <ul className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap gap-2 rounded-panel bg-surface/80 p-2 text-[11px] text-muted backdrop-blur">
            <li><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border border-cause" />Root cause</li>
            <li><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full border border-symptom" />Symptom</li>
            <li><span className="mr-1 inline-block h-2.5 w-2.5 border border-target" style={{ clipPath: "polygon(20% 0,80% 0,100% 50%,80% 100%,20% 100%,0 50%)" }} />Failure</li>
            <li><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border border-dashed border-muted" />Not actionable</li>
            <li><span className="mr-1 inline-block h-0.5 w-4 bg-edgepos align-middle" />Positive</li>
            <li><span className="mr-1 inline-block h-0.5 w-4 bg-edgeneg align-middle" />Negative</li>
          </ul>
          {menu && (
            <div style={{ left: menu.x, top: menu.y }} className="fixed z-50 w-56 rounded-panel border border-border bg-surface p-1 text-sm shadow-xl" role="menu">
              <p className="px-2 py-1 text-xs text-muted">{labelOf(menu.edge.source)} → {labelOf(menu.edge.target)} (t−{menu.edge.lag})</p>
              <button role="menuitem" type="button" className="w-full rounded px-2 py-1.5 text-left hover:bg-surface2" onClick={() => void apply([...forbidden, { source: menu.edge.source, target: menu.edge.target, lag: menu.edge.lag }], required)}>Mark impossible</button>
              <button role="menuitem" type="button" className="w-full rounded px-2 py-1.5 text-left hover:bg-surface2" onClick={() => void apply(forbidden, [...required, { source: menu.edge.source, target: menu.edge.target, lag: menu.edge.lag }])}>Mark required</button>
            </div>
          )}
        </div>

        <Panel title={selEdge ? "Link" : selNode ? "Variable" : "Inspector"} glass action={(selEdge || selNode) && <button type="button" aria-label="Close" onClick={() => { selectEdge(null); selectNode(null); }} className="text-muted hover:text-text"><X className="h-4 w-4" aria-hidden /></button>}>
          {selEdge ? <EdgeDetails e={selEdge} /> : selNode ? <NodeDetails n={selNode} edges={edges} onPick={selectNode} /> : (
            <div className="space-y-3 text-xs text-muted">
              <p>Click a variable or link to inspect it. Right-click a link to mark it impossible or required (operator knowledge); the graph is re-learned with that constraint.</p>
              {rec?.result.recommendations[0] && <p>Highlighted dashed path: the discovered chain from the root cause to failure.</p>}
              <p><Mono className="text-text">{graph.n_samples}</Mono> samples · <Mono className="text-text">{edges.length}</Mono> links shown · method <Mono className="text-text">{graph.method}</Mono></p>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

function EdgeDetails({ e }: { e: GraphEdge }) {
  const truth = useGraphStore((s) => s.truthEdges);
  const inTruth = truth?.some((t) => edgeId(t) === edgeId(e));
  return (
    <dl className="space-y-2 text-sm">
      <p className="font-medium">{labelOf(e.source)} → {labelOf(e.target)}</p>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <dt className="text-muted">Lag</dt><dd><Mono>{e.lag} steps</Mono></dd>
        <dt className="text-muted">Effect size</dt><dd><Mono>{e.strength.toFixed(3)}</Mono> ({e.strength >= 0 ? "positive" : "negative"})</dd>
        <dt className="text-muted">Stability</dt><dd><Mono>{pct(e.confidence)}</Mono></dd>
        <dt className="text-muted">p-value</dt><dd><Mono>{e.p_value < 0.001 ? "<0.001" : e.p_value.toFixed(3)}</Mono></dd>
        <dt className="text-muted">Methods</dt><dd>{e.methods.join(", ")}</dd>
        {truth && (<><dt className="text-muted">In ground truth</dt><dd>{inTruth ? <Chip tone="success">Yes</Chip> : <Chip tone="danger">No (false positive)</Chip>}</dd></>)}
      </div>
      {e.confidence < 0.6 && <Chip tone="warning">Low stability: treat with caution</Chip>}
    </dl>
  );
}

function NodeDetails({ n, edges, onPick }: { n: GraphNode; edges: GraphEdge[]; onPick: (id: string) => void }) {
  const parents = edges.filter((e) => e.target === n.id);
  const children = edges.filter((e) => e.source === n.id);
  return (
    <div className="space-y-3 text-sm">
      <div>
        <p className="font-medium" title={n.id}>{n.label}</p>
        <p className="text-xs text-muted"><Mono>{fmtValue(n.value, VARIABLE_UNITS[n.id])}</Mono> · nominal <Mono>{n.nominal}</Mono></p>
        <div className="mt-1 flex flex-wrap gap-1">
          {n.actionable ? <Chip tone="success">Actionable</Chip> : <Chip>Not actionable</Chip>}
          {n.confounder && <Chip tone="warning">Confounder</Chip>}
        </div>
      </div>
      <div className="text-xs"><p className="mb-1 text-muted">Caused by</p><div className="flex flex-wrap gap-1">{parents.length ? parents.map((e) => <VarChip key={edgeId(e)} v={e.source} label={`${labelOf(e.source)} (t−${e.lag})`} tone="cause" onClick={() => onPick(e.source)} />) : <span className="text-muted">no discovered parents</span>}</div></div>
      <div className="text-xs"><p className="mb-1 text-muted">Affects</p><div className="flex flex-wrap gap-1">{children.length ? children.map((e) => <VarChip key={edgeId(e)} v={e.target} label={`${labelOf(e.target)} (t−${e.lag})`} onClick={() => onPick(e.target)} />) : <span className="text-muted">no discovered children</span>}</div></div>
    </div>
  );
}

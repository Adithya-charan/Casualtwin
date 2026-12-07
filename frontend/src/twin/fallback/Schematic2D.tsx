import { motion } from "framer-motion";
import { labelOf } from "../../lib/format";
import { edgeId, useGraphStore, useSimStore, useTwinStore } from "../../state/stores";
import { COMPONENT_LIST, componentOfVariable } from "../componentMap";
import { useRoles, ROLE_COLOR } from "../useVisual";
import { useVisual } from "../useVisual";
import type { ComponentDef } from "../componentMap";

function Node({ c }: { c: ComponentDef }) {
  const vis = useVisual(c.id);
  const select = useTwinStore((s) => s.setSelected);
  const hover = useTwinStore((s) => s.setHovered);
  const selected = useTwinStore((s) => s.selectedComponent === c.id);
  const latest = useSimStore((s) => s.latest);
  const [x, y] = c.schematic;
  const stroke = vis.outline ?? "#243041";
  const w = 150;
  const h = 58;
  return (
    <g
      transform={`translate(${x - w / 2} ${y - h / 2})`}
      role="button"
      tabIndex={0}
      aria-label={`${c.label}${vis.role !== "none" ? `, ${vis.role}` : ""}`}
      onClick={() => select(c.id)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && select(c.id)}
      onMouseEnter={() => hover(c.id)}
      onMouseLeave={() => hover(null)}
      style={{ cursor: "pointer", outline: "none" }}
    >
      <motion.rect
        width={w}
        height={h}
        rx={c.id === "junction" ? 29 : 10}
        fill={vis.role === "target" ? "rgba(244,63,94,0.12)" : vis.role === "cause" ? "rgba(34,211,238,0.10)" : "#131A23"}
        stroke={selected ? "#3B82F6" : stroke}
        strokeWidth={selected || vis.outline ? 2 : 1}
        strokeDasharray={vis.dashed ? "6 4" : undefined}
        animate={vis.pulse ? { opacity: [1, 0.55, 1] } : { opacity: 1 }}
        transition={vis.pulse ? { duration: 1.5, repeat: Infinity } : { duration: 0.25 }}
      />
      <text x={w / 2} y={22} textAnchor="middle" fill="#E6EDF3" fontSize={12} fontWeight={600}>
        {c.label.length > 22 ? c.label.slice(0, 21) + "…" : c.label}
      </text>
      <text x={w / 2} y={42} textAnchor="middle" fill="#8B98A9" fontSize={11} fontFamily="JetBrains Mono, monospace">
        {c.variables
          .slice(0, 1)
          .map((v) => (latest?.values[v] !== undefined ? `${labelOf(v).split(" ").pop()} ${latest.values[v]?.toFixed(v === "failure_prob" ? 2 : 1)}` : "—"))
          .join("")}
      </text>
      {vis.role !== "none" && (
        <text x={w - 8} y={14} textAnchor="end" fontSize={9} fill={ROLE_COLOR[vis.role]} fontWeight={600}>
          {vis.role.toUpperCase()}
        </text>
      )}
    </g>
  );
}

/** P&ID-style schematic with the same component map, colour states and causal-path overlay as the 3D scene. */
export default function Schematic2D() {
  const path = useGraphStore((s) => s.rootCausePath);
  useRoles();
  return (
    <svg viewBox="0 0 900 400" className="h-full w-full" role="group" aria-label="2D schematic of the machine">
      <rect width="900" height="400" fill="#10151C" />
      <g stroke="#243041" strokeWidth={2} fill="none">
        <path d="M190 230 H450 H700" />
        <path d="M330 70 V150 M330 150 L250 215" strokeDasharray="4 3" />
        <path d="M330 150 L640 215" strokeDasharray="4 3" />
      </g>
      {path.map((e) => {
        const a = componentOfVariable(e.source);
        const b = componentOfVariable(e.target);
        if (!a || !b || a.id === b.id) return null;
        const [x1, y1] = a.schematic;
        const [x2, y2] = b.schematic;
        return (
          <g key={edgeId(e)}>
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={e.strength >= 0 ? "#38BDF8" : "#FB923C"}
              strokeWidth={2 + Math.abs(e.strength) * 14}
              strokeOpacity={0.3 + 0.6 * e.confidence}
              strokeDasharray="8 6"
            >
              <animate attributeName="stroke-dashoffset" from="28" to="0" dur="1.2s" repeatCount="indefinite" />
            </line>
            <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 6} textAnchor="middle" fill="#22D3EE" fontSize={10} fontFamily="JetBrains Mono, monospace">
              {e.strength >= 0 ? "+" : "−"}
              {Math.abs(e.strength).toFixed(2)} · t−{e.lag}
            </text>
          </g>
        );
      })}
      {COMPONENT_LIST.map((c) => (
        <Node key={c.id} c={c} />
      ))}
    </svg>
  );
}

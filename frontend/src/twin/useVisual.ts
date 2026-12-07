import { useMemo } from "react";
import { useGraphStore, useInterventionStore, useSimStore, useTwinStore } from "../state/stores";
import { COMPONENTS, deriveRoles, type ComponentId, type Role } from "./componentMap";

export const ROLE_COLOR: Record<Role, string> = {
  cause: "#22D3EE",
  symptom: "#A78BFA",
  target: "#F43F5E",
  path: "#22D3EE",
  none: "#3B82F6",
};

export interface Visual {
  role: Role;
  /** outline colour, or null for none */
  outline: string | null;
  dashed: boolean;
  pulse: boolean;
  emissive: string | null;
  emissiveIntensity: number;
  hovered: boolean;
  selected: boolean;
  faultTint: number; // 0..1, severity of an active fault on this component
}

const PRIORITY: Role[] = ["target", "cause", "path", "symptom", "none"];

/** Roles per backend variable, derived from the discovered graph + post-mortem. */
export function useRoles(): Record<string, Role> {
  const graph = useGraphStore((s) => s.graph);
  const cause = useGraphStore((s) => s.rootCauseVar);
  const path = useGraphStore((s) => s.rootCausePath);
  return useMemo(() => deriveRoles(cause, path, graph?.edges ?? []), [cause, path, graph]);
}

/** Visual state of one physical component (DESIGN.md §5.2). */
export function useVisual(id: ComponentId): Visual {
  const roles = useRoles();
  const hovered = useTwinStore((s) => s.hoveredComponent === id);
  const selected = useTwinStore((s) => s.selectedComponent === id);
  const overlay = useTwinStore((s) => s.overlay);
  const fault = useSimStore((s) => s.activeFaultKind);
  const incident = useInterventionStore((s) => s.incident);
  return useMemo(() => {
    const vars = COMPONENTS[id].variables;
    const role =
      PRIORITY.find((r) => vars.some((v) => roles[v] === r)) ?? ("none" as Role);
    let outline: string | null = null;
    let dashed = false;
    let emissive: string | null = null;
    let intensity = 0;
    let pulse = false;
    if (role === "cause") {
      outline = ROLE_COLOR.cause;
      emissive = ROLE_COLOR.cause;
      intensity = 0.25;
    } else if (role === "symptom") {
      outline = ROLE_COLOR.symptom;
    } else if (role === "target") {
      outline = ROLE_COLOR.target;
      emissive = ROLE_COLOR.target;
      intensity = 0.35;
      pulse = true;
    } else if (role === "path") {
      outline = ROLE_COLOR.cause;
    }
    if (overlay && overlay.components.includes(id) && Date.now() - overlay.at < 60_000) {
      if (overlay.mode === "predicted") {
        outline = "#60A5FA";
        dashed = true;
      } else if (overlay.mode === "verified") {
        outline = "#22C55E";
        dashed = false;
      } else {
        outline = "#EF4444";
      }
    }
    if (selected || hovered) outline = outline ?? "#3B82F6";
    const faultTint = fault && incident ? (role === "cause" ? 0.7 : role === "none" ? 0 : 0.25) : 0;
    return { role, outline, dashed, pulse, emissive, emissiveIntensity: intensity, hovered, selected, faultTint };
  }, [id, roles, hovered, selected, overlay, fault, incident]);
}

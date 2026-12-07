import { useSimStore } from "../state/stores";

/**
 * Where the 3D machine reads its sensor values. Normally the live stream; the landing page can
 * temporarily point it at a *recorded* simulation frame (never fabricated values).
 */
let override: Record<string, number> | null = null;

export function setValueOverride(values: Record<string, number> | null): void {
  override = values;
}

export function isRecorded(): boolean {
  return override !== null;
}

export function liveValues(): Record<string, number> | undefined {
  return override ?? useSimStore.getState().latest?.values;
}

/** Scene-wide presentation weights (0..1) that the landing story animates. */
export const fx = { explode: 0, xray: 0 };

/** Outward offsets (machine-local metres, before the 0.45 scale) used by the exploded view. */
export const EXPLODE_OFFSETS: Record<string, [number, number, number]> = {
  motor: [-1.3, 0.5, 0],
  cooling: [0, 0.7, -1.5],
  pipes: [0, 1.1, -0.9],
  bearings: [0, 0.8, 1.4],
  shaft: [0, 1.5, 0],
  housing: [1.4, 0.4, 0],
  junction: [-0.5, 1.4, 0.8],
};

import { createContext, useContext } from "react";

/** HTML labels inside a scaled machine need a proportionally smaller distanceFactor. */
export const LabelScaleContext = createContext(1);
export const useLabelFactor = (base: number): number => base * useContext(LabelScaleContext);

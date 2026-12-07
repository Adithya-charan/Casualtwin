import { create } from "zustand";
import type { MachineRow } from "../lib/api";

/** Backend status (`GET /machines`) of every live-simulator machine, plus which other machine is selected in the 3D factory. */
interface FleetState {
  rows: MachineRow[];
  selected: string | null;
  setRows: (rows: MachineRow[]) => void;
  select: (id: string | null) => void;
}

export const useFleetStore = create<FleetState>((set, get) => ({
  rows: [],
  selected: null,
  // keep the same array when nothing changed so polling does not re-render the scene
  setRows: (rows) => { if (JSON.stringify(rows) !== JSON.stringify(get().rows)) set({ rows }); },
  select: (selected) => set({ selected }),
}));

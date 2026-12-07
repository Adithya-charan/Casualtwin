// Which simulated machine this browser tab is looking at. Switching reloads the page, so every store,
// fetch and WebSocket starts clean for the chosen machine (no state is ever mixed between machines).
export const PRIMARY_MACHINE = "M-01";
const KEY = "causaltwin.machine";

export function activeMachine(): string {
  try {
    return sessionStorage.getItem(KEY) ?? PRIMARY_MACHINE;
  } catch {
    return PRIMARY_MACHINE;
  }
}

/** Endpoints that describe the whole line, not one machine. */
const GLOBAL = /^\/(machines|hierarchy|health|fleet)(\/|\?|$)/;

/** Append ``machine=`` for a non-primary machine; the primary machine keeps the original URLs. */
export function withMachine(path: string, machine: string = activeMachine()): string {
  if (machine === PRIMARY_MACHINE || GLOBAL.test(path)) return path;
  return `${path}${path.includes("?") ? "&" : "?"}machine=${encodeURIComponent(machine)}`;
}

export function rememberMachine(machine: string): void {
  try {
    if (machine === PRIMARY_MACHINE) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, machine);
  } catch {
    /* storage unavailable: the tab stays on the primary machine */
  }
}

import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const API = process.env.E2E_API_URL ?? "http://localhost:8001";

/** Reset the disposable simulator and develop a coolant fault until an incident with recommendations exists. */
export async function freshFault(request: APIRequest): Promise<void> {
  await request.post(`${API}/simulate/reset`);
  await request.post(`${API}/simulate/start`);
  await request.post(`${API}/simulate/fault`, { data: { kind: "coolant_degradation", severity: 0.8 } });
  await expect
    .poll(async () => (await (await request.get(`${API}/status`)).json()).incident, { timeout: 90_000, intervals: [3000] })
    .not.toBeNull();
}
type APIRequest = APIRequestContext;

/** Collects page errors and failing console messages so tests can assert a clean console. */
export function watchConsole(page: Page): { errors: string[] } {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource|WebSocket|net::ERR/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  return { errors };
}

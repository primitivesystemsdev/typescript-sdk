import createClient from "openapi-fetch";
import type { paths } from "./forecast.d.ts";

type Browser = { location: { origin: string }; fetch(request: Request): Promise<Response> };

// Create once per reviewed ID and signed-in session. Abort on logout or account change.
export function savedForecast(id: string, session: AbortSignal, browser: Browser = window) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new TypeError("Invalid forecast ID");
  const api = createClient<paths>({
    baseUrl: browser.location.origin,
    fetch: request => browser.fetch(request),
    credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store",
  });
  const path = { id };
  const deadline = () => AbortSignal.any([session, AbortSignal.timeout(10_000)]);

  async function read() {
    session.throwIfAborted();
    const reply = await api.GET("/api/forecasts/{id}", { params: { path }, signal: deadline() });
    session.throwIfAborted();
    return reply;
  }

  let used = false;
  async function approveOnce() {
    session.throwIfAborted();
    if (used) throw new Error("Approval already attempted. Read the saved request.");
    used = true;
    // The browser adds Origin. A timeout or dropped reply leaves acceptance unknown.
    const approval = await api.POST("/api/forecasts/{id}/approve", {
      params: { path, header: { "x-forecast-intent": "approve" } }, signal: deadline(),
    }).catch(() => undefined);
    try {
      return { approval, status: await read() };
    } catch (error) {
      session.throwIfAborted();
      if (!approval) throw error;
      // A failed status check doesn't undo the reply to the approval.
      return { approval, status: undefined };
    }
  }
  return { read, approveOnce };
}

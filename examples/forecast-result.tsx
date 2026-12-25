"use client";

import { useEffect, useRef, useState } from "react";
import { watchForecast, type Forecast } from "./forecast-watch.mts";

type View = { forecast?: Forecast; done: boolean };

const CHECKING: View = { done: false };
const UNRESOLVED = new Set<Forecast["state"]>([
  "pending_approval", "submission_unknown", "running", "unavailable",
]);
const MESSAGES: Record<Exclude<Forecast["state"], "succeeded">, string> = {
  pending_approval: "Approval for this forecast hasn't been confirmed yet.",
  submission_unknown: "We can't confirm whether this forecast started. It may have run, so don't start another one.",
  running: "This forecast is still running.",
  unavailable: "We can't load this forecast right now.",
  failed: "This forecast failed. There is no result to show.",
  cancelled: "This forecast was cancelled.",
  rejected: "This forecast wasn't accepted. There is no result to show.",
  mismatch: "This forecast doesn't match the approved request, so we can't show a result.",
  not_found: "We can't find this forecast. Check that you're signed in to the right account.",
  denied: "You can't view this forecast. Sign in again or check your access.",
};

function describe({ forecast, done }: View): string {
  if (!forecast) return "Checking your forecast…";
  if (forecast.state === "succeeded") {
    const units = `${forecast.p90.toLocaleString()} ${forecast.p90 === 1 ? "unit" : "units"}`;
    return `The 90th percentile for this period is ${units}.`;
  }
  const stopped = done && UNRESOLVED.has(forecast.state) ? " We've stopped checking for now." : "";
  return MESSAGES[forecast.state] + stopped;
}

// viewKey is an opaque value that changes on every login. It only resets the view.
// The server must still check access on every read.
export function ForecastResult({ id, viewKey }: { id: string; viewKey: string }) {
  // A new key discards the old state before anything renders for the new ID or login.
  return <ForecastStatus key={JSON.stringify([viewKey, id])} id={id} />;
}

function ForecastStatus({ id }: { id: string }) {
  const [view, setView] = useState<View>(CHECKING);
  const [attempt, setAttempt] = useState(0);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const show = (forecast: Forecast, done: boolean) => {
      if (!signal.aborted) setView({ forecast, done });
    };
    watchForecast(id, { signal, onProgress: update => show(update, false) }).then(
      forecast => show(forecast, true),
      () => show({ state: "unavailable" }, true),
    );
    return () => {
      controller.abort();
      setView(CHECKING); // Next.js can keep a hidden page's state, so clear it here.
    };
  }, [id, attempt]);

  function checkAgain() {
    status.current?.focus(); // The button is about to disappear.
    setView(CHECKING);
    setAttempt(count => count + 1);
  }

  const { forecast, done } = view;
  return (
    <section aria-label="Forecast result">
      <p ref={status} role="status" tabIndex={-1}>{describe(view)}</p>
      {forecast?.state === "succeeded" && (
        <p>
          At least 90% of simulations needed this much stock or less. Actual demand can be higher.
        </p>
      )}
      {done && forecast && UNRESOLVED.has(forecast.state) && (
        <button type="button" onClick={checkAgain}>Check again</button>
      )}
    </section>
  );
}

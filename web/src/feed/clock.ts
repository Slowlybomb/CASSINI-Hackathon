// The live incident clock.
//
// The incident runs on its own timeline (7 June 2023), so the observed flood keeps
// its real date. The clock starts just after the latest scenario stage and runs
// faster than real time.

/** Incident minutes per real second. */
export const LIVE_SPEED = 60;

/** How often the clock updates, in real milliseconds. */
export const TICK_MS = 1000;

/** Minutes after the latest stage at which the live view opens. */
export const LIVE_START_AFTER_MINUTES = 5;

/** The live time after `elapsedMs` of real time since `start`. */
export function liveTimeAfter(start: Date, elapsedMs: number, speed = LIVE_SPEED): Date {
  return new Date(start.getTime() + elapsedMs * speed);
}

/** Start of the history range: the hour before the earliest time, or `fallback` with no events. */
export function historyStart(times: Date[], fallback: Date): Date {
  if (times.length === 0) return fallback;
  const first = Math.min(...times.map((t) => t.getTime()));
  return new Date(Math.floor(first / 3_600_000) * 3_600_000);
}

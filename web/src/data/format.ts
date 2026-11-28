// Text formatting shared by the panels. Times are always shown in UTC, as in the phone app.

const UTC_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

const UTC_TIME = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

/** "7 Jun 2023, 16:30 UTC" */
export function formatUtc(date: Date): string {
  return `${UTC_FORMAT.format(date)} UTC`;
}

/** "16:30" (UTC) */
export function formatUtcTime(date: Date): string {
  return UTC_TIME.format(date);
}

/** "2 h 29 min before this update", matching the phone app's wording. */
export function formatRelative(observed: Date, update: Date): string {
  const minutes = Math.round((update.getTime() - observed.getTime()) / 60_000);
  if (Math.abs(minutes) < 1) return 'at this update';
  const total = Math.abs(minutes);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  const span = [hours > 0 ? `${hours} h` : '', rest > 0 ? `${rest} min` : ''].filter(Boolean);
  return `${span.join(' ')} ${minutes < 0 ? 'after' : 'before'} this update`;
}

/** "2.6 km" */
export function formatDistance(metres: number): string {
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`;
}

/** Human-readable name for a feature kind. Unknown kinds are shown as written. */
export function kindLabel(kind: string): string {
  const names: Record<string, string> = {
    flood: 'Flood area',
    closure: 'Road closure',
    route: 'Route',
    refuge: 'Refuge',
    start: 'Starting point',
    context: 'Map context',
    fire: 'Fire',
    smoke: 'Smoke',
  };
  return names[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1);
}

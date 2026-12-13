/** Le curseur reste fluide ; seule la persistance est limitée à une fois par 5 s. */
export function createProgressReporter(
  save: (time: number, duration: number) => void,
  now = Date.now,
  intervalMs = 5000,
) {
  let last: { time: number; duration: number; at: number } | undefined;
  return (time: number, duration: number, force = false) => {
    if (!Number.isFinite(time) || time < 0 || !Number.isFinite(duration) || duration <= 0) return;
    const position = Math.min(time, duration);
    if (last && last.time === position && last.duration === duration) return;
    const at = now();
    if (!force && last && at - last.at < intervalMs) return;
    last = { time: position, duration, at };
    save(position, duration);
  };
}

export function playbackDuration(raw: number, expected: number | undefined, local: boolean): number {
  const fallback = expected && Number.isFinite(expected) && expected > 0 ? expected : 0;
  if (!Number.isFinite(raw) || raw <= 0 || (local && raw > 72000)) return fallback;
  return raw;
}

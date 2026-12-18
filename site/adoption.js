// Data side of the version adoption chart: which versions to draw, their
// share per time bucket, and the time axis labels. No DOM, so the same file
// runs in the page and under Node's test runner.

export const HOUR = 3600 * 1000;
export const DAY = 24 * HOUR;

// windowFor picks the window and bucket from how much history exists.
export function windowFor(spanMs) {
  if (spanMs < 12 * HOUR) return null;
  if (spanMs < 7 * DAY) return { window: spanMs, bucket: HOUR };
  if (spanMs < 90 * DAY) return { window: 30 * DAY, bucket: 6 * HOUR };
  return { window: 365 * DAY, bucket: DAY };
}

// bucketize averages one version's share per bucket inside the window. A
// line that does not name the version (below k that run, or before it
// existed) contributes nothing: the line starts where the version was
// first named, rather than at a zero it never reported.
export function bucketize(lines, version, win, end) {
  const start = end - win.window;
  const buckets = new Map();
  for (const l of lines) {
    if (l.t < start || !(version in l.shares)) continue;
    const k = Math.floor(l.t / win.bucket) * win.bucket;
    const b = buckets.get(k) || { sum: 0, n: 0 };
    b.sum += l.shares[version]; b.n += 1;
    buckets.set(k, b);
  }
  return [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([t, b]) => ({ t, v: b.sum / b.n }));
}

// pickVersions returns the versions to draw, the current leader first. The
// others are every named version whose share reaches `min` in at least one
// bucket of the window, so a version that led for a month and then handed
// over keeps its line. Past `max`, the versions last seen at `min` longest
// ago drop out.
export function pickVersions(lines, win, end, leader, { min = 0.1, max = 4 } = {}) {
  const start = end - win.window;
  const names = new Set();
  for (const l of lines) {
    if (l.t < start) continue;
    for (const v of Object.keys(l.shares)) if (v !== "other" && v !== leader) names.add(v);
  }
  const seen = [];
  for (const v of names) {
    const high = bucketize(lines, v, win, end).filter((p) => p.v >= min);
    if (high.length) seen.push({ v, last: high[high.length - 1].t, peak: Math.max(...high.map((p) => p.v)) });
  }
  seen.sort((a, b) => b.last - a.last || b.peak - a.peak || a.v.localeCompare(b.v));
  return [leader, ...seen.slice(0, max - 1).map((s) => s.v)];
}

// axisTicks places up to n labels at even intervals of time, not of points:
// runs bunch up around dispatches and thin out overnight, and the labels
// must not follow that. The format follows the span so that no two labels
// read the same: with six labels, a span under a week has under 1.4 days
// between labels, so they carry the hour.
export function axisTicks(x0, x1, n = 6) {
  const span = x1 - x0;
  const opts = span < 7 * DAY ? { month: "short", day: "numeric", hour: "numeric" }
    : span < 365 * DAY ? { month: "short", day: "numeric" }
      : { month: "short", year: "numeric" };
  const count = span > 0 ? Math.max(1, n) : 1;
  const ticks = [];
  for (let i = 0; i < count; i++) {
    const t = x0 + (span * i) / Math.max(1, count - 1);
    ticks.push({ t, text: new Date(t).toLocaleString("en-US", opts) });
  }
  return ticks;
}

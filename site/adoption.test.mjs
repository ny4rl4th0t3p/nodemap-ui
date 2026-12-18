// Tests for the adoption chart's data functions: node --test site/adoption.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, windowFor, bucketize, pickVersions, axisTicks } from "./adoption.js";

// Noon UTC, so the dates read the same in any time zone within ±11 h.
const T0 = Date.UTC(2026, 8, 4, 12);

// history builds one line every six hours for `days` days; sharesAt(day)
// gives the shares published that day.
function history(days, sharesAt) {
  const lines = [];
  for (let t = T0; t < T0 + days * DAY; t += 6 * HOUR) {
    lines.push({ t, shares: sharesAt(Math.floor((t - T0) / DAY)) });
  }
  return lines;
}

function pick(lines, leader, opts) {
  const end = lines[lines.length - 1].t;
  return pickVersions(lines, windowFor(end - lines[0].t), end, leader, opts);
}

test("a hand-over keeps every version that led: 0.38.22 → 0.38.25 → 0.38.26", () => {
  // The cosmoshub-4 history, Sep 4 to Dec 17: 0.38.25 led for a month and is
  // under 10% today, so today's snapshot alone would leave it out.
  const lines = history(105, (d) =>
    d < 55 ? { "0.38.22": 0.97, other: 0.03 }
      : d < 88 ? { "0.38.25": 0.94, "0.38.22": 0.04, other: 0.02 }
        : { "0.38.26": 0.92, "0.38.25": 0.05, "0.38.22": 0.02, other: 0.01 });
  assert.deepEqual(pick(lines, "0.38.26"), ["0.38.26", "0.38.25", "0.38.22"]);
});

test("a single version is drawn alone", () => {
  const lines = history(30, () => ({ "1.0.0": 1 }));
  assert.deepEqual(pick(lines, "1.0.0"), ["1.0.0"]);
});

test("a version under 10% throughout is not drawn, and other never is", () => {
  const lines = history(30, () => ({ a: 0.6, b: 0.09, other: 0.31 }));
  assert.deepEqual(pick(lines, "a"), ["a"]);
});

test("at most four versions; the ones high longest ago drop out", () => {
  // Six versions lead in turn, 20 days each: a, b, c, d, e, f.
  const names = ["a", "b", "c", "d", "e", "f"];
  const lines = history(120, (d) => ({ [names[Math.floor(d / 20)]]: 0.95, other: 0.05 }));
  assert.deepEqual(pick(lines, "f"), ["f", "e", "d", "c"]);
});

test("the leader comes first even when it never reaches 10%", () => {
  const lines = history(30, () => ({ a: 0.08, b: 0.07, other: 0.85 }));
  assert.deepEqual(pick(lines, "a"), ["a"]);
});

test("bucketize skips lines that do not name the version", () => {
  const lines = [
    { t: T0, shares: { a: 1 } },
    { t: T0 + DAY, shares: { a: 0.5, b: 0.5 } },
    { t: T0 + DAY + HOUR, shares: { a: 0.25, b: 0.75 } },
  ];
  const win = { window: 2 * DAY, bucket: DAY };
  const end = lines[lines.length - 1].t;
  assert.deepEqual(bucketize(lines, "b", win, end).map((p) => p.v), [0.625]);
  assert.deepEqual(bucketize(lines, "a", win, end).map((p) => p.v), [1, 0.375]);
});

for (const [name, span] of [["100 days", 100 * DAY], ["40 days", 40 * DAY], ["3 days", 3 * DAY], ["12 hours", 12 * HOUR]]) {
  test(`axis labels over ${name} are all different`, () => {
    const texts = axisTicks(T0, T0 + span).map((k) => k.text);
    assert.equal(texts.length, 6);
    assert.equal(new Set(texts).size, texts.length, texts.join(", "));
  });
}

test("axis labels over 100 days carry the day", () => {
  assert.equal(axisTicks(T0, T0 + 100 * DAY)[0].text, "Sep 4");
});

test("a single point gets a single label", () => {
  assert.equal(axisTicks(T0, T0).length, 1);
});

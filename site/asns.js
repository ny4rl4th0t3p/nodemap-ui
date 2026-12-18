// Labels for the hosting concentration rows. A row is a network (an AS), and
// one company can run several: when rows shown together carry the same
// organisation name, each also gets its AS number as a tag, so they do not
// read as a duplicate. No DOM, so it runs under Node's test runner.
export function asnLabels(rows) {
  const count = new Map();
  for (const r of rows) if (r.org) count.set(r.org, (count.get(r.org) || 0) + 1);
  return rows.map((r) => ({
    name: r.org || `AS${r.asn}`,
    tag: r.org && count.get(r.org) > 1 ? `AS${r.asn}` : "",
  }));
}

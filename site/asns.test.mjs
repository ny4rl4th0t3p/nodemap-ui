// Tests for the hosting concentration labels: node --test site/asns.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { asnLabels } from "./asns.js";

test("two networks of one company carry their AS numbers; the others do not", () => {
  // cosmoshub-4's rows on a crawl where both Amazon networks are in the top five.
  const rows = [
    { asn: 24940, org: "Hetzner Online GmbH" },
    { asn: 16276, org: "OVH SAS" },
    { asn: 16509, org: "Amazon.com, Inc." },
    { asn: 395201, org: "Allnodes Inc" },
    { asn: 14618, org: "Amazon.com, Inc." },
  ];
  assert.deepEqual(asnLabels(rows), [
    { name: "Hetzner Online GmbH", tag: "" },
    { name: "OVH SAS", tag: "" },
    { name: "Amazon.com, Inc.", tag: "AS16509" },
    { name: "Allnodes Inc", tag: "" },
    { name: "Amazon.com, Inc.", tag: "AS14618" },
  ]);
});

test("a name that appears once has no tag", () => {
  assert.deepEqual(asnLabels([{ asn: 16509, org: "Amazon.com, Inc." }]), [{ name: "Amazon.com, Inc.", tag: "" }]);
});

test("a row without an organisation is named by its AS number, untagged", () => {
  assert.deepEqual(asnLabels([{ asn: 1, org: "" }, { asn: 2 }]), [{ name: "AS1", tag: "" }, { name: "AS2", tag: "" }]);
});

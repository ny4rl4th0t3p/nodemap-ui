// nodemap page. Reads only the crawler's published files and shows nothing
// the crawler withheld: no per-node version, no cross-tabs, no graph. No
// library: the atlas is decoded and projected here, the chart is plain SVG.

import { HOUR, DAY, windowFor, bucketize, pickVersions, axisTicks } from "./adoption.js";
import { asnLabels } from "./asns.js";

const SCHEMA = 1;

const $ = (id) => document.getElementById(id);
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const pct = (x, digits = 0) => `${(x * 100).toFixed(digits)}%`;
const fmt = (n) => n.toLocaleString("en-US");

async function getJSON(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

async function getLines(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) return [];
  const text = await r.text();
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function countryName(code) {
  try { return regionNames.of(code) || code; } catch { return code; }
}

function showEmpty(why) {
  $("app").hidden = true;
  $("empty").hidden = false;
  if (why) $("empty-why").textContent = why;
}

// ---- tiles -----------------------------------------------------------------

function renderTiles(cur, history) {
  const observed = cur.public_nodes + cur.non_public_nodes;
  $("t-nodes").textContent = fmt(observed);
  const delta = weekDelta(history, observed);
  const sub = $("t-nodes-sub");
  if (delta === null) {
    sub.textContent = `${fmt(cur.public_nodes)} answer RPC`;
    sub.className = "sub";
  } else {
    const up = delta >= 0;
    sub.textContent = `${up ? "↗" : "↘"} ${pct(Math.abs(delta), 1)} vs last week`;
    sub.className = `sub ${up ? "up" : ""}`;
  }

  $("t-countries").textContent = fmt(Object.keys(cur.countries).length);

  const g = cur.graph;
  if (!g) {
    $("t-lcc").textContent = "—";
    $("t-lcc-sub").textContent = "below population floor";
    $("t-top").textContent = "—";
    $("t-top-sub").textContent = "below population floor";
    return;
  }
  $("t-lcc").textContent = pct(g.largest_component_fraction);
  const lcc = $("t-lcc-sub");
  lcc.title = `Share of the ${fmt(g.population)} observed nodes that sit in one connected mesh. ` +
    "Near 100% means every node can reach every other through peers; lower means the network is splitting.";
  if (g.largest_component_fraction >= 0.95) { lcc.textContent = "single healthy mesh"; lcc.className = "sub tip"; }
  else if (g.largest_component_fraction >= 0.8) { lcc.textContent = "mostly one mesh"; lcc.className = "sub tip warn"; }
  else { lcc.textContent = "fragmenting"; lcc.className = "sub tip bad"; }

  $("t-top-label").textContent = `Top-${g.top_n} peer share`;
  $("t-top").textContent = pct(g.top_n_share);
  const top = $("t-top-sub");
  top.title = `Share of all reported peer connections that land on the ${g.top_n} most-connected nodes. ` +
    "Low means connections are spread across many nodes; high means the mesh leans on a few hubs. " +
    "Measured from the peer lists of the nodes that answer RPC.";
  if (g.top_n_share < 0.25) { top.textContent = "low hub reliance"; top.className = "sub tip"; }
  else if (g.top_n_share < 0.5) { top.textContent = "moderate hub reliance"; top.className = "sub tip warn"; }
  else { top.textContent = "high hub reliance"; top.className = "sub tip bad"; }
}

// weekDelta compares the observed count with the line closest to seven days
// ago, only when the history really spans a week; otherwise null.
function weekDelta(history, observed) {
  if (history.length < 2) return null;
  const latest = new Date(history[history.length - 1].at).getTime();
  const target = latest - 7 * DAY;
  if (new Date(history[0].at).getTime() > target + 6 * HOUR) return null;
  let best = null;
  for (const line of history) {
    const t = new Date(line.at).getTime();
    if (best === null || Math.abs(t - target) < Math.abs(new Date(best.at).getTime() - target)) best = line;
  }
  const then = best.public_nodes + best.non_public_nodes;
  return then > 0 ? (observed - then) / then : null;
}

// ---- choropleth -------------------------------------------------------------

// decodeTopo turns a TopoJSON "countries" object into polygons of lon/lat.
function decodeTopo(topo) {
  const tf = topo.transform;
  const arcs = topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => {
      if (tf) { x += dx; y += dy; return [x * tf.scale[0] + tf.translate[0], y * tf.scale[1] + tf.translate[1]]; }
      return [dx, dy];
    });
  });
  const ring = (idx) => idx.flatMap((i, n) => {
    const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i];
    return n === 0 ? a : a.slice(1);
  });
  const polygon = (rings) => rings.map(ring);
  return topo.objects.countries.geometries.map((g) => ({
    id: String(g.id),
    name: g.properties && g.properties.name,
    polygons: g.type === "Polygon" ? [polygon(g.arcs)] : g.type === "MultiPolygon" ? g.arcs.map(polygon) : [],
  }));
}

// Equirectangular, cropped to the inhabited latitudes; Antarctica is left
// out. The height keeps degrees square: 900 * 142 / 360.
const MAP = { w: 900, h: 355, latTop: 84, latBottom: -58 };
function project([lon, lat]) {
  const x = ((lon + 180) / 360) * MAP.w;
  const y = ((MAP.latTop - lat) / (MAP.latTop - MAP.latBottom)) * MAP.h;
  return `${x.toFixed(1)},${y.toFixed(1)}`;
}

// splitAntimeridian cuts a ring wherever it jumps across 180° longitude,
// closing each piece along the edge, so Russia and Fiji do not become a
// line across the whole map.
function splitAntimeridian(ring) {
  const pieces = [];
  let piece = [];
  for (let i = 0; i < ring.length; i++) {
    const [lon, lat] = ring[i];
    if (piece.length) {
      const [plon, plat] = piece[piece.length - 1];
      if (Math.abs(lon - plon) > 180) {
        const edge = plon > 0 ? 180 : -180;
        const t = (edge - plon) / ((lon + (plon > 0 ? 360 : -360)) - plon);
        const cut = plat + (lat - plat) * t;
        piece.push([edge, cut]);
        pieces.push(piece);
        piece = [[-edge, cut]];
      }
    }
    piece.push([lon, lat]);
  }
  if (piece.length) pieces.push(piece);
  return pieces;
}

function pathFor(polygons) {
  return polygons.map((rings) => rings.map((ring) =>
    splitAntimeridian(ring).map((piece) => `M${piece.map(project).join("L")}Z`).join("")).join("")).join("");
}

// shade mixes the accent into the sheet: 10% for the fewest nodes, all
// accent for the most. Written with the colour variables, so the map follows
// the theme when it changes, with no redraw.
function shade(t) {
  return `color-mix(in oklab, var(--accent) ${(10 + 90 * t).toFixed(1)}%, var(--sheet))`;
}

function renderMap(cur, atlas, isoA2) {
  const svg = $("map");
  svg.innerHTML = "";
  const byId = {};
  for (const [code, id] of Object.entries(isoA2)) byId[id] = code;
  const max = Math.max(1, ...Object.values(cur.countries));
  const frag = document.createDocumentFragment();
  for (const c of decodeTopo(atlas)) {
    if (c.id === "010") continue; // Antarctica
    const code = byId[c.id];
    const count = code ? cur.countries[code] || 0 : 0;
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", pathFor(c.polygons));
    if (count) p.style.fill = shade(Math.sqrt(count / max));
    else p.setAttribute("class", "none");
    const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
    title.textContent = `${code ? countryName(code) : c.name || c.id}: ${fmt(count)} node${count === 1 ? "" : "s"}`;
    p.appendChild(title);
    frag.appendChild(p);
  }
  svg.appendChild(frag);
  $("legend-max").textContent = `${fmt(max)}+ nodes`;
}

// ---- bar lists --------------------------------------------------------------

// bar draws one row. A tag goes on its own line under the label, so the
// label's ellipsis cannot cut it off.
function bar(label, share, value, title, tag) {
  const li = document.createElement("li");
  if (title) li.title = title;
  li.innerHTML = `<span></span><span class="track"><span class="fill"></span></span><span class="value"></span>`;
  if (tag) {
    li.children[0].innerHTML = `<span class="name"></span><small class="tag"></small>`;
    li.children[0].children[0].textContent = label;
    li.children[0].children[1].textContent = tag;
  } else {
    li.children[0].textContent = label;
  }
  li.children[1].firstChild.style.width = `${Math.max(0, Math.min(1, share)) * 100}%`;
  li.children[2].textContent = value;
  return li;
}

function renderCountries(cur) {
  const observed = cur.public_nodes + cur.non_public_nodes;
  const list = $("countries");
  list.innerHTML = "";
  const rows = Object.entries(cur.countries).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const top = rows.length ? rows[0][1] : 1;
  for (const [code, n] of rows) {
    list.appendChild(bar(countryName(code), n / top, pct(n / observed), `${fmt(n)} nodes`));
  }
}

// renderASNs shows where nodes are and, when the crawler published it, where
// the connections are: a provider hosting a fifth of the nodes but two fifths
// of the reported connections carries more of the mesh than its node count says.
function renderASNs(cur) {
  const observed = cur.public_nodes + cur.non_public_nodes;
  const list = $("asns");
  list.innerHTML = "";
  // "Other" is everything outside the rows drawn, not outside the rows
  // published: the crawler may publish more than the five shown here.
  const rows = cur.asns.slice(0, 5);
  const hasConn = cur.asns.some((r) => typeof r.connection_share === "number");
  const listed = rows.reduce((s, r) => s + r.nodes, 0);
  const listedConn = rows.reduce((s, r) => s + (r.connection_share || 0), 0);
  const top = rows.length ? rows[0].nodes : 1;
  const value = (nodes, conn) => hasConn ? `${fmt(nodes)} · ${pct(conn)}` : fmt(nodes);
  const labels = asnLabels(rows);
  rows.forEach((r, i) => {
    const title = hasConn
      ? `AS${r.asn}: ${fmt(r.nodes)} nodes, ${pct(r.connection_share || 0)} of reported connections`
      : `AS${r.asn}`;
    list.appendChild(bar(labels[i].name, r.nodes / top, value(r.nodes, r.connection_share || 0), title, labels[i].tag));
  });
  const other = observed - listed;
  if (other > 0) {
    list.appendChild(bar("Other", other / top, value(other, Math.max(0, 1 - listedConn)),
      "nodes outside the listed ASNs, and their share of reported connections"));
  }
  const top3 = cur.asns.slice(0, 3);
  const nodes3 = top3.reduce((s, r) => s + r.share, 0);
  const conn3 = top3.reduce((s, r) => s + (r.connection_share || 0), 0);
  $("asn-callout").textContent = !cur.asns.length ? ""
    : hasConn ? `⚠ ${pct(nodes3)} of nodes and ${pct(conn3)} of connections on top 3 providers`
      : `⚠ ${pct(nodes3)} on top 3 providers`;
}

// ---- adoption chart --------------------------------------------------------

// renderAdoption draws the version panels, each the share over time of the
// leading version and of every version that held a real share in the window. The application panel exists only when the data carries
// it at all; when the instance withholds it, the block is absent rather
// than explained.
function renderAdoption(cur, history) {
  const box = $("adoption");
  box.innerHTML = "";
  renderAdoptionBlock(box, "Client (CometBFT)", cur.versions, history, "version_shares");
  if (cur.app_versions || history.some((l) => l.app_version_shares)) {
    renderAdoptionBlock(box, "Application", cur.app_versions, history, "app_version_shares");
  }
}

function renderAdoptionBlock(box, title, adoption, history, key) {
  const block = document.createElement("section");
  block.className = "adoption-block";
  block.innerHTML = `<h3></h3>`;
  block.firstChild.textContent = title;
  box.appendChild(block);
  const note = (text) => {
    const p = document.createElement("p");
    p.className = "gathering";
    p.textContent = text;
    block.appendChild(p);
  };
  const shares = adoption && adoption.shares;
  if (!shares) { note("Withheld: population below the floor."); return; }
  // The leader is today's largest named version. The others come from the
  // history, not from today: a version that led last month and has since
  // handed over is part of the picture even if few nodes still run it.
  const named = Object.entries(shares).filter(([v]) => v !== "other").sort((a, b) => b[1] - a[1]);
  if (!named.length) { note("No release version reported by enough nodes."); return; }
  // The window is sized by the panel's whole history, not by one version's:
  // a version that just took the lead has a short series and a long context.
  const lines = history.filter((l) => l[key]).map((l) => ({ t: new Date(l.at).getTime(), shares: l[key] }));
  if (lines.length < 2) { note("Gathering data — first points appear after a few cycles."); return; }
  const span = lines[lines.length - 1].t - lines[0].t;
  const win = windowFor(span);
  if (!win) { note(`Gathering data — ${Math.floor(span / HOUR)} h of history, the chart starts at 12 h.`); return; }
  const end = lines[lines.length - 1].t;
  const series = pickVersions(lines, win, end, named[0][0])
    .map((version) => ({ version, now: shares[version], pts: bucketize(lines, version, win, end) }));
  if (!series[0].pts.length) { note("Gathering data — first points appear after a few cycles."); return; }
  block.appendChild(chart(series, win));
  block.appendChild(seriesLegend(series));
}

// chart draws the leading version as a filled line and the others as thin
// lines on the same axes, each with its own dash. The time axis spans every
// series, so a version that just took the lead does not clip the history of
// the ones it replaced.
function chart(series, win) {
  const W = 880, H = 220, L = 44, R = 12, T = 14, B = 30;
  const pts = series[0].pts;
  const all = series.flatMap((s) => s.pts);
  const x0 = Math.min(...all.map((p) => p.t)), x1 = Math.max(...all.map((p) => p.t));
  const sx = (t) => L + ((t - x0) / Math.max(1, x1 - x0)) * (W - L - R);
  const sy = (v) => T + (1 - v) * (H - T - B);
  const path = (ps) => ps.map((p, i) => `${i ? "L" : "M"}${sx(p.t).toFixed(1)},${sy(p.v).toFixed(1)}`).join("");
  const line = path(pts);
  const area = `${line}L${sx(pts[pts.length - 1].t).toFixed(1)},${sy(0)}L${sx(pts[0].t).toFixed(1)},${sy(0)}Z`;
  const alts = series.slice(1).map((s, i) => `<path class="line alt s${i + 1}" d="${path(s.pts)}"/>`).join("");
  const ticks = [0, 0.2, 0.4, 0.6, 0.8, 1].map((v) =>
    `<line class="axis" x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}"/><text x="${L - 6}" y="${sy(v) + 4}" text-anchor="end">${pct(v)}</text>`).join("");
  // The end labels sit at the plot's edges: aligned inward, not centred,
  // so they are not cut off.
  const xt = axisTicks(x0, x1, Math.min(6, new Set(all.map((p) => p.t)).size))
    .map((k, i, ks) => {
      const anchor = ks.length < 2 ? "middle" : i === 0 ? "start" : i === ks.length - 1 ? "end" : "middle";
      return `<text x="${sx(k.t).toFixed(1)}" y="${H - 8}" text-anchor="${anchor}">${k.text}</text>`;
    });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  const names = series.map((s) => s.version);
  svg.setAttribute("aria-label", `share of nodes on ${names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]} over time`);
  svg.innerHTML = `${ticks}<path class="area" d="${area}"/>${alts}<path class="line" d="${line}"/>${xt.join("")}`;
  hoverable(svg, series, sx, sy, win, { W, H, L, R, T, B });
  return svg;
}

// seriesLegend names each drawn version under the chart, with its line's
// dash and its share in the latest crawl. A version that has since fallen
// below the floor is folded into "other" there, so it has no share of its own.
function seriesLegend(series) {
  const ul = document.createElement("ul");
  ul.className = "series";
  series.forEach((s, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<svg viewBox="0 0 24 10" aria-hidden="true"><line class="line${i ? ` alt s${i}` : ""}" x1="1" x2="23" y1="5" y2="5"/></svg><span></span>`;
    li.lastChild.textContent = `${s.version} · ${typeof s.now === "number" ? pct(s.now, 1) : "—"}`;
    if (typeof s.now !== "number") li.title = "not reported by enough nodes in the latest crawl; counted in “other”";
    ul.appendChild(li);
  });
  return ul;
}

// hoverable adds a read-out that follows the pointer: the nearest bucket's
// time and the share of each drawn version at it. A transparent rectangle
// over the plot takes the events, so the lines need no hit target; the
// marker sits above it and ignores the pointer.
function hoverable(svg, series, sx, sy, win, g) {
  const ns = "http://www.w3.org/2000/svg";
  const pad = document.createElementNS(ns, "rect");
  pad.setAttribute("x", g.L); pad.setAttribute("y", g.T);
  pad.setAttribute("width", g.W - g.L - g.R); pad.setAttribute("height", g.H - g.T - g.B);
  pad.setAttribute("fill", "transparent");
  const mark = document.createElementNS(ns, "g");
  mark.setAttribute("class", "hover");
  mark.style.pointerEvents = "none";
  mark.style.display = "none";
  mark.innerHTML = `<line y1="${g.T}" y2="${g.H - g.B}"/>` +
    series.map((s, i) => (i ? `<circle r="3" class="alt"/>` : `<circle r="4"/>`)).join("") +
    `<text y="${g.H - g.B - 8}"></text>`;
  const line = mark.firstElementChild, text = mark.lastElementChild;
  const dots = [...mark.querySelectorAll("circle")];
  const when = win.bucket >= DAY
    ? (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : (t) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" });
  // Every bucket any series has, so the guide can rest on a point from
  // before the leader existed. at.get(t)[i] is series i's share, if any.
  const at = new Map();
  series.forEach((s, i) => {
    for (const p of s.pts) {
      if (!at.has(p.t)) at.set(p.t, []);
      at.get(p.t)[i] = p.v;
    }
  });
  const times = [...at.keys()].sort((a, b) => a - b);
  const show = (clientX) => {
    const box = svg.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * g.W;
    let t = times[0];
    for (const c of times) if (Math.abs(sx(c) - x) < Math.abs(sx(t) - x)) t = c;
    const v = at.get(t);
    const px = sx(t);
    line.setAttribute("x1", px); line.setAttribute("x2", px);
    dots.forEach((dot, i) => {
      dot.style.display = v[i] === undefined ? "none" : "";
      if (v[i] !== undefined) { dot.setAttribute("cx", px); dot.setAttribute("cy", sy(v[i])); }
    });
    const flip = px > g.W / 2;
    text.setAttribute("x", flip ? px - 8 : px + 8);
    text.setAttribute("text-anchor", flip ? "end" : "start");
    const parts = [when(t)];
    series.forEach((s, i) => { if (v[i] !== undefined) parts.push(`${s.version} ${pct(v[i], 1)}`); });
    text.textContent = parts.join(" · ");
    mark.style.display = "";
  };
  pad.addEventListener("mousemove", (e) => show(e.clientX));
  pad.addEventListener("mouseleave", () => { mark.style.display = "none"; });
  pad.addEventListener("touchstart", (e) => show(e.touches[0].clientX), { passive: true });
  pad.addEventListener("touchmove", (e) => show(e.touches[0].clientX), { passive: true });
  svg.appendChild(pad);
  svg.appendChild(mark);
}

// ---- endpoints -------------------------------------------------------------

// A node is "Archive" relative to its chain: its earliest block is the
// lowest any public node of the chain reports. Chain-ids rarely start at
// block 1 (cosmoshub-4 begins where the Hub upgraded), so an absolute rule
// would call every archive pruned. The tooltip carries the actual height.
function renderEndpoints(cur, state) {
  const body = $("endpoints");
  body.innerHTML = "";
  const live = new Set(cur.directory.map((r) => r.endpoint));
  const heights = cur.directory.map((r) => r.earliest_block_height).filter((h) => h > 0);
  const floor = heights.length ? Math.min(...heights) : 0;
  const rows = cur.directory.map((r) => ({
    endpoint: r.endpoint,
    country: r.country ? countryName(r.country) : "—",
    mode: r.earliest_block_height <= 0 ? "—" : r.earliest_block_height === floor ? "Archive" : "Pruned",
    modeTitle: r.earliest_block_height > 0
      ? `earliest block ${fmt(r.earliest_block_height)}; the chain's lowest seen is ${fmt(floor)}`
      : "the node reports no earliest block (state-synced)",
    status: "Live",
  }));
  if (state && state.endpoints) {
    for (const ep of Object.keys(state.endpoints)) {
      if (!live.has(ep)) rows.push({ endpoint: ep, country: "—", mode: "—", modeTitle: "", status: "Down" });
    }
  }
  rows.sort((a, b) => a.endpoint.localeCompare(b.endpoint));
  for (const r of rows) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td></td><td></td><td></td><td class="${r.status === "Live" ? "live" : "down"}"></td>`;
    [r.endpoint, r.country, r.mode, r.status].forEach((v, i) => { tr.children[i].textContent = v; });
    if (r.modeTitle) {
      tr.children[2].title = r.modeTitle;
      tr.children[2].className = "tip";
    }
    body.appendChild(tr);
  }
}

function renderCrawled(cur) {
  const ago = Date.now() - new Date(cur.crawled_at).getTime();
  const min = Math.max(0, Math.round(ago / 60000));
  $("crawled").textContent = min < 90 ? `Crawled ${min} min ago` : `Crawled ${Math.round(min / 60)} h ago`;
}

// ---- main ------------------------------------------------------------------

async function load(chain, atlas, isoA2) {
  let cur;
  try { cur = await getJSON(`${chain}/current.json`); } catch { showEmpty(); return; }
  if (cur.schema_version !== SCHEMA) {
    showEmpty(`This page reads schema version ${SCHEMA}; the data is version ${cur.schema_version}.`);
    return;
  }
  const [history, state] = await Promise.all([
    getLines(`${chain}/history.jsonl`),
    getJSON(`${chain}/directory-state.json`).catch(() => null),
  ]);
  $("empty").hidden = true;
  $("app").hidden = false;
  renderTiles(cur, history);
  renderMap(cur, atlas, isoA2);
  renderCountries(cur);
  renderASNs(cur);
  renderAdoption(cur, history);
  renderEndpoints(cur, state);
  renderCrawled(cur);
}

async function main() {
  const [chains, atlas, isoA2] = await Promise.all([
    getJSON("chains.json").catch(() => []),
    getJSON("world.topo.json"),
    getJSON("iso-a2.json"),
  ]);
  const select = $("chain");
  if (!chains.length) { select.hidden = true; showEmpty(); return; }
  for (const c of chains) {
    const o = document.createElement("option");
    o.value = c; o.textContent = c;
    select.appendChild(o);
  }
  const fromHash = location.hash.slice(1);
  select.value = chains.includes(fromHash) ? fromHash : chains[0];
  select.addEventListener("change", () => { location.hash = select.value; load(select.value, atlas, isoA2); });
  await load(select.value, atlas, isoA2);
}

main().catch((e) => showEmpty(`Could not load the page: ${e.message}`));
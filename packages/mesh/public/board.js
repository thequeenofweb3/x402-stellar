// SPDX-License-Identifier: Apache-2.0
// Relay Mesh health board. Reads the public mesh API; renders with DOM nodes
// only, since operator names and endpoints are operator-supplied text.

const $ = (id) => document.getElementById(id);
const REFRESH_MS = 5000;
let selected = null;
let windowKey = "1h";
let nodes = [];
let detailRequest = 0;
let detailDrawn = 0;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c !== null && c !== undefined) node.append(c);
  return node;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

const pct = (v) => (v === null || v === undefined ? "--" : `${Number(v).toFixed(2)}%`);
const ms = (v) => (v === null || v === undefined ? "--" : `${v} MS`);
const dash = (v) => (v === null || v === undefined || v === "" ? "--" : String(v));

function ago(iso) {
  if (!iso) return "NEVER";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}S AGO`;
  if (s < 3600) return `${Math.floor(s / 60)}M ${s % 60}S AGO`;
  if (s < 86400) return `${Math.floor(s / 3600)}H ${Math.floor((s % 3600) / 60)}M AGO`;
  return `${Math.floor(s / 86400)}D AGO`;
}

function stake(s) {
  if (!s) return "--";
  const whole = BigInt(s.staked_amount) / 10000000n;
  return `${whole.toLocaleString("en-US")}${s.status !== "active" ? ` (${s.status})` : ""}`;
}

function stateCell(status) {
  const label = { ok: "UP", degraded: "DEGRADED", down: "DOWN", unknown: "NO SIGNAL" }[status] ?? "NO SIGNAL";
  const cls = { ok: "up", degraded: "degraded", down: "down", unknown: "unknown" }[status] ?? "unknown";
  return el("span", { class: `state state--${cls}`, text: label });
}

function renderRegister() {
  const body = $("rows");
  body.replaceChildren();
  if (nodes.length === 0) {
    body.append(el("tr", {}, el("td", { colspan: "11", class: "empty", text: "/// NO NODES LISTED" })));
    return;
  }
  for (const n of nodes) {
    const r = n.reputation;
    const below = r && r.uptime_pct !== null && n.uptime_commitment_pct !== null && r.uptime_pct < n.uptime_commitment_pct;
    const row = el(
      "tr",
      { "data-id": n.id, tabindex: "0", "aria-selected": String(n.id === selected) },
      el("td", { class: "id", text: n.id }),
      el("td", { text: n.operator_name }),
      el("td", { text: n.membership_status }),
      el("td", {}, stateCell(n.health.status)),
      el("td", { class: `n${below ? " bad" : ""}`, text: pct(r?.uptime_pct) }),
      el("td", { class: "n", text: ms(r?.median_latency_ms ?? n.health.latency_ms) }),
      el("td", { class: `n${r && r.settlement_correctness_pct !== null && r.settlement_correctness_pct < 99 ? " bad" : ""}`, text: pct(r?.settlement_correctness_pct) }),
      el("td", { class: "n", text: r?.score === null || r?.score === undefined ? "--" : Number(r.score).toFixed(1) }),
      el("td", { text: ago(n.health.last_settlement_ts) }),
      el("td", { class: "n", text: stake(n.stake) }),
      el("td", { class: n.conformance_version_passed ? "" : "dimmed", text: n.conformance_version_passed ? `PASS ${n.conformance_version_passed}` : "NOT RUN" }),
    );
    const pick = () => {
      selected = n.id;
      renderRegister();
      loadDetail();
    };
    row.addEventListener("click", pick);
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        pick();
      }
    });
    body.append(row);
  }
}

function uptimeStrip(buckets) {
  const strip = el("div", { class: "strip", role: "img", "aria-label": "Uptime per interval" });
  if (buckets.length === 0) strip.append(el("i", { class: "none" }));
  for (const b of buckets) {
    const bar = el("i", { title: `${b.t}  ${pct(b.uptime_pct)}  ${b.probes} probes` });
    if (b.uptime_pct === null) bar.className = "none";
    else if (b.uptime_pct === 0) bar.className = "dead";
    else {
      bar.style.height = `${Math.max(6, b.uptime_pct)}%`;
      if (b.uptime_pct < 100) bar.className = "part";
    }
    strip.append(bar);
  }
  return strip;
}

function latencySpark(buckets) {
  const pts = buckets.filter((b) => b.median_latency_ms !== null);
  const root = svg("svg", { class: "spark", viewBox: "0 0 100 40", preserveAspectRatio: "none", role: "img", "aria-label": "Median latency per interval" });
  root.append(svg("line", { x1: 0, y1: 39.5, x2: 100, y2: 39.5 }));
  if (pts.length < 2) return root;
  const max = Math.max(...pts.map((p) => p.median_latency_ms), 1);
  const coords = pts.map((p, i) => `${((i / (pts.length - 1)) * 100).toFixed(2)},${(38 - (p.median_latency_ms / max) * 34).toFixed(2)}`);
  root.append(svg("polyline", { points: coords.join(" ") }));
  return root;
}

async function loadDetail() {
  const box = $("detail");
  if (!selected) return;
  const node = nodes.find((n) => n.id === selected);
  if (!node) return;
  // Several loads can be in flight at once (a tab click, a row click, the
  // periodic refresh). An answer draws only if it is for the node and window
  // now chosen and is not older than what is on screen: a slow answer for the
  // previous window must not overwrite the one just picked, and on a slow
  // link a newer request in flight must not stop an older good answer showing.
  const request = ++detailRequest;
  const shown = windowKey;
  let history, health;
  try {
    [history, health] = await Promise.all([
      fetch(`/v1/nodes/${encodeURIComponent(node.id)}/history?window=${shown}`).then((r) => r.json()),
      fetch(`/v1/nodes/${encodeURIComponent(node.id)}/health`).then((r) => r.json()),
    ]);
  } catch {
    return;
  }
  if (request < detailDrawn || node.id !== selected || shown !== windowKey) return;
  detailDrawn = request;
  const buckets = history.buckets ?? [];
  const latencies = buckets.map((b) => b.median_latency_ms).filter((v) => v !== null);
  const span = buckets.length ? `${buckets[0].t.slice(5, 16).replace("T", " ")}Z` : "--";

  const left = el(
    "div",
    { class: "panel" },
    el("h3", { text: `UPTIME / ${shown.toUpperCase()} / ${history.bucket_seconds}S BUCKETS` }),
    uptimeStrip(buckets),
    el("div", { class: "axis" }, el("span", { text: span }), el("span", { text: "NOW" })),
    el("h3", { text: `LATENCY P50 / PEAK ${latencies.length ? Math.max(...latencies) : "--"} MS`, style: "margin-top:18px" }),
    latencySpark(buckets),
    el("h3", { text: "RECENT PROBES", style: "margin-top:18px" }),
    el(
      "ul",
      { class: "log" },
      ...(health.recent_probes ?? []).slice(0, 8).map((p) =>
        el(
          "li",
          {},
          el("span", { class: "dimmed", text: (p.probed_at ?? "").slice(11, 19) }),
          el("span", { class: p.reachable ? "" : "bad", text: p.reachable ? "OK" : "FAIL" }),
          el("span", { text: p.reachable ? ms(p.latency_ms) : dash(p.failure_type) }),
        ),
      ),
    ),
  );

  const w = node.reputation_windows ?? {};
  const right = el(
    "div",
    { class: "panel" },
    el("p", { class: "bigid", text: node.id }),
    el("span", { class: "dimmed", text: `UNIT / ${node.membership_status}` }),
    el(
      "dl",
      { class: "kv" },
      el("dt", { text: "Endpoint" }), el("dd", { text: node.endpoint_url, style: "text-transform:none" }),
      el("dt", { text: "Operator" }), el("dd", { text: node.operator_name }),
      el("dt", { text: "State" }), el("dd", {}, stateCell(node.health.status)),
      el("dt", { text: "Last probe" }), el("dd", { text: ago(node.health.probed_at) }),
      el("dt", { text: "Last settlement" }), el("dd", { text: ago(node.health.last_settlement_ts) }),
      el("dt", { text: "Uptime 24h/7d/30d" }), el("dd", { text: [w["24h"], w["7d"], w["30d"]].map((x) => pct(x?.uptime_pct)).join(" / ") }),
      el("dt", { text: "Score 24h/7d/30d" }), el("dd", { text: [w["24h"], w["7d"], w["30d"]].map((x) => (x?.score == null ? "--" : Number(x.score).toFixed(1))).join(" / ") }),
      el("dt", { text: "Commitment" }), el("dd", { text: node.uptime_commitment_pct === null ? "--" : `${node.uptime_commitment_pct}%` }),
      el("dt", { text: "Stake" }), el("dd", { text: stake(node.stake) }),
      el("dt", { text: "Slashes" }), el("dd", { class: node.slash_count > 0 ? "bad" : "", text: String(node.slash_count) }),
      el("dt", { text: "Conformance" }), el("dd", { text: node.conformance_version_passed ? `PASS ${node.conformance_version_passed} / ${ago(node.conformance_passed_at)}` : "NOT RUN" }),
    ),
  );
  box.replaceChildren(left, right);
}

async function refresh() {
  try {
    const [list, status, slashes] = await Promise.all([
      fetch("/v1/nodes").then((r) => r.json()),
      fetch("/v1/status").then((r) => r.json()),
      fetch("/v1/slashes").then((r) => r.json()),
    ]);
    nodes = list.nodes ?? [];
    $("r-up").textContent = String(status.nodes_up).padStart(2, "0");
    $("r-total").textContent = `/ ${String(status.nodes_listed).padStart(2, "0")}`;
    $("r-rescued").textContent = String(status.settlements_rescued_by_failover).padStart(2, "0");
    $("r-settled").textContent = String(status.settlements_reported).padStart(2, "0");
    $("r-network").textContent = status.network;
    $("r-spec").textContent = `V${status.conformance_spec_version}`;
    $("r-probe").textContent = ago(status.last_probe_cycle_at);
    $("registry").textContent = `REGISTRY: ${status.registry_contract ? `${status.registry_contract.slice(0, 6)}...${status.registry_contract.slice(-6)}` : "NOT CONFIGURED"}`;
    const link = $("link-state");
    link.textContent = ">>> LIVE";
    link.className = "live";
    if (!selected && nodes[0]) selected = nodes[0].id;
    renderRegister();
    renderSlashes(slashes.slashes ?? []);
    await loadDetail();
  } catch {
    const link = $("link-state");
    link.textContent = ">>> LINK LOST";
    link.className = "bad";
  }
}

function renderSlashes(rows) {
  const body = $("slashes");
  body.replaceChildren();
  if (rows.length === 0) {
    body.append(el("tr", {}, el("td", { colspan: "6", class: "empty", text: "/// NO SLASH EVENTS" })));
    return;
  }
  for (const s of rows) {
    body.append(
      el(
        "tr",
        {},
        el("td", { text: dash(s.onchain_id) }),
        el("td", { class: "id wrap", text: s.node_id.length > 20 ? `${s.node_id.slice(0, 6)}...${s.node_id.slice(-6)}` : s.node_id }),
        el("td", { text: s.reason.replaceAll("_", " ") }),
        el("td", { class: "n", text: (BigInt(s.amount_slashed) / 10000000n).toLocaleString("en-US") }),
        el("td", { class: s.status === "finalized" ? "bad" : "", text: s.disputed ? `${s.status} / disputed` : s.status }),
        el("td", { class: "wrap dimmed", text: s.evidence_ref, style: "text-transform:none" }),
      ),
    );
  }
}

for (const btn of document.querySelectorAll(".tabs button")) {
  btn.addEventListener("click", () => {
    windowKey = btn.dataset.window;
    for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-pressed", String(b === btn));
    loadDetail();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function caseList(cases) {
  return el(
    "ul",
    { class: "cases" },
    ...cases.map((c) =>
      el(
        "li",
        {},
        el("span", { class: c.status === "fail" ? "bad" : c.status === "skip" ? "dimmed" : "", text: c.status }),
        el("span", { text: c.id }),
        el("span", { class: "t", text: `${c.durationMs}MS` }),
        c.detail ? el("span", { class: "why", text: c.detail }) : null,
      ),
    ),
  );
}

// One cell per case: filled when passed, red when failed, hatched while running.
function progressView(job, startedAt) {
  const p = job.progress;
  const cells = [];
  for (let i = 0; i < p.total; i++) {
    const done = p.cases[i];
    const cls = done ? (done.status === "pass" ? "" : done.status === "fail" ? "dead" : "none") : i === p.completed ? "part" : "none";
    cells.push(el("i", { class: cls, style: done || i === p.completed ? "height:100%" : null }));
  }
  const n = (v) => String(v).padStart(2, "0");
  const secs = Math.round((Date.now() - startedAt) / 1000);
  return [
    el("p", { class: "verdict", id: "test-progress", text: `/// RUNNING ${n(p.completed)}/${n(p.total)} / T+${secs}S / ${p.current_case ?? "STARTING"}` }),
    el("div", { class: "strip strip--cases", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(p.total), "aria-valuenow": String(p.completed), "aria-label": "Conformance cases completed" }, ...cells),
    caseList(p.cases),
  ];
}

$("selftest").addEventListener("submit", async (e) => {
  e.preventDefault();
  const out = $("test-out");
  const run = $("run");
  const fail = (text) => out.replaceChildren(el("p", { class: "verdict verdict--fail", id: "test-verdict", text }));
  run.disabled = true;
  run.textContent = "RUNNING...";
  out.replaceChildren(el("p", { class: "empty", text: "/// STARTING SUITE" }));
  try {
    // The suite settles real payments and can run for minutes, so it is
    // started as a job and polled rather than held open as one request.
    const res = await fetch("/v1/conformance/self-test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint_url: $("endpoint").value.trim(), async: true }),
    });
    let job = await res.json();
    if (res.status !== 202) return fail(`REFUSED: ${job.error ?? res.status}`);
    const startedAt = Date.now();
    let misses = 0;
    while (job.status === "running") {
      out.replaceChildren(...progressView(job, startedAt));
      await sleep(job.poll_after_ms ?? 2000);
      try {
        const next = await fetch(job.status_url);
        if (next.status === 404) return fail("JOB LOST: THE SERVICE RESTARTED. RUN IT AGAIN.");
        job = { ...(await next.json()), status_url: job.status_url };
        misses = 0;
      } catch (err) {
        // The run continues server-side; keep asking through a short outage.
        if (++misses > 15) throw err;
      }
    }
    const report = job.report;
    if (!report) return fail(`SUITE DID NOT COMPLETE: ${job.error ?? "NO REPORT"}`);
    out.replaceChildren(
      el("p", {
        class: `verdict${report.passed ? "" : " verdict--fail"}`,
        id: "test-verdict",
        text: `${report.passed ? "CONFORMANT" : "NOT CONFORMANT"} / SPEC ${report.specVersion} / ${report.counts.pass} PASS / ${report.counts.fail} FAIL / ${report.counts.skip} SKIP`,
      }),
      el("p", { class: "hint hint--out", text: `RPC round trip ${report.conditions?.rpcRoundTripMs ?? "--"} ms. Test payments valid for ${report.conditions?.maxTimeoutSeconds ?? "--"} s. ${report.transactions.length} settled on-chain.` }),
      caseList(report.cases),
    );
    refresh();
  } catch (err) {
    fail(`REQUEST FAILED: ${err.message}`);
  } finally {
    run.disabled = false;
    run.textContent = "RUN SUITE >>>";
  }
});

setInterval(() => {
  $("clock").textContent = `${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC`;
}, 1000);
refresh();
setInterval(refresh, REFRESH_MS);

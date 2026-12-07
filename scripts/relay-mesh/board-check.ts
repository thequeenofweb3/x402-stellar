// SPDX-License-Identifier: Apache-2.0
/**
 * Drives the health board's interactive controls in a real browser.
 *
 *   pnpm board:check
 *
 * Starts two facilitator nodes and the mesh service, opens the board in the
 * system's Chrome (headless, over the DevTools protocol; nothing is
 * downloaded), and uses real mouse and keyboard input to exercise:
 *
 *   1. first load: live data, a node selected, telemetry drawn
 *   2. the 1H / 24H / 7D / 30D window tabs
 *   3. selecting a node row, by mouse and by keyboard
 *   4. selection and window surviving the 5-second refresh
 *   5. the self-certify form: a refused endpoint, then a full conformance
 *      run against a live node, with progress, to its verdict
 *   6. the same page at phone width
 *
 * Any uncaught exception or console error on the page fails the run.
 * Screenshots go to docs/relay-mesh/evidence/. Set CHROME_BIN to use another browser.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SPEC_VERSION } from "@relay-mesh/conformance";
import { describeLink, loadKeys, measureLink, ROOT, type Service, sleep, startService, stopService, waitForHttp } from "./lib.ts";

// Not 4190 for DevTools: `fetch` refuses that port (it is on the WHATWG blocked-port list).
const PORT = { mesh: 4100, nodeA: 4101, nodeB: 4102, devtools: 4191 };
const url = (port: number) => `http://127.0.0.1:${port}`;
const CHROME = process.env.CHROME_BIN ?? "/usr/bin/google-chrome";
const SUITE_TIMEOUT_MS = Number(process.env.BOARD_SUITE_TIMEOUT_MS ?? 40 * 60_000);

const keys = loadKeys();
const services: Service[] = [];
let chrome: ChildProcess | undefined;
let passed = 0;
const failures: string[] = [];

function check(cond: unknown, what: string): void {
  if (cond) {
    passed += 1;
    console.log(`     ok    ${what}`);
  } else {
    failures.push(what);
    console.log(`     FAIL  ${what}`);
  }
}

// ------------------------------------------------------------ DevTools client

interface PageEvent {
  method: string;
  params: Record<string, any>;
}

class Page {
  private next = 1;
  private readonly pending = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  readonly events: PageEvent[] = [];

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(String(m.data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, any> };
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p?.reject(new Error(msg.error.message));
        else p?.resolve(msg.result);
      } else if (msg.method) this.events.push({ method: msg.method, params: msg.params ?? {} });
    });
  }

  static async open(devtools: string): Promise<Page> {
    const target = (await (await fetch(`${devtools}/json/new?about:blank`, { method: "PUT" })).json()) as { webSocketDebuggerUrl: string };
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("could not connect to the browser's DevTools socket")));
    });
    const page = new Page(ws);
    for (const domain of ["Page", "Runtime", "Log", "Network"]) await page.send(`${domain}.enable`);
    return page;
  }

  send<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise<T>((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  /** Evaluates an expression in the page and returns its JSON value. */
  async eval<T>(expression: string): Promise<T> {
    const r = await this.send<{ result: { value: T }; exceptionDetails?: { text: string } }>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`page evaluation failed: ${r.exceptionDetails.text}`);
    return r.result.value;
  }

  async waitFor(expression: string, what: string, timeoutMs = 30_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.eval<boolean>(`Boolean(${expression})`).catch(() => false)) return true;
      await sleep(200);
    }
    console.log(`           timed out after ${timeoutMs} ms waiting for: ${what}`);
    return false;
  }

  /** A real mouse click at the centre of the element, scrolled into view first. */
  async click(selector: string): Promise<void> {
    const at = await this.eval<{ x: number; y: number } | null>(
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
    );
    if (!at) throw new Error(`nothing matches ${selector}`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await this.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
    }
  }

  async press(key: "Enter" | " "): Promise<void> {
    const code = key === "Enter" ? { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" } : { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...code });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...code });
  }

  async type(selector: string, text: string): Promise<void> {
    await this.click(selector);
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).select()`);
    await this.send("Input.insertText", { text });
  }

  async screenshot(file: string): Promise<void> {
    const shot = await this.send<{ data: string }>("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    writeFileSync(file, Buffer.from(shot.data, "base64"));
    console.log(`     shot  ${file}`);
  }

  requestsTo(fragment: string): number {
    return this.events.filter((e) => e.method === "Network.responseReceived" && String(e.params.response?.url).includes(fragment) && e.params.response.status === 200).length;
  }
}

// --------------------------------------------------------------------- checks

const text = (selector: string) => `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? "")`;
const BUCKETS: Record<string, number> = { "1h": 60, "24h": 900, "7d": 7200, "30d": 28800 };

async function main(): Promise<void> {
  console.log("Relay Mesh health board: interactive check in headless Chrome");
  console.log(`  link   ${describeLink(await measureLink(3))}`);
  const work = mkdtempSync(join(tmpdir(), "relaymesh-board-"));

  const nodeEnv = (id: "nodeA" | "nodeB") => ({
    NODE_ID: id === "nodeA" ? "node-a" : "node-b",
    OPERATOR_NAME: id === "nodeA" ? "Founding Operator A" : "Independent Operator B",
    PORT: String(PORT[id]),
    FACILITATOR_SECRETS: keys[id].secret,
    DATA_DIR: join(work, id),
    RELAYMESH_FAULT: "",
  });
  services.push(startService("nodeA", "packages/facilitator/src/cli.ts", nodeEnv("nodeA")), startService("nodeB", "packages/facilitator/src/cli.ts", nodeEnv("nodeB")));
  await Promise.all([PORT.nodeA, PORT.nodeB].map((p) => waitForHttp(`${url(p)}/x402/v1/health`, 300_000, (s) => s === 200)));
  services.push(
    startService("mesh", "packages/mesh/src/cli.ts", {
      PORT: String(PORT.mesh),
      DATA_DIR: join(work, "mesh"),
      SEED_NODES: JSON.stringify([
        { id: "node-a", operator_name: "Founding Operator A", endpoint_url: url(PORT.nodeA), pubkey: keys.nodeA.public },
        { id: "node-b", operator_name: "Independent Operator B", endpoint_url: url(PORT.nodeB), pubkey: keys.nodeB.public },
      ]),
      PROBE_INTERVAL_MS: "2000",
      SNAPSHOT_INTERVAL_MS: "4000",
      CANARY_EVERY: "0",
      MESH_PAYER_SECRET: keys.conformancePayer.secret,
      MESH_PAY_TO: keys.conformanceSink.public,
      ALLOW_PRIVATE_ENDPOINTS: "true",
    }),
  );
  await waitForHttp(`${url(PORT.mesh)}/v1/status`, 400_000, (s) => s === 200);
  await sleep(6_000); // a few probes and one reputation snapshot
  console.log("  two nodes and the mesh service are up");

  chrome = spawn(
    CHROME,
    ["--headless=new", `--remote-debugging-port=${PORT.devtools}`, `--user-data-dir=${join(work, "chrome")}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--window-size=1440,1000", "about:blank"],
    { stdio: "ignore", detached: true },
  );
  await waitForHttp(`${url(PORT.devtools)}/json/version`, 60_000, (s) => s === 200);
  const version = (await (await fetch(`${url(PORT.devtools)}/json/version`)).json()) as { Browser: string };
  console.log(`  browser ${version.Browser}`);
  const page = await Page.open(url(PORT.devtools));
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.navigate", { url: `${url(PORT.mesh)}/` });

  console.log("\n[1] first load");
  check(await page.waitFor(`${text("#link-state")}.includes("LIVE")`, "link state LIVE", 60_000), "board reaches the LIVE state");
  check((await page.eval<number>(`document.querySelectorAll("#rows tr[data-id]").length`)) === 2, "register lists both nodes");
  check(await page.waitFor(`document.querySelector('#rows tr[data-id="node-a"]')?.getAttribute("aria-selected") === "true"`, "node-a selected"), "the first node is selected by default");
  check(await page.waitFor(`${text("#detail .bigid")} === "node-a"`, "detail for node-a"), "telemetry panel shows the selected node");
  check((await page.eval<number>(`document.querySelectorAll("#detail .strip i").length`)) > 0, "uptime strip is drawn");
  check((await page.eval<string>(text("#r-up"))) === "02", "readout counts two nodes up");

  console.log("\n[2] window tabs");
  for (const w of ["24h", "7d", "30d", "1h"]) {
    const before = page.requestsTo(`/history?window=${w}`);
    await page.click(`.tabs button[data-window="${w}"]`);
    const pressed = await page.eval<string[]>(`[...document.querySelectorAll(".tabs button")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.window)`);
    check(pressed.length === 1 && pressed[0] === w, `${w.toUpperCase()} tab: it alone is pressed`);
    const heading = `UPTIME / ${w.toUpperCase()} / ${BUCKETS[w]}S BUCKETS`;
    check(await page.waitFor(`${text("#detail h3")} === ${JSON.stringify(heading)}`, heading), `${w.toUpperCase()} tab: panel redrawn as "${heading}"`);
    check(page.requestsTo(`/history?window=${w}`) > before, `${w.toUpperCase()} tab: history fetched for that window`);
  }

  console.log("\n[3] selecting a node");
  await page.click('#rows tr[data-id="node-b"] td.id');
  check(await page.waitFor(`document.querySelector('#rows tr[data-id="node-b"]')?.getAttribute("aria-selected") === "true"`, "node-b selected"), "clicking a row selects it");
  check(await page.waitFor(`${text("#detail .bigid")} === "node-b"`, "detail for node-b"), "telemetry panel switches to the clicked node");
  check((await page.eval<string>(`document.querySelector("#detail .kv dd")?.textContent ?? ""`)) === url(PORT.nodeB), "panel shows that node's endpoint");
  check((await page.eval<number>(`document.querySelectorAll('#rows tr[aria-selected="true"]').length`)) === 1, "only one row is selected");
  // Keyboard: rows are focusable and Enter selects. The table is redrawn every 5 s, so focus and key go together.
  let byKeyboard = false;
  for (let attempt = 0; attempt < 3 && !byKeyboard; attempt++) {
    await page.eval(`document.querySelector('#rows tr[data-id="node-a"]').focus()`);
    await page.press("Enter");
    byKeyboard = await page.waitFor(`${text("#detail .bigid")} === "node-a"`, "detail for node-a after Enter", 4_000);
  }
  check(byKeyboard, "a focused row is selected with the Enter key");

  console.log("\n[4] state survives the periodic refresh");
  await page.click('#rows tr[data-id="node-b"] td.id');
  await page.click('.tabs button[data-window="24h"]');
  const refreshes = page.requestsTo("/v1/nodes");
  for (let i = 0; i < 80 && page.requestsTo("/v1/nodes") < refreshes + 2; i++) await sleep(250);
  check(page.requestsTo("/v1/nodes") >= refreshes + 2, "the board refreshed twice on its own");
  check(await page.waitFor(`${text("#detail .bigid")} === "node-b" && document.querySelector('#rows tr[data-id="node-b"]')?.getAttribute("aria-selected") === "true"`, "node-b still selected", 30_000), "selected node kept across refreshes");
  check(await page.waitFor(`${text("#detail h3")} === "UPTIME / 24H / 900S BUCKETS" && document.querySelector('.tabs button[data-window="24h"]').getAttribute("aria-pressed") === "true"`, "24H still shown", 30_000), "selected window kept across refreshes");
  // And it stays that way: no late answer for the old node or window redraws the panel.
  let drift = "";
  for (let i = 0; i < 24 && !drift; i++) {
    await sleep(500);
    const now = await page.eval<string>(`${text("#detail .bigid")} + " | " + ${text("#detail h3")}`);
    if (now !== "node-b | UPTIME / 24H / 900S BUCKETS") drift = now;
  }
  check(!drift, `the panel does not drift back over the next 12 s${drift ? `: showed "${drift}"` : ""}`);
  await page.screenshot(join(ROOT, "docs/relay-mesh/evidence/board-check-desktop.png"));

  console.log("\n[5] self-certify form");
  await page.type("#endpoint", "ftp://facilitator.example.org");
  await page.click("#run");
  check(await page.waitFor(`${text("#test-verdict")}.startsWith("REFUSED")`, "refusal verdict"), `an unusable endpoint is refused on the page: "${await page.eval<string>(text("#test-verdict"))}"`);
  check(await page.waitFor(`!document.querySelector("#run").disabled`, "button enabled"), "the button is usable again after a refusal");

  await page.type("#endpoint", url(PORT.nodeB));
  const suiteStarted = Date.now();
  await page.click("#run");
  check(await page.waitFor(`document.querySelector("#run").disabled && ${text("#run")} === "RUNNING..."`, "button busy"), "the button shows the run in progress and is disabled");
  check(await page.waitFor(`${text("#test-progress")}.includes("RUNNING")`, "progress line", 60_000), "a progress line appears");
  check((await page.eval<number>(`document.querySelectorAll(".strip--cases i").length`)) === 29, "progress strip has one cell per case (29)");
  const seen = new Set<number>();
  let shot = false;
  let verdict = "";
  while (Date.now() - suiteStarted < SUITE_TIMEOUT_MS) {
    verdict = await page.eval<string>(text("#test-verdict"));
    if (verdict) break;
    const now = await page.eval<string>(`document.querySelector(".strip--cases")?.getAttribute("aria-valuenow") ?? ""`);
    if (now !== "" && !seen.has(Number(now))) {
      seen.add(Number(now));
      console.log(`           ${await page.eval<string>(text("#test-progress"))}`);
      if (!shot && Number(now) >= 3) {
        shot = true;
        await page.screenshot(join(ROOT, "docs/relay-mesh/evidence/board-check-selftest-running.png"));
      }
    }
    await sleep(1_000);
  }
  const minutes = ((Date.now() - suiteStarted) / 60_000).toFixed(1);
  check(seen.size >= 3, `progress advanced while the suite ran (${seen.size} distinct readings)`);
  check(verdict.startsWith(`CONFORMANT / SPEC ${SPEC_VERSION} / 29 PASS / 0 FAIL / 0 SKIP`), `the run ends in a verdict after ${minutes} min: "${verdict || "none before the timeout"}"`);
  check((await page.eval<number>(`document.querySelectorAll("#test-out .cases li").length`)) === 29, "all 29 case results are listed");
  check(await page.waitFor(`!document.querySelector("#run").disabled && ${text("#run")} === "RUN SUITE >>>"`, "button restored"), "the button is restored when the run ends");
  check(await page.waitFor(`document.querySelector('#rows tr[data-id="node-b"] td:last-child')?.textContent === "PASS ${SPEC_VERSION}"`, "register shows the pass", 15_000), `the register shows node-b as PASS ${SPEC_VERSION} afterwards`);
  await page.screenshot(join(ROOT, "docs/relay-mesh/evidence/board-check-selftest-done.png"));

  console.log("\n[6] phone width");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(500);
  check(await page.eval<boolean>(`document.documentElement.scrollWidth <= window.innerWidth`), "no horizontal page scroll at 390 px");
  await page.click('.tabs button[data-window="7d"]');
  check(await page.waitFor(`${text("#detail h3")} === "UPTIME / 7D / 7200S BUCKETS"`, "7D at phone width"), "tabs work at 390 px");
  await page.click('#rows tr[data-id="node-a"] td.id');
  check(await page.waitFor(`${text("#detail .bigid")} === "node-a"`, "node-a at phone width"), "row selection works at 390 px");
  await page.screenshot(join(ROOT, "docs/relay-mesh/evidence/board-check-phone.png"));

  console.log("\n[7] console");
  const exceptions = page.events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => String(e.params.exceptionDetails?.exception?.description ?? e.params.exceptionDetails?.text));
  const consoleErrors = page.events
    .filter((e) => e.method === "Runtime.consoleAPICalled" && e.params.type === "error")
    .map((e) => (e.params.args as Array<{ value?: unknown; description?: string }>).map((a) => String(a.value ?? a.description)).join(" "));
  const logErrors = page.events.filter((e) => e.method === "Log.entryAdded" && e.params.entry.level === "error").map((e) => ({ text: String(e.params.entry.text), url: String(e.params.entry.url ?? "") }));
  // The one deliberate error response: the endpoint the form was asked to refuse.
  const expected = (x: { text: string; url: string }) => x.url.endsWith("/v1/conformance/self-test") && x.text.includes("400");
  // Web fonts come from Google Fonts; offline or on a bad link the board falls back to system fonts.
  const fonts = logErrors.filter((x) => /fonts\.(googleapis|gstatic)\.com/.test(x.url));
  const other = logErrors.filter((x) => !fonts.includes(x) && !expected(x));
  check(exceptions.length === 0, `no uncaught exceptions${exceptions.length ? `: ${exceptions.join(" | ")}` : ""}`);
  check(consoleErrors.length === 0, `no console.error calls${consoleErrors.length ? `: ${consoleErrors.join(" | ")}` : ""}`);
  check(other.length === 0, `no failed requests besides the refusal under test${other.length ? `: ${other.map((x) => `${x.text} ${x.url}`).join(" | ")}` : ""}`);
  if (fonts.length > 0) console.log(`     note  ${fonts.length} web font request(s) failed; the board fell back to system fonts`);

  rmSync(work, { recursive: true, force: true });
}

async function shutdown(): Promise<void> {
  if (chrome?.pid) {
    try {
      process.kill(-chrome.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  await Promise.all(services.map((s) => stopService(s)));
}

process.on("SIGINT", () => void shutdown().then(() => process.exit(130)));

main()
  .catch((err) => {
    failures.push(`aborted: ${(err as Error).message}`);
    console.error(`\nboard-check aborted: ${(err as Error).message}`);
    for (const svc of services) {
      const tail = svc.output.slice(-4);
      if (tail.length > 0) console.error(`--- last output of ${svc.name} ---\n${tail.join("\n")}`);
    }
  })
  .finally(async () => {
    await shutdown();
    console.log(`\n${passed} checks passed, ${failures.length} failed`);
    if (failures.length > 0) {
      for (const f of failures) console.log(`  FAILED: ${f}`);
      console.log("\nBOARD CHECK FAILED");
      process.exit(1);
    }
    console.log("\nBOARD CHECK PASSED");
    process.exit(0);
  });

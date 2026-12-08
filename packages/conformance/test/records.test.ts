// SPDX-License-Identifier: Apache-2.0
/**
 * XST-007a: conformance case records (rule S1). Source of truth: docs/scoreboard/SPEC.md section 1,
 * work/XST-007/CONTRACT.md (007a row and user answers 11, 12). No network: the only process spawned is
 * the local CLI `--list` command, which prints the case list and exits.
 *
 * API the implementer provides (this test defines it; keep it minimal):
 *
 *   packages/conformance/src/records.ts (re-exported from src/index.ts)
 *     validateRecord(value: unknown): string[]
 *       Schema check only (SPEC 1.8 rule 1) against cases/schema.json with ajv 8 (draft-07).
 *       Returns [] when valid. Every error string names the offending field by its dotted path from
 *       the record root, e.g. "spec.commit", "security_rule", "title" (a missing required field is
 *       named by its own path, not only its parent's).
 *     loadRecords(dir: string, opts?: { root?: string }): { records: CaseRecord[]; unscored: UnscoredRecord[] }
 *       Reads every `*.yaml` file in `dir` (nothing else; schema.json sits in the same folder) and
 *       applies all of SPEC 1.8 rules 1-5. `opts.root` is the directory `spec.snapshot` is relative
 *       to (default: the repository root). Never throws on a bad record, including a YAML syntax error.
 *       CaseRecord: the parsed record (at least id, title, status, profile, spec, ...).
 *       UnscoredRecord: { file: string; id?: string; errors: string[] }, where `file` is the base name
 *       (e.g. "foo.yaml") and `id` is set when one could be read.
 *       A record that is unscored is not in `records`. A valid `deprecated` record is in `records`.
 *
 *   packages/conformance/src/suite.ts (re-exported from src/index.ts)
 *     planCases(profile: Profile, loaded: { records; unscored }): { run: CaseRecord[]; unscored: CaseResult[] }
 *       `run`: the records the suite sends to the target: in `records`, status `active`, and selected
 *       by the runner profile (SPEC 1.4: `x402` = every record whose profile is not `mesh`; `mesh` = all).
 *       `unscored`: one report row per unscored record (SPEC 1.8: listed with the reason, never PASS,
 *       FAIL or WARN). Until XST-007b adds the S3 states, a row is a CaseResult with `status: "skip"` and
 *       `detail` starting with "unscored: " followed by the record's errors. `id` is the record id, or
 *       the file base name without `.yaml` when no id could be read. Deprecated records appear in neither.
 *     runConformance must send only `planCases(...).run` and must put `planCases(...).unscored` into the
 *     report; that path needs an injected fetch/RPC (XST-007b) and is asserted there, not here.
 *     listCases / `pnpm conformance --list` must list the case ids from the records.
 *
 * Tests that read only the data (quote, hash, ids, CLI list) pass before records.ts exists.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";

// ---------- paths and fixtures ----------

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CASES_DIR = join(ROOT, "packages/conformance/cases");
const FIXTURES = join(ROOT, "packages/conformance/test/fixtures/records");
const SPEC_MD = join(ROOT, "docs/scoreboard/SPEC.md");
const SNAPSHOT_DIR = "docs/scoreboard/spec-snapshot/";
/** x402 pin, SPEC 1.2 (`spec.commit`) and CONTRACT user answer 1. */
const X402_PIN = "90e3913076b8c5a4681ca80f3658ea0c13af1bee";
/** CONTRACT 007a, first acceptance criterion: the minimum required set. */
const CONTRACT_MINIMUM = [
  "id",
  "status",
  "profile",
  "spec",
  "spec.doc",
  "spec.commit",
  "spec.section",
  "spec.level",
  "spec.quote_sha256",
  "applies_if",
  "request",
  "expected",
  "sabotage_mock",
];
/** CONTRACT baseline: 29 cases, 22 x402 and 7 mesh. */
const EXPECTED_RECORDS = 29;

type Rec = Record<string, unknown> & { id?: unknown; spec: Record<string, unknown> };
interface QuoteFixture {
  snapshot: string;
  quote: string;
}
interface UnscoredRecord {
  file: string;
  id?: string;
  errors: string[];
}
interface LoadedRecords {
  records: Array<Record<string, unknown> & { id: string; status: string; profile: string }>;
  unscored: UnscoredRecord[];
}
interface RecordsApi {
  validateRecord(value: unknown): string[];
  loadRecords(dir: string, opts?: { root?: string }): LoadedRecords;
}
interface PlanRow {
  id: string;
  status: string;
  detail?: string;
}
interface PlanApi {
  planCases(profile: "x402" | "mesh", loaded: LoadedRecords): { run: Array<{ id: string }>; unscored: PlanRow[] };
}

async function recordsApi(): Promise<RecordsApi> {
  return (await import("../src/records.ts")) as unknown as RecordsApi;
}
async function planApi(): Promise<PlanApi> {
  const mod = (await import("../src/suite.ts")) as unknown as Partial<PlanApi>;
  expect(typeof mod.planCases, "suite.ts must export planCases (SPEC 1.8)").toBe("function");
  return mod as PlanApi;
}

/** SPEC 1.5 byte rule: lowercase hex SHA-256 of the UTF-8 bytes of the parsed quote, nothing added or trimmed. */
function sha256(s: string, encoding: BufferEncoding = "utf8"): string {
  return createHash("sha256").update(s, encoding).digest("hex");
}

const QUOTES = parse(readFileSync(join(FIXTURES, "quotes.yaml"), "utf8")) as Record<string, QuoteFixture>;
function quote(name: string): QuoteFixture {
  const q = QUOTES[name];
  if (!q) throw new Error(`fixture quote ${name} missing from quotes.yaml`);
  return q;
}

function base(): Rec {
  return parse(readFileSync(join(FIXTURES, "base.yaml"), "utf8")) as Rec;
}

/** A valid record variant: base with another quote (hash recomputed by SPEC 1.5) and spec fields overridden. */
function variant(o: {
  id?: string;
  quote?: string;
  level?: string;
  level_source?: string;
  profile?: string;
  status?: string;
  extra?: Record<string, unknown>;
}): Rec {
  const r = base();
  if (o.id !== undefined) {
    r.id = o.id;
    r.sabotage_mock = `packages/conformance/test/mocks/sabotage/${o.id}.ts`;
  }
  if (o.quote !== undefined) {
    const q = quote(o.quote);
    r.spec.quote = q.quote;
    r.spec.snapshot = q.snapshot;
    r.spec.quote_sha256 = sha256(q.quote);
  }
  if (o.level !== undefined) r.spec.level = o.level;
  if (o.level_source !== undefined) r.spec.level_source = o.level_source;
  if (o.profile !== undefined) r.profile = o.profile;
  if (o.status !== undefined) r.status = o.status;
  Object.assign(r, o.extra ?? {});
  return r;
}

function withoutField(r: Rec, dotted: string): Rec {
  const parts = dotted.split(".");
  let obj: Record<string, unknown> = r;
  for (const p of parts.slice(0, -1)) obj = obj[p] as Record<string, unknown>;
  delete obj[parts[parts.length - 1]!];
  return r;
}

/** True when some error names `field` as a whole dotted path (not as part of a longer name). */
function names(errors: string[], field: string): boolean {
  const esc = field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^A-Za-z0-9_.])${esc}($|[^A-Za-z0-9_.]|\\.(?![A-Za-z0-9_]))`);
  return errors.some((e) => re.test(e));
}

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
/** Writes records into a fresh temp dir. A string value is written as-is (raw YAML text). */
function caseDir(files: Record<string, Rec | string>): string {
  const dir = mkdtempSync(join(tmpdir(), "xst007a-"));
  tmpDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), typeof content === "string" ? content : stringify(content), "utf8");
  }
  return dir;
}
function fileOf(r: Rec): string {
  return `${String(r.id)}.yaml`;
}

/** Required fields, derived from the SPEC 1.2 table ("Req." column = yes), not from schema.json. */
function requiredFieldsFromSpec(): string[] {
  const md = readFileSync(SPEC_MD, "utf8");
  const start = md.indexOf("### 1.2 Fields");
  const end = md.indexOf("### 1.3", start);
  if (start < 0 || end < 0) return [];
  return [...md.slice(start, end).matchAll(/^\| `([a-z0-9_.]+)` \| yes \|/gm)].map((m) => m[1]!);
}
const REQUIRED = requiredFieldsFromSpec();

/** The real records, parsed directly (independent of the loader under test). */
const CASE_FILES = readdirSync(CASES_DIR).filter((f) => f.endsWith(".yaml")).sort();
const CASES = CASE_FILES.map((file) => ({ file, rec: parse(readFileSync(join(CASES_DIR, file), "utf8")) as Rec }));

// Non-blocking child process (XST-007 contract, locked-test change 007b1, REVIEW-sec-007b1 B1-4): a blocking
// execFileSync froze the vitest worker for the whole child run and caused 'Timeout calling "onTaskUpdate"'.
// Same command and arguments as before; a non-zero exit or a timeout still rejects and fails the test.
const execFileAsync = promisify(execFile);

async function cliList(profile: "mesh" | "x402"): Promise<string[]> {
  const { stdout: out } = await execFileAsync("pnpm", ["-s", "conformance", "--list", "--profile", profile], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return out
    .split("\n")
    .map((l) => l.trim().split(/\s+/)[0] ?? "")
    .filter((id) => id.length > 0);
}

// ---------- tests ----------

describe("required fields (SPEC 1.2)", () => {
  it("the list derived from SPEC 1.2 is non-empty and covers the contract's minimum list", () => {
    expect(REQUIRED.length).toBeGreaterThan(0);
    for (const f of CONTRACT_MINIMUM) expect(REQUIRED, `SPEC 1.2 must mark ${f} required`).toContain(f);
  });

  it("positive control: the base fixture validates and loads as one scored record", async () => {
    const { validateRecord, loadRecords } = await recordsApi();
    const r = base();
    expect(validateRecord(r)).toEqual([]);
    const loaded = loadRecords(caseDir({ [fileOf(r)]: r }), { root: ROOT });
    expect(loaded.unscored).toEqual([]);
    expect(loaded.records.map((x) => x.id)).toEqual([r.id]);
  });

  it.each(REQUIRED)("S1 missing required field: a record without `%s` is rejected, the error names it, and it loads as unscored", async (field) => {
    const { validateRecord, loadRecords } = await recordsApi();
    const r = withoutField(base(), field);
    const errors = validateRecord(r);
    expect(errors.length).toBeGreaterThan(0);
    expect(names(errors, field), `errors must name ${field}: ${JSON.stringify(errors)}`).toBe(true);

    const file = fileOf(base());
    const loaded = loadRecords(caseDir({ [file]: r }), { root: ROOT });
    expect(loaded.records).toEqual([]);
    expect(loaded.unscored.map((u) => u.file)).toEqual([file]);
    expect(names(loaded.unscored[0]!.errors, field), JSON.stringify(loaded.unscored[0]!.errors)).toBe(true);
  });

  it("S1 unknown field: an unknown top-level field is rejected and named", async () => {
    const { validateRecord } = await recordsApi();
    const errors = validateRecord(variant({ extra: { verdict_hint: "pass" } }));
    expect(names(errors, "verdict_hint"), JSON.stringify(errors)).toBe(true);
  });
});

describe("level_source rules (SPEC 1.3, 1.4)", () => {
  it("fixture quotes occur verbatim in their snapshots and hold what quotes.yaml says", () => {
    for (const [name, q] of Object.entries(QUOTES)) {
      expect(readFileSync(join(ROOT, q.snapshot), "utf8"), name).toContain(q.quote);
    }
    expect(quote("must").quote).toMatch(/\bMUST\b/);
    expect(quote("should").quote).not.toMatch(/\b(MUST|MAY)\b/);
    expect(quote("may").quote).not.toMatch(/\b(MUST|SHOULD)\b/);
    expect(quote("no_keyword").quote).not.toMatch(/\b(MUST|SHOULD|MAY)\b|\|\s*Required\s*\|/);
    expect(quote("optional_row").quote).not.toMatch(/Required/);
  });

  describe("accepted (positive controls)", () => {
    const ok: Array<[string, Parameters<typeof variant>[0]]> = [
      ["keyword MUST, quote holds MUST, core", { quote: "must", level: "MUST", level_source: "keyword", profile: "core" }],
      ["keyword SHOULD, quote holds SHOULD, optional", { quote: "should", level: "SHOULD", level_source: "keyword", profile: "optional" }],
      ["keyword MAY, quote holds MAY, optional", { quote: "may", level: "MAY", level_source: "keyword", profile: "optional" }],
      ["required-field MUST, quote has Required cells, core", { quote: "required_rows", level: "MUST", level_source: "required-field", profile: "core" }],
      ["endpoint-purpose MUST, core", { quote: "no_keyword", level: "MUST", level_source: "endpoint-purpose", profile: "core" }],
      // Mesh records may quote only docs/relay-mesh/conformance.md (SPEC 1.5): the spec block of a real mesh record.
      ["none NONE, mesh, active", { profile: "mesh", status: "active", extra: { spec: { ...CASES.find((c) => c.rec.profile === "mesh")!.rec.spec, level: "NONE", level_source: "none" } } }],
      ["none NONE, security, tentative", { quote: "no_keyword", level: "NONE", level_source: "none", profile: "security", status: "tentative" }],
      ["none NONE, resilience, tentative", { quote: "no_keyword", level: "NONE", level_source: "none", profile: "resilience", status: "tentative" }],
    ];
    it.each(ok)("%s", async (_label, o) => {
      const { validateRecord } = await recordsApi();
      expect(validateRecord(variant(o))).toEqual([]);
    });
  });

  describe("rejected", () => {
    const bad: Array<[string, string, Parameters<typeof variant>[0]]> = [
      ["S1 keyword without its word: MUST claimed, quote has no MUST", "spec.quote", { quote: "should", level: "MUST", level_source: "keyword", profile: "core" }],
      ["S1 keyword without its word: SHOULD claimed, quote has MUST only", "spec.quote", { quote: "must", level: "SHOULD", level_source: "keyword", profile: "optional" }],
      ["S1 keyword without its word: MAY claimed, quote has SHOULD only", "spec.quote", { quote: "should", level: "MAY", level_source: "keyword", profile: "optional" }],
      ["S1 keyword without its word: MUST claimed from a quote with no keyword", "spec.quote", { quote: "no_keyword", level: "MUST", level_source: "keyword", profile: "core" }],
      ["S1 keyword with level NONE", "spec.level", { quote: "no_keyword", level: "NONE", level_source: "keyword", profile: "mesh" }],
      ["S1 required-field without a Required cell: Optional row", "spec.quote", { quote: "optional_row", level: "MUST", level_source: "required-field", profile: "core" }],
      ["S1 required-field without a Required cell: Required only in prose", "spec.quote", { quote: "prose_required", level: "MUST", level_source: "required-field", profile: "core" }],
      ["S1 required-field scored below MUST", "spec.level", { quote: "required_rows", level: "SHOULD", level_source: "required-field", profile: "optional" }],
      ["S1 endpoint-purpose scored below MUST", "spec.level", { quote: "no_keyword", level: "SHOULD", level_source: "endpoint-purpose", profile: "optional" }],
      ["S1 level_source none claiming MUST", "spec.level", { quote: "no_keyword", level: "MUST", level_source: "none", profile: "core" }],
      ["S1 core record below MUST", "spec.level", { quote: "should", level: "SHOULD", level_source: "keyword", profile: "core" }],
      ["S1 optional record at MUST", "spec.level", { quote: "must", level: "MUST", level_source: "keyword", profile: "optional" }],
    ];
    it.each(bad)("%s (names %s)", async (_label, field, o) => {
      const { validateRecord } = await recordsApi();
      const errors = validateRecord(variant(o));
      expect(errors.length).toBeGreaterThan(0);
      expect(names(errors, field), JSON.stringify(errors)).toBe(true);
    });

    it.each(["core", "optional", "resilience", "security"])(
      "S1 NONE scored outside mesh: level NONE, profile %s, status active is rejected",
      async (profile) => {
        const { validateRecord } = await recordsApi();
        const r = variant({ quote: "no_keyword", level: "NONE", level_source: "none", profile, status: "active" });
        expect(validateRecord(r).length).toBeGreaterThan(0);
      },
    );
  });

  it("endpoint-purpose is used only by verify.accepts-valid and settle.settles-valid (user ruling 12)", () => {
    const users = CASES.filter((c) => c.rec.spec.level_source === "endpoint-purpose").map((c) => c.rec.id);
    expect(users.sort()).toEqual(["settle.settles-valid", "verify.accepts-valid"]);
  });
});

describe("security_rule (SPEC 1.7)", () => {
  const valid = Array.from({ length: 8 }, (_, i) => `SR${i + 1}`);
  it.each(valid)("accepts %s", async (sr) => {
    const { validateRecord } = await recordsApi();
    expect(validateRecord(variant({ extra: { security_rule: sr } }))).toEqual([]);
  });

  const invalid: unknown[] = ["SR0", "SR9", "SR10", "sr1", "SR01", "SR1 ", " SR1", "SR", "", "SR-1", 1, ["SR1"], ["SR1", "SR2"], null];
  it.each(invalid)("S1 security_rule outside SR1..SR8 (or more than one): rejects %j and names the field", async (sr) => {
    const { validateRecord } = await recordsApi();
    const errors = validateRecord(variant({ extra: { security_rule: sr } }));
    expect(names(errors, "security_rule"), JSON.stringify(errors)).toBe(true);
  });
});

describe("quote and hash in the 29 records (SPEC 1.5), read from the data", () => {
  it(`there are ${EXPECTED_RECORDS} record files, each named <id>.yaml, ids unique`, () => {
    expect(CASE_FILES).toHaveLength(EXPECTED_RECORDS);
    for (const c of CASES) expect(c.file).toBe(`${String(c.rec.id)}.yaml`);
    expect(new Set(CASES.map((c) => c.rec.id)).size).toBe(EXPECTED_RECORDS);
  });

  it.each(CASES.map((c) => [c.file, c] as const))("%s: quote_sha256 = sha256(parsed quote) and the quote is a verbatim substring of its snapshot", (_f, c) => {
    const q = c.rec.spec.quote;
    expect(typeof q).toBe("string");
    expect(c.rec.spec.quote_sha256).toBe(sha256(q as string));
    const snap = readFileSync(join(ROOT, String(c.rec.spec.snapshot)), "utf8");
    expect(snap.includes("\r"), "snapshot must use LF line breaks").toBe(false);
    expect(snap.includes(q as string)).toBe(true);
    if (String(c.rec.spec.snapshot).startsWith(SNAPSHOT_DIR)) expect(c.rec.spec.commit).toBe(X402_PIN);
  });
});

describe("loader: unscored records (SPEC 1.8)", () => {
  const rq = (): Rec => variant({ id: "fixture.required-rows", quote: "required_rows", level: "MUST", level_source: "required-field", profile: "core" });
  const hashVariants: Array<[string, (q: string) => string]> = [
    ["trailing LF added before hashing", (q) => sha256(`${q}\n`)],
    ["CRLF line breaks", (q) => sha256(q.replace(/\n/g, "\r\n"))],
    ["UTF-16LE bytes instead of UTF-8", (q) => sha256(q, "utf16le")],
    ["one hex digit changed", (q) => {
      const h = sha256(q);
      return (h[0] === "0" ? "1" : "0") + h.slice(1);
    }],
    ["upper-case hex", (q) => sha256(q).toUpperCase()],
  ];
  it.each(hashVariants)("S1 quote_sha256 not by the byte rule (%s): unscored", async (_label, hash) => {
    const { loadRecords } = await recordsApi();
    const r = rq();
    r.spec.quote_sha256 = hash(r.spec.quote as string);
    const loaded = loadRecords(caseDir({ [fileOf(r)]: r }), { root: ROOT });
    expect(loaded.records).toEqual([]);
    expect(loaded.unscored.map((u) => u.file)).toEqual([fileOf(r)]);
  });

  it("positive control: the multi-line required-field record loads scored", async () => {
    const { loadRecords } = await recordsApi();
    const r = rq();
    const loaded = loadRecords(caseDir({ [fileOf(r)]: r }), { root: ROOT });
    expect(loaded.unscored).toEqual([]);
    expect(loaded.records.map((x) => x.id)).toEqual([r.id]);
  });

  it("S1 quote not verbatim (backticks stripped, hash recomputed to match): unscored", async () => {
    const { loadRecords } = await recordsApi();
    const r = base();
    r.spec.quote = (r.spec.quote as string).replace(/`/g, "");
    r.spec.quote_sha256 = sha256(r.spec.quote as string);
    const loaded = loadRecords(caseDir({ [fileOf(r)]: r }), { root: ROOT });
    expect(loaded.records).toEqual([]);
    expect(loaded.unscored).toHaveLength(1);
  });

  it("S1 quote checked against the wrong snapshot (exists, but does not hold it): unscored", async () => {
    const { loadRecords } = await recordsApi();
    const r = base();
    r.spec.snapshot = quote("should").snapshot; // x402-specification-v2.md does not hold the base quote
    expect(readFileSync(join(ROOT, String(r.spec.snapshot)), "utf8")).not.toContain(r.spec.quote as string);
    const loaded = loadRecords(caseDir({ [fileOf(r)]: r }), { root: ROOT });
    expect(loaded.records).toEqual([]);
    expect(loaded.unscored).toHaveLength(1);
  });

  it("S1 snapshot file missing: unscored", async () => {
    const { loadRecords } = await recordsApi();
    const r = base();
    r.spec.snapshot = `${SNAPSHOT_DIR}no-such-file.md`;
    const loaded = loadRecords(caseDir({ [fileOf(r)]: r }), { root: ROOT });
    expect(loaded.records).toEqual([]);
    expect(loaded.unscored).toHaveLength(1);
  });

  it("S1 file name differs from id: unscored", async () => {
    const { loadRecords } = await recordsApi();
    const r = base();
    const loaded = loadRecords(caseDir({ "fixture.other-name.yaml": r }), { root: ROOT });
    expect(loaded.records).toEqual([]);
    expect(loaded.unscored.map((u) => u.file)).toEqual(["fixture.other-name.yaml"]);
  });

  it("S1 two records share an id: both unscored", async () => {
    const { loadRecords } = await recordsApi();
    const r = base();
    const loaded = loadRecords(caseDir({ [fileOf(r)]: r, "fixture.copy.yaml": base() }), { root: ROOT });
    expect(loaded.records).toEqual([]);
    expect(loaded.unscored.map((u) => u.file).sort()).toEqual([fileOf(r), "fixture.copy.yaml"].sort());
  });

  it("S1 depends_on names no record: unscored, and the error names the missing id", async () => {
    const { loadRecords } = await recordsApi();
    const a = base();
    const b = variant({ id: "fixture.dependant", extra: { depends_on: ["fixture.no-such-case"] } });
    const loaded = loadRecords(caseDir({ [fileOf(a)]: a, [fileOf(b)]: b }), { root: ROOT });
    expect(loaded.records.map((x) => x.id)).toEqual([a.id]);
    expect(loaded.unscored.map((u) => u.file)).toEqual([fileOf(b)]);
    expect(loaded.unscored[0]!.errors.join("\n")).toContain("fixture.no-such-case");
  });

  it("positive control: depends_on naming an existing record loads both scored", async () => {
    const { loadRecords } = await recordsApi();
    const a = base();
    const b = variant({ id: "fixture.dependant", extra: { depends_on: [a.id] } });
    const loaded = loadRecords(caseDir({ [fileOf(a)]: a, [fileOf(b)]: b }), { root: ROOT });
    expect(loaded.unscored).toEqual([]);
    expect(loaded.records.map((x) => x.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("S1 tentative record: valid against the schema, still unscored", async () => {
    const { validateRecord, loadRecords } = await recordsApi();
    const r = variant({ status: "tentative" });
    expect(validateRecord(r)).toEqual([]);
    const loaded = loadRecords(caseDir({ [fileOf(r)]: r }), { root: ROOT });
    expect(loaded.records).toEqual([]);
    expect(loaded.unscored.map((u) => u.file)).toEqual([fileOf(r)]);
  });

  it("S1 YAML syntax error: unscored, the loader does not throw, other records still load", async () => {
    const { loadRecords } = await recordsApi();
    const r = base();
    const loaded = loadRecords(caseDir({ [fileOf(r)]: r, "fixture.broken.yaml": "id: [unclosed\n  title: : :\n" }), { root: ROOT });
    expect(loaded.records.map((x) => x.id)).toEqual([r.id]);
    expect(loaded.unscored.map((u) => u.file)).toEqual(["fixture.broken.yaml"]);
    expect(loaded.unscored[0]!.errors.length).toBeGreaterThan(0);
  });
});

describe("the 29 records load and match the CLI list (SPEC 1.4)", () => {
  it(`loadRecords(cases) gives ${EXPECTED_RECORDS} scored records, none unscored, schema.json not read as a record`, async () => {
    const { loadRecords } = await recordsApi();
    const loaded = loadRecords(CASES_DIR, { root: ROOT });
    expect(loaded.unscored).toEqual([]);
    expect(loaded.records.map((r) => r.id).sort()).toEqual(CASES.map((c) => String(c.rec.id)).sort());
  });

  it("`pnpm conformance --list --profile mesh` prints exactly the record ids", async () => {
    const ids = await cliList("mesh");
    expect(ids).toHaveLength(EXPECTED_RECORDS);
    expect([...ids].sort()).toEqual(CASES.map((c) => String(c.rec.id)).sort());
  });

  it("`pnpm conformance --list --profile x402` prints exactly the ids of records whose profile is not mesh", async () => {
    const ids = await cliList("x402");
    expect([...ids].sort()).toEqual(CASES.filter((c) => c.rec.profile !== "mesh").map((c) => String(c.rec.id)).sort());
  });
});

describe("an unscored record never yields PASS or FAIL (SPEC 1.8)", () => {
  function mixedDir(): { dir: string; scored: string; meshScored: string; unscored: string[]; deprecated: string } {
    const ok = base();
    const mesh = variant({ id: "fixture.mesh-case", quote: "no_keyword", level: "NONE", level_source: "none", profile: "mesh" });
    const missingTitle = withoutField(variant({ id: "fixture.no-title" }), "title");
    const tentative = variant({ id: "fixture.tentative", status: "tentative" });
    const badHash = variant({ id: "fixture.bad-hash" });
    badHash.spec.quote_sha256 = sha256(`${String(badHash.spec.quote)}\n`);
    const deprecated = variant({ id: "fixture.deprecated", status: "deprecated", extra: { history: { added_in: "1.0.0", changed_in: [], deprecated_in: "1.1.0" } } });
    const dir = caseDir({
      [fileOf(ok)]: ok,
      [fileOf(mesh)]: mesh,
      [fileOf(missingTitle)]: missingTitle,
      [fileOf(tentative)]: tentative,
      [fileOf(badHash)]: badHash,
      [fileOf(deprecated)]: deprecated,
    });
    return {
      dir,
      scored: String(ok.id),
      meshScored: String(mesh.id),
      unscored: [String(missingTitle.id), String(tentative.id), String(badHash.id)],
      deprecated: String(deprecated.id),
    };
  }

  it("S1 unscored scored anyway: the plan runs only valid active records and reports each unscored record as a non-verdict row with its reason", async () => {
    // Changed 2026-12-07 with the user's approval (CONTRACT "Locked-test changes"): SPEC 1.8 now takes report rows from
    // the coded cases and lists an unscored record only in reports whose selection includes its profile. So the
    // fixture is the real records (coded ids) with some broken, plus one uncoded x402 and one uncoded mesh record.
    const { loadRecords } = await recordsApi();
    const { planCases } = await planApi();
    const dependedOn = new Set(CASES.flatMap((c) => (c.rec.depends_on as string[] | undefined) ?? []));
    const x402Ids = CASES.filter((c) => c.rec.profile !== "mesh").map((c) => String(c.rec.id)).sort();
    const meshIds = CASES.filter((c) => c.rec.profile === "mesh").map((c) => String(c.rec.id)).sort();
    const [noTitle, tentative, badHash, deprecated] = x402Ids.filter((id) => !dependedOn.has(id)) as [string, string, string, string];
    const meshTentative = meshIds.find((id) => !dependedOn.has(id))!;
    const files: Record<string, Rec> = Object.fromEntries(CASES.map((c) => [c.file, structuredClone(c.rec)]));
    const rec = (id: string): Rec => files[`${id}.yaml`]!;
    withoutField(rec(noTitle), "title");
    rec(tentative).status = "tentative";
    rec(badHash).spec.quote_sha256 = sha256(`${String(rec(badHash).spec.quote)}\n`);
    Object.assign(rec(deprecated), { status: "deprecated", history: { added_in: "1.0.0", changed_in: [], deprecated_in: "1.1.0" } });
    rec(meshTentative).status = "tentative";
    const uncodedX402 = base();
    const meshSpec = CASES.find((c) => c.rec.profile === "mesh")!.rec.spec;
    const uncodedMesh = variant({ id: "fixture.mesh-case", profile: "mesh", extra: { spec: { ...meshSpec, level: "NONE", level_source: "none" } } });
    files[fileOf(uncodedX402)] = uncodedX402;
    files[fileOf(uncodedMesh)] = uncodedMesh;
    const loaded = loadRecords(caseDir(files), { root: ROOT });

    const brokenX402 = [noTitle, tentative, badHash, deprecated];
    const expectations: Array<["x402" | "mesh", string[], string[], string[]]> = [
      // profile, run, unscored rows, never in this report
      ["mesh", [...x402Ids, ...meshIds].filter((id) => ![...brokenX402, meshTentative].includes(id)), [...brokenX402, meshTentative, String(uncodedX402.id), String(uncodedMesh.id)], []],
      ["x402", x402Ids.filter((id) => !brokenX402.includes(id)), [...brokenX402, String(uncodedX402.id)], [meshTentative, String(uncodedMesh.id)]],
    ];
    for (const [profile, run, unscored, absent] of expectations) {
      const plan = planCases(profile, loaded);
      expect(plan.run.map((r) => r.id).sort(), `${profile}: run`).toEqual([...run].sort());
      expect(plan.unscored.map((r) => r.id).sort(), `${profile}: unscored rows`).toEqual([...unscored].sort());
      for (const row of plan.unscored) {
        expect(["pass", "fail", "warn", "PASS", "FAIL", "WARN"]).not.toContain(row.status);
        expect(row.status).toBe("skip");
        expect(row.detail ?? "").toMatch(/^unscored: \S/);
      }
      const all = [...plan.run.map((r) => r.id), ...plan.unscored.map((r) => r.id)];
      for (const id of absent) expect(all, `${profile}: an unscored ${id} of another profile adds no row`).not.toContain(id);
      expect(plan.run.map((r) => r.id), `${profile}: a deprecated record is never run`).not.toContain(deprecated);
    }
  });

  it("the x402 runner profile leaves out mesh-profile records", async () => {
    // Changed 2026-12-07 with the user's approval: SPEC 1.8 unscores uncoded records, so the fixture is the real
    // (coded) records, all valid: the x402 plan runs every x402-coded case and no mesh record is run or listed.
    const { loadRecords } = await recordsApi();
    const { planCases } = await planApi();
    const meshIds = CASES.filter((c) => c.rec.profile === "mesh").map((c) => String(c.rec.id));
    expect(meshIds.length).toBeGreaterThan(0);
    const loaded = loadRecords(CASES_DIR, { root: ROOT });
    expect(loaded.records.map((r) => r.id)).toEqual(expect.arrayContaining(meshIds)); // the mesh records are valid
    const plan = planCases("x402", loaded);
    expect(plan.run.map((r) => r.id).sort()).toEqual(CASES.filter((c) => c.rec.profile !== "mesh").map((c) => String(c.rec.id)).sort());
    const rows = [...plan.run.map((r) => r.id), ...plan.unscored.map((r) => r.id)];
    for (const id of meshIds) expect(rows, `${id} (mesh) must not be in an x402 report`).not.toContain(id);
  });

  it(`the real records: mesh plan runs all ${EXPECTED_RECORDS}, x402 plan runs the non-mesh ones, nothing unscored`, async () => {
    const { loadRecords } = await recordsApi();
    const { planCases } = await planApi();
    const loaded = loadRecords(CASES_DIR, { root: ROOT });
    const mesh = planCases("mesh", loaded);
    expect(mesh.unscored).toEqual([]);
    expect(mesh.run).toHaveLength(EXPECTED_RECORDS);
    expect(planCases("x402", loaded).run.map((r) => r.id).sort()).toEqual(
      CASES.filter((c) => c.rec.profile !== "mesh").map((c) => String(c.rec.id)).sort(),
    );
  });
});

// SPDX-License-Identifier: Apache-2.0
/**
 * XST-007a review fixes (REVIEW-spec F1, F2, F5; REVIEW-sec F1, F3, F7), rule S1. Source of truth:
 * docs/scoreboard/SPEC.md 1.5 (allowed snapshots, symlinks, quote minimum), 1.8 (report rows from the coded
 * cases) and 1.9 (suite version). No network. Symlinks are made only in temp dirs, never in the repository.
 *
 * API used (same as records.test.ts, which documents it), plus the rows rule of SPEC 1.8:
 *   loadRecords(dir, { root })  -> { records, unscored }   `root` is what `spec.snapshot` is relative to.
 *   validateRecord(value)       -> string[]                 schema errors naming the field by dotted path.
 *   planCases(profile, loaded)  -> { run, unscored }        rows of a report = run ∪ unscored. Every case coded
 *     in suite.ts that the selection includes (x402: x402-coded; mesh: all) has exactly one row, whatever its
 *     record's state; it is in `run` only with a valid, active record whose profile agrees with the code. A
 *     record with no coded case is an unscored row ("no code for this record") only in reports whose selection
 *     includes its profile, or in every report when its profile cannot be read.
 *   SPEC_VERSION (exported from src/index.ts): the suite version string.
 *
 * The coded cases are the 29 cases of the contract baseline (22 x402, 7 mesh), whose ids equal the record ids
 * (records.test.ts checks this against `pnpm conformance --list`), so they are read here from the records.
 */
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";

// ---------- paths, fixtures, API ----------

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CASES_DIR = join(ROOT, "packages/conformance/cases");
const FIXTURES = join(ROOT, "packages/conformance/test/fixtures/records");
const SPEC_MD = join(ROOT, "docs/scoreboard/SPEC.md");
/** SPEC 1.5 "Allowed snapshots". */
const X402_SNAPSHOTS = ["docs/scoreboard/spec-snapshot/x402-specification-v2.md", "docs/scoreboard/spec-snapshot/scheme_exact_stellar.md"];
const MESH_SNAPSHOT = "docs/relay-mesh/conformance.md";
const SCHEME = X402_SNAPSHOTS[1]!;
/** x402 pin, SPEC 1.2 and 1.5. */
const X402_PIN = "90e3913076b8c5a4681ca80f3658ea0c13af1bee";
/** CONTRACT baseline: 29 cases, 22 x402 and 7 mesh. */
const BASELINE = { all: 29, x402: 22, mesh: 7 };

type Rec = Record<string, unknown> & { id?: unknown; spec: Record<string, unknown> };
interface LoadedRecords {
  records: Array<Record<string, unknown> & { id: string; status: string; profile: string }>;
  unscored: Array<{ file: string; id?: string; errors: string[] }>;
}
interface PlanRow {
  id: string;
  status: string;
  detail?: string;
}
interface Api {
  validateRecord(value: unknown): string[];
  loadRecords(dir: string, opts?: { root?: string }): LoadedRecords;
  planCases(profile: "x402" | "mesh", loaded: LoadedRecords): { run: Array<{ id: string }>; unscored: PlanRow[] };
  SPEC_VERSION?: unknown;
}
async function api(): Promise<Api> {
  const mod = (await import("../src/index.ts")) as unknown as Partial<Api>;
  expect(typeof mod.loadRecords, "index.ts must export loadRecords").toBe("function");
  expect(typeof mod.planCases, "index.ts must export planCases (SPEC 1.8)").toBe("function");
  return mod as Api;
}

function sha256(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}
const BASE_TEXT = readFileSync(join(FIXTURES, "base.yaml"), "utf8");
function base(): Rec {
  return parse(BASE_TEXT) as Rec;
}
function withId(r: Rec, id: string): Rec {
  r.id = id;
  r.sabotage_mock = `packages/conformance/test/mocks/sabotage/${id}.ts`;
  return r;
}
function fileOf(r: Rec): string {
  return `${String(r.id)}.yaml`;
}
function setQuote(r: Rec, quote: string, snapshot: string): Rec {
  r.spec.quote = quote;
  r.spec.quote_sha256 = sha256(quote);
  r.spec.snapshot = snapshot;
  return r;
}

/** The real records, parsed directly (independent of the loader under test). */
const CASE_FILES = readdirSync(CASES_DIR).filter((f) => f.endsWith(".yaml")).sort();
const CASES = CASE_FILES.map((file) => ({ file, text: readFileSync(join(CASES_DIR, file), "utf8"), rec: parse(readFileSync(join(CASES_DIR, file), "utf8")) as Rec }));
const X402_CODED = CASES.filter((c) => c.rec.profile !== "mesh").map((c) => String(c.rec.id)).sort();
const MESH_CODED = CASES.filter((c) => c.rec.profile === "mesh").map((c) => String(c.rec.id)).sort();
const ALL_CODED = [...X402_CODED, ...MESH_CODED].sort();
const MESH_SPEC = CASES.find((c) => c.rec.profile === "mesh")!.rec.spec;

/** A valid mesh record: base with the spec block of a real mesh record (quotes docs/relay-mesh/conformance.md). */
function meshRecord(id: string): Rec {
  const r = withId(base(), id);
  r.profile = "mesh";
  r.spec = structuredClone(MESH_SPEC);
  return r;
}

interface ReviewQuote {
  kind: "x402" | "mesh";
  snapshot: string;
  section: string;
  breaks: number[];
  quote: string;
}
const RQ = parse(readFileSync(join(FIXTURES, "review-quotes.yaml"), "utf8")) as Record<string, ReviewQuote>;
function reviewRecord(name: string): Rec {
  const q = RQ[name];
  if (!q) throw new Error(`fixture ${name} missing from review-quotes.yaml`);
  const id = `fixture.${name.replace(/_/g, "-")}`;
  const r = q.kind === "mesh" ? meshRecord(id) : withId(base(), id);
  setQuote(r, q.quote, q.snapshot);
  r.spec.section = q.section;
  return r;
}

/**
 * Independent reading of the SPEC 1.5 quote minimum: returns the rule numbers the quote breaks in `snap`
 * (1 start boundary, 2 end boundary: checked per occurrence, at least one occurrence must pass both;
 * 3 at least five whitespace-separated words; 4 no line starting with `#` after its indentation).
 */
function quoteMinimumBreaks(snap: string, quote: string): number[] {
  const startOk = (i: number): boolean => {
    if (i === 0 || snap[i - 1] === "\n") return true;
    const lineStart = snap.lastIndexOf("\n", i - 1) + 1;
    if (/^[ \t]*(?:[-*+] |\d+\. )?$/.test(snap.slice(lineStart, i))) return true;
    return i >= 2 && /[.!?]/.test(snap[i - 2]!) && snap[i - 1] === " ";
  };
  const endOk = (j: number): boolean => j === snap.length || snap[j] === "\n" || (/[.!?]$/.test(quote) && snap[j] === " ");
  const out: number[] = [];
  const occ: number[] = [];
  for (let i = snap.indexOf(quote); i >= 0; i = snap.indexOf(quote, i + 1)) occ.push(i);
  if (occ.length === 0) throw new Error(`quote not in snapshot: ${quote}`);
  if (!occ.some((i) => startOk(i) && endOk(i + quote.length))) {
    if (!occ.some((i) => startOk(i))) out.push(1);
    if (!occ.some((i) => endOk(i + quote.length))) out.push(2);
    if (out.length === 0) out.push(1, 2); // no single occurrence passes both
  }
  if (quote.split(/\s+/).filter(Boolean).length < 5) out.push(3);
  if (quote.split("\n").some((l) => /^[ \t]*#/.test(l))) out.push(4);
  return out;
}

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tempDir(prefix = "xst007a-review-"): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
}
/** Writes records into a fresh temp dir. A string value is written as-is (raw YAML text). */
function caseDir(files: Record<string, Rec | string>, dir = tempDir()): string {
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), typeof content === "string" ? content : stringify(content), "utf8");
  }
  return dir;
}
/** Copies a repository file to the same relative path under `root`. */
function copyInto(root: string, rel: string, to = rel): void {
  mkdirSync(dirname(join(root, to)), { recursive: true });
  copyFileSync(join(ROOT, rel), join(root, to));
}
/** A record dir holding the real records unchanged, except `replace` (null deletes the file). */
function realCasesWith(replace: Record<string, Rec | string | null> = {}): string {
  const files: Record<string, Rec | string> = {};
  for (const c of CASES) files[c.file] = c.text;
  for (const [file, content] of Object.entries(replace)) {
    if (content === null) delete files[file];
    else files[file] = content;
  }
  return caseDir(files);
}
function realRec(id: string): Rec {
  const c = CASES.find((x) => x.rec.id === id);
  if (!c) throw new Error(`no record ${id}`);
  return structuredClone(c.rec);
}
function rowIds(plan: { run: Array<{ id: string }>; unscored: PlanRow[] }): string[] {
  return [...plan.run.map((r) => r.id), ...plan.unscored.map((r) => r.id)];
}
function unscoredRow(plan: { unscored: PlanRow[] }, id: string): PlanRow | undefined {
  return plan.unscored.find((r) => r.id === id);
}
/** An unscored row: never a verdict (legacy `skip` until XST-007b), detail "unscored: <reason>". */
function expectUnscoredRow(row: PlanRow | undefined, id: string, reason?: RegExp): void {
  expect(row, `${id} must have an unscored row`).toBeDefined();
  expect(["pass", "fail", "warn", "PASS", "FAIL", "WARN"]).not.toContain(row!.status);
  expect(row!.status).toBe("skip");
  expect(row!.detail ?? "").toMatch(/^unscored: \S/);
  if (reason) expect(row!.detail ?? "").toMatch(reason);
}

async function expectUnscored(dir: string, root: string, file: string): Promise<void> {
  const { loadRecords } = await api();
  const loaded = loadRecords(dir, { root });
  expect(loaded.records.map((r) => r.id), `${file} must not load as scored`).toEqual([]);
  expect(loaded.unscored.map((u) => u.file)).toEqual([file]);
}
async function expectScored(dir: string, root: string, id: unknown): Promise<void> {
  const { loadRecords } = await api();
  const loaded = loadRecords(dir, { root });
  expect(loaded.unscored, JSON.stringify(loaded.unscored)).toEqual([]);
  expect(loaded.records.map((r) => r.id)).toEqual([id]);
}

// ---------- fixture integrity (no code under test) ----------

describe("fixtures and data hold what the tests rely on", () => {
  it(`baseline: ${BASELINE.all} records, ${BASELINE.x402} x402 and ${BASELINE.mesh} mesh`, () => {
    expect([CASES.length, X402_CODED.length, MESH_CODED.length]).toEqual([BASELINE.all, BASELINE.x402, BASELINE.mesh]);
  });

  it.each(Object.keys(RQ))("review-quotes.yaml %s: verbatim in its snapshot and breaks exactly the rules it declares", (name) => {
    const q = RQ[name]!;
    const snap = readFileSync(join(ROOT, q.snapshot), "utf8");
    expect(snap).toContain(q.quote);
    expect(quoteMinimumBreaks(snap, q.quote)).toEqual([...q.breaks].sort());
    if (q.kind === "x402") expect(q.quote).toMatch(/\bMUST\b/);
    else expect(q.quote).not.toMatch(/\b(MUST|SHOULD|MAY)\b/);
  });

  it.each(CASES.map((c) => [c.file, c] as const))("real record %s: its quote meets the SPEC 1.5 quote minimum", (_f, c) => {
    const snap = readFileSync(join(ROOT, String(c.rec.spec.snapshot)), "utf8");
    expect(quoteMinimumBreaks(snap, String(c.rec.spec.quote))).toEqual([]);
  });

  it.each(CASES.map((c) => [c.file, c] as const))("real record %s: its snapshot is an allowed file for its profile (SPEC 1.5)", (_f, c) => {
    if (c.rec.profile === "mesh") expect(c.rec.spec.snapshot).toBe(MESH_SNAPSHOT);
    else {
      expect(X402_SNAPSHOTS).toContain(c.rec.spec.snapshot);
      expect(c.rec.spec.commit).toBe(X402_PIN);
    }
  });
});

// ---------- SPEC 1.5: allowed snapshots ----------

describe("allowed snapshots (SPEC 1.5)", () => {
  it("positive control: an x402 record on each allowed x402 snapshot loads scored", async () => {
    await expectScored(caseDir({ [fileOf(base())]: base() }), ROOT, base().id);
    const rq = parse(readFileSync(join(FIXTURES, "quotes.yaml"), "utf8")).required_rows as { snapshot: string; quote: string };
    expect(rq.snapshot).toBe(X402_SNAPSHOTS[0]);
    const r = setQuote(withId(base(), "fixture.required-rows"), rq.quote, rq.snapshot);
    r.spec.level_source = "required-field";
    await expectScored(caseDir({ [fileOf(r)]: r }), ROOT, r.id);
  });

  it("positive control: a mesh record on docs/relay-mesh/conformance.md loads scored", async () => {
    const r = meshRecord("fixture.mesh-case");
    await expectScored(caseDir({ [fileOf(r)]: r }), ROOT, r.id);
  });

  it("S1 snapshot outside the allowed set: an x402 record quoting another repository document (SPEC.md, a MUST line) is unscored", async () => {
    const line = readFileSync(SPEC_MD, "utf8").split("\n").find((l) => /\bMUST\b/.test(l) && !/^\s*#/.test(l) && l.split(/\s+/).filter(Boolean).length >= 5);
    expect(line, "SPEC.md holds a usable MUST line").toBeDefined();
    const r = setQuote(base(), line!, "docs/scoreboard/SPEC.md");
    await expectUnscored(caseDir({ [fileOf(r)]: r }), ROOT, fileOf(r));
  });

  it("S1 snapshot outside the allowed set: an x402 record quoting the mesh doc is unscored", async () => {
    const r = setQuote(base(), RQ.mesh_sentence!.quote, MESH_SNAPSHOT);
    r.spec.level_source = "endpoint-purpose"; // the only x402 source the schema lets carry a keyword-free quote
    await expectUnscored(caseDir({ [fileOf(r)]: r }), ROOT, fileOf(r));
  });

  it("S1 snapshot outside the allowed set: an x402 record quoting spec-snapshot/README.md (same folder, not an allowed file) is unscored", async () => {
    const readme = "docs/scoreboard/spec-snapshot/README.md";
    const line = readFileSync(join(ROOT, readme), "utf8").split("\n").find((l) => /^Verbatim copies/.test(l));
    expect(line).toBeDefined();
    const r = setQuote(base(), line!, readme);
    r.spec.level_source = "endpoint-purpose";
    await expectUnscored(caseDir({ [fileOf(r)]: r }), ROOT, fileOf(r));
  });

  it("S1 snapshot outside the allowed set: a mesh record quoting an x402 snapshot is unscored", async () => {
    const q = parse(readFileSync(join(FIXTURES, "quotes.yaml"), "utf8")).no_keyword as { snapshot: string; quote: string };
    const r = setQuote(meshRecord("fixture.mesh-case"), q.quote, q.snapshot);
    await expectUnscored(caseDir({ [fileOf(r)]: r }), ROOT, fileOf(r));
  });

  it("S1 snapshot outside the allowed set: an x402 record with the right file but another commit is unscored and the error names spec.commit", async () => {
    const { validateRecord } = await api();
    const r = base();
    r.spec.commit = (X402_PIN[0] === "0" ? "1" : "0") + X402_PIN.slice(1);
    expect(validateRecord(r).join("\n")).toContain("spec.commit");
    await expectUnscored(caseDir({ [fileOf(r)]: r }), ROOT, fileOf(r));
  });

  const pathForms: Array<[string, string]> = [
    ["leading ./", `./${SCHEME}`],
    ["double slash", SCHEME.replace("spec-snapshot/", "spec-snapshot//")],
    ["dot-dot detour", SCHEME.replace("scoreboard/", "scoreboard/../scoreboard/")],
    ["absolute path", join(ROOT, SCHEME)],
  ];
  it.each(pathForms)("S1 snapshot outside the allowed set: the allowed file named another way (%s) is unscored", async (_label, path) => {
    const r = base();
    r.spec.snapshot = path;
    await expectUnscored(caseDir({ [fileOf(r)]: r }), ROOT, fileOf(r));
  });

  it("S1 snapshot outside the allowed set: another file in spec-snapshot/ with identical content is unscored (temp root)", async () => {
    const root = tempDir();
    copyInto(root, SCHEME);
    copyInto(root, SCHEME, "docs/scoreboard/spec-snapshot/notes.md");
    const r = base();
    await expectScored(caseDir({ [fileOf(r)]: r }), root, r.id); // same root, allowed path: scored
    r.spec.snapshot = "docs/scoreboard/spec-snapshot/notes.md";
    await expectUnscored(caseDir({ [fileOf(r)]: r }), root, fileOf(r));
  });

  it("S1 snapshot outside the allowed set: a record quoting its own YAML (reviewers' reproducer) is unscored", async () => {
    // The raw base.yaml text holds its quote in a `|-` block, i.e. at a line start after indentation.
    const root = tempDir();
    const file = fileOf(base());
    const text = BASE_TEXT.replace(/^  snapshot: .*$/m, `  snapshot: cases/${file}`);
    expect(text).not.toBe(BASE_TEXT);
    const dir = caseDir({ [file]: text }, join(root, "cases"));
    expect(quoteMinimumBreaks(text, String(base().spec.quote)), "the quote is found in its own file at valid boundaries").toEqual([]);
    await expectUnscored(dir, root, file);
  });
});

// ---------- SPEC 1.5: symlinks ----------

describe("snapshot symlinks are resolved (SPEC 1.5)", () => {
  /** A temp root with regular-file copies of the allowed snapshots. */
  function root(): string {
    const t = tempDir("xst007a-root-");
    for (const p of [...X402_SNAPSHOTS, MESH_SNAPSHOT]) copyInto(t, p);
    return t;
  }

  it("positive control: regular-file copies at the allowed paths of a temp root load scored (x402 and mesh)", async () => {
    const t = root();
    await expectScored(caseDir({ [fileOf(base())]: base() }), t, base().id);
    const m = meshRecord("fixture.mesh-case");
    await expectScored(caseDir({ [fileOf(m)]: m }), t, m.id);
  });

  it("positive control: a root reached through a symlink, with regular files under it, loads scored", async () => {
    const t = root();
    const link = join(tempDir(), "root-link");
    symlinkSync(t, link, "dir");
    await expectScored(caseDir({ [fileOf(base())]: base() }), link, base().id);
  });

  it("S1 snapshot symlink escape: the allowed x402 path is a symlink to an identical file elsewhere in the root: unscored", async () => {
    const t = root();
    copyInto(t, SCHEME, "elsewhere/scheme_exact_stellar.md");
    rmSync(join(t, SCHEME));
    symlinkSync(relative(dirname(join(t, SCHEME)), join(t, "elsewhere/scheme_exact_stellar.md")), join(t, SCHEME));
    expect(readFileSync(join(t, SCHEME), "utf8")).toContain(String(base().spec.quote));
    await expectUnscored(caseDir({ [fileOf(base())]: base() }), t, fileOf(base()));
  });

  it("S1 snapshot symlink escape: the allowed x402 path is a symlink to a file outside the root: unscored", async () => {
    const t = root();
    const outside = join(tempDir(), "scheme_exact_stellar.md");
    copyFileSync(join(ROOT, SCHEME), outside);
    rmSync(join(t, SCHEME));
    symlinkSync(outside, join(t, SCHEME));
    await expectUnscored(caseDir({ [fileOf(base())]: base() }), t, fileOf(base()));
  });

  it("S1 snapshot symlink escape: the spec-snapshot folder is a symlink to another folder holding a copy: unscored", async () => {
    const t = root();
    copyInto(t, SCHEME, "other/scheme_exact_stellar.md");
    rmSync(join(t, "docs/scoreboard/spec-snapshot"), { recursive: true });
    symlinkSync(join(t, "other"), join(t, "docs/scoreboard/spec-snapshot"), "dir");
    await expectUnscored(caseDir({ [fileOf(base())]: base() }), t, fileOf(base()));
  });

  it("S1 snapshot symlink escape: the allowed x402 path is a symlink to the record's own YAML: unscored", async () => {
    const t = root();
    const r = base();
    const dir = caseDir({ [fileOf(r)]: BASE_TEXT }, join(t, "cases"));
    await expectScored(dir, t, r.id); // before the swap: a regular file, scored
    rmSync(join(t, SCHEME));
    symlinkSync(join(dir, fileOf(r)), join(t, SCHEME));
    expect(quoteMinimumBreaks(readFileSync(join(t, SCHEME), "utf8"), String(r.spec.quote))).toEqual([]);
    await expectUnscored(dir, t, fileOf(r));
  });

  it("S1 snapshot symlink escape: the mesh path is a symlink to an identical file elsewhere: unscored", async () => {
    const t = root();
    copyInto(t, MESH_SNAPSHOT, "elsewhere/conformance.md");
    rmSync(join(t, MESH_SNAPSHOT));
    symlinkSync(join(t, "elsewhere/conformance.md"), join(t, MESH_SNAPSHOT));
    const m = meshRecord("fixture.mesh-case");
    await expectUnscored(caseDir({ [fileOf(m)]: m }), t, fileOf(m));
  });

  it("S1 snapshot not a regular file: a directory at the allowed path makes the record unscored, the loader does not throw", async () => {
    const t = root();
    rmSync(join(t, SCHEME));
    mkdirSync(join(t, SCHEME));
    await expectUnscored(caseDir({ [fileOf(base())]: base() }), t, fileOf(base()));
  });
});

// ---------- SPEC 1.5: quote minimum ----------

describe("quote minimum (SPEC 1.5)", () => {
  const negatives = Object.entries(RQ).filter(([, q]) => q.breaks.length > 0).map(([n, q]) => [n, q.breaks.join(",")] as const);
  const positives = Object.entries(RQ).filter(([, q]) => q.breaks.length === 0).map(([n]) => n);

  it.each(negatives)("S1 quote minimum: %s (breaks rule %s) is unscored", async (name) => {
    const r = reviewRecord(name);
    await expectUnscored(caseDir({ [fileOf(r)]: r }), ROOT, fileOf(r));
  });

  it.each(negatives.filter(([n]) => RQ[n]!.breaks.some((b) => b === 3 || b === 4)))(
    "S1 quote minimum: %s (breaks rule %s, a schema rule) is rejected by validateRecord, naming spec.quote",
    async (name) => {
      const { validateRecord } = await api();
      expect(validateRecord(reviewRecord(name)).join("\n")).toContain("spec.quote");
    },
  );

  it.each(negatives.filter(([n]) => RQ[n]!.breaks.every((b) => b === 1 || b === 2)))(
    "%s (breaks boundary rule %s only) is otherwise valid: the schema accepts it, so the loader's boundary check is what rejects it",
    async (name) => {
      const { validateRecord } = await api();
      expect(validateRecord(reviewRecord(name))).toEqual([]);
    },
  );

  it.each(positives)("positive control: %s meets the quote minimum and loads scored", async (name) => {
    const r = reviewRecord(name);
    await expectScored(caseDir({ [fileOf(r)]: r }), ROOT, r.id);
  });

  it(`all ${BASELINE.all} real records load scored through the loader (their quotes pass the minimum)`, async () => {
    const { loadRecords } = await api();
    const loaded = loadRecords(CASES_DIR, { root: ROOT });
    expect(loaded.unscored).toEqual([]);
    expect(loaded.records).toHaveLength(BASELINE.all);
  });
});

// ---------- SPEC 1.8: every coded case has a report row ----------

describe("every coded case has a row in its profile's report (SPEC 1.8)", () => {
  const selection = { x402: X402_CODED, mesh: ALL_CODED } as const;

  function expectRows(plan: { run: Array<{ id: string }>; unscored: PlanRow[] }, profile: "x402" | "mesh", extra: string[] = []): void {
    const ids = rowIds(plan);
    expect(new Set(ids).size, `${profile}: one row per id`).toBe(ids.length);
    expect([...ids].sort(), `${profile}: rows`).toEqual([...selection[profile], ...extra].sort());
  }

  it("the real records: x402 report has one row per x402-coded case, mesh report one per coded case, all run", async () => {
    const { loadRecords, planCases } = await api();
    const loaded = loadRecords(CASES_DIR, { root: ROOT });
    for (const p of ["x402", "mesh"] as const) {
      const plan = planCases(p, loaded);
      expectRows(plan, p);
      expect(plan.unscored).toEqual([]);
    }
  });

  it.each(ALL_CODED)("S1 coded case dropped: record %s missing: its row stays, unscored (no record), in every report that selects it", async (id) => {
    const { loadRecords, planCases } = await api();
    const loaded = loadRecords(realCasesWith({ [`${id}.yaml`]: null }), { root: ROOT });
    for (const p of ["x402", "mesh"] as const) {
      const plan = planCases(p, loaded);
      expectRows(plan, p);
      expect(plan.run.map((r) => r.id)).not.toContain(id);
      if (selection[p].includes(id)) expectUnscoredRow(unscoredRow(plan, id), id, /no record/);
    }
  });

  it("S1 coded case dropped: an empty records dir still gives every coded row, all unscored", async () => {
    const { loadRecords, planCases } = await api();
    const loaded = loadRecords(caseDir({}), { root: ROOT });
    for (const p of ["x402", "mesh"] as const) {
      const plan = planCases(p, loaded);
      expectRows(plan, p);
      expect(plan.run).toEqual([]);
      for (const id of selection[p]) expectUnscoredRow(unscoredRow(plan, id), id, /no record/);
    }
  });

  const target = X402_CODED.find((id) => !CASES.some((c) => ((c.rec.depends_on as string[] | undefined) ?? []).includes(id)))!;
  const meshTarget = MESH_CODED.find((id) => !CASES.some((c) => ((c.rec.depends_on as string[] | undefined) ?? []).includes(id)))!;
  const broken: Array<[string, string, () => Rec | string, RegExp]> = [
    ["deprecated", target, () => Object.assign(realRec(target), { status: "deprecated", history: { added_in: "1.0.0", changed_in: [], deprecated_in: "2.0.0" } }), /deprecated/],
    ["tentative", target, () => Object.assign(realRec(target), { status: "tentative" }), /tentative/],
    ["invalid (title removed)", target, () => {
      const r = realRec(target);
      delete r.title;
      return r;
    }, /title/],
    ["YAML syntax error", target, () => "id: [unclosed\n  title: : :\n", /\S/],
    ["relabelled to profile mesh with a valid mesh clause", target, () => {
      const r = realRec(target);
      r.profile = "mesh";
      r.spec = structuredClone(MESH_SPEC);
      return r;
    }, /profile/],
    ["mesh record deprecated", meshTarget, () => Object.assign(realRec(meshTarget), { status: "deprecated", history: { added_in: "1.0.0", changed_in: [], deprecated_in: "2.0.0" } }), /deprecated/],
  ];
  it.each(broken)("S1 coded case dropped: record %s (%s): its row stays, unscored with the reason, never run", async (_label, id, make, reason) => {
    const { loadRecords, planCases } = await api();
    const loaded = loadRecords(realCasesWith({ [`${id}.yaml`]: make() }), { root: ROOT });
    for (const p of ["x402", "mesh"] as const) {
      const plan = planCases(p, loaded);
      expectRows(plan, p);
      expect(plan.run.map((r) => r.id)).not.toContain(id);
      if (selection[p].includes(id)) expectUnscoredRow(unscoredRow(plan, id), id, reason);
    }
  });

  it("positive control for the relabel case: the same mesh clause on a valid record validates, so only the profile mismatch unscores it", async () => {
    const { validateRecord } = await api();
    const r = realRec(target);
    r.profile = "mesh";
    r.spec = structuredClone(MESH_SPEC);
    expect(validateRecord(r)).toEqual([]);
  });

  it("S1 uncoded record: a valid record with no coded case is an unscored row (no code for this record) only in reports that select its profile", async () => {
    const { loadRecords, planCases } = await api();
    const x = base();
    const m = meshRecord("fixture.mesh-case");
    const loaded = loadRecords(realCasesWith({ [fileOf(x)]: x, [fileOf(m)]: m }), { root: ROOT });
    const x402 = planCases("x402", loaded);
    expectRows(x402, "x402", [String(x.id)]);
    expectUnscoredRow(unscoredRow(x402, String(x.id)), String(x.id), /no code for this record/);
    expect(rowIds(x402), "a mesh record never adds a row to an x402 report").not.toContain(m.id);
    const mesh = planCases("mesh", loaded);
    expectRows(mesh, "mesh", [String(x.id), String(m.id)]);
    for (const id of [String(x.id), String(m.id)]) expectUnscoredRow(unscoredRow(mesh, id), id, /no code for this record/);
  });

  it("S1 uncoded record: a record whose profile cannot be read is listed in every report", async () => {
    const { loadRecords, planCases } = await api();
    const loaded = loadRecords(realCasesWith({ "fixture.unreadable.yaml": "id: [unclosed\n  profile: : :\n" }), { root: ROOT });
    for (const p of ["x402", "mesh"] as const) {
      const plan = planCases(p, loaded);
      expectRows(plan, p, ["fixture.unreadable"]);
      expectUnscoredRow(unscoredRow(plan, "fixture.unreadable"), "fixture.unreadable");
    }
  });
});

// ---------- SPEC 1.9: suite version ----------

describe("suite version (SPEC 1.9)", () => {
  const stated = /suite version therefore becomes \*\*(\d+\.\d+\.\d+)\*\*/.exec(readFileSync(SPEC_MD, "utf8"))?.[1];

  it("SPEC 1.9 states the version (2.0.0)", () => {
    expect(stated).toBe("2.0.0");
  });

  it("S7 suite version: the exported SPEC_VERSION is the version SPEC 1.9 states", async () => {
    const { SPEC_VERSION } = await api();
    expect(SPEC_VERSION).toBe(stated);
  });

  it("S7 suite version: no record names a history version newer than SPEC_VERSION", async () => {
    const { SPEC_VERSION } = await api();
    const num = (v: string): number[] => v.split(".").map(Number);
    const newer = (a: string, b: string): boolean => {
      const [x, y] = [num(a), num(b)];
      for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
      return false;
    };
    for (const c of CASES) {
      const h = c.rec.history as { added_in: string; changed_in: string[] };
      for (const v of [h.added_in, ...h.changed_in]) expect(newer(v, String(SPEC_VERSION)), `${c.file} history ${v} > ${String(SPEC_VERSION)}`).toBe(false);
    }
  });
});

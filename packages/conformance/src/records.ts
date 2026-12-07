// SPDX-License-Identifier: Apache-2.0
/**
 * Conformance case records (rule S1). Field meanings and the unscored rules are in
 * docs/scoreboard/SPEC.md section 1; the schema is packages/conformance/cases/schema.json.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv, type ErrorObject } from "ajv";
import { parse } from "yaml";

/** Repository root: the directory `spec.snapshot` paths are relative to. */
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
/** Where the case records live. */
export const CASES_DIR = fileURLToPath(new URL("../cases/", import.meta.url));

export interface CaseRecord {
  id: string;
  title: string;
  status: "active" | "tentative" | "deprecated";
  profile: "core" | "optional" | "resilience" | "security" | "mesh";
  spec: Record<string, unknown> & { level: string; quote: string; quote_sha256: string; snapshot: string };
  depends_on?: string[];
  security_rule?: string;
  [field: string]: unknown;
}

export interface UnscoredRecord {
  /** File base name, e.g. "foo.yaml". */
  file: string;
  /** Record id, when one could be read. */
  id?: string;
  /** Record profile, when one could be read (decides which reports list it, SPEC 1.8). */
  profile?: string;
  errors: string[];
}

export interface LoadedRecords {
  records: CaseRecord[];
  unscored: UnscoredRecord[];
}

const validate = new Ajv({ allErrors: true }).compile(JSON.parse(readFileSync(join(CASES_DIR, "schema.json"), "utf8")) as object);

/** Dotted path from the record root of the field an ajv error is about. */
function fieldOf(e: ErrorObject): string {
  const parts = e.instancePath
    .split("/")
    .slice(1)
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  if (e.keyword === "required") parts.push(String((e.params as { missingProperty: string }).missingProperty));
  if (e.keyword === "additionalProperties") parts.push(String((e.params as { additionalProperty: string }).additionalProperty));
  return parts.length > 0 ? parts.join(".") : "(record)";
}

/** Schema check only (SPEC 1.8 rule 1). Returns [] when valid; each error names its field. */
export function validateRecord(value: unknown): string[] {
  if (validate(value)) return [];
  const errors = (validate.errors ?? []).map((e) =>
    e.keyword === "required" ? `${fieldOf(e)}: required field missing`
    : e.keyword === "additionalProperties" ? `${fieldOf(e)}: unknown field`
    : `${fieldOf(e)}: ${e.message ?? e.keyword}`,
  );
  return [...new Set(errors)];
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** SPEC 1.5 "Allowed snapshots": the files a record of each profile may quote. */
const X402_SNAPSHOTS = ["docs/scoreboard/spec-snapshot/x402-specification-v2.md", "docs/scoreboard/spec-snapshot/scheme_exact_stellar.md"];
const MESH_SNAPSHOTS = ["docs/relay-mesh/conformance.md"];

/** SPEC 1.5 quote minimum, rules 1 and 2: at least one occurrence starts and ends at a boundary. */
function atBoundary(snap: string, quote: string): boolean {
  const startOk = (i: number): boolean => {
    if (i === 0 || snap[i - 1] === "\n") return true;
    if (/^[ \t]*(?:[-*+] |\d+\. )?$/.test(snap.slice(snap.lastIndexOf("\n", i - 1) + 1, i))) return true;
    return i >= 2 && /[.!?]/.test(snap[i - 2]!) && snap[i - 1] === " ";
  };
  const endOk = (j: number): boolean => j === snap.length || snap[j] === "\n" || (/[.!?]$/.test(quote) && snap[j] === " ");
  for (let i = snap.indexOf(quote); i >= 0; i = snap.indexOf(quote, i + 1)) {
    if (startOk(i) && endOk(i + quote.length)) return true;
  }
  return false;
}

/**
 * SPEC 1.8 rule 3: the snapshot is an allowed file for the record's profile after symlinks are resolved,
 * it is a regular file holding the quote at a boundary, and the hash follows SPEC 1.5.
 */
function quoteErrors(spec: unknown, profile: unknown, root: string): string[] {
  if (!isObject(spec)) return [];
  const { snapshot, quote, quote_sha256: hash } = spec;
  if (typeof snapshot !== "string" || typeof quote !== "string" || typeof hash !== "string") return [];
  const errors: string[] = [];
  if (createHash("sha256").update(quote, "utf8").digest("hex") !== hash) {
    errors.push("spec.quote_sha256: not the sha256 of the UTF-8 bytes of spec.quote");
  }
  const allowed = profile === "mesh" ? MESH_SNAPSHOTS : X402_SNAPSHOTS;
  if (!allowed.includes(snapshot)) {
    errors.push(`spec.snapshot: ${snapshot} is not an allowed snapshot for profile ${String(profile)}`);
    return errors;
  }
  let text: string;
  try {
    const path = realpathSync(join(root, snapshot));
    if (path !== join(realpathSync(root), snapshot)) {
      errors.push(`spec.snapshot: ${snapshot} resolves through a symlink to another file`);
      return errors;
    }
    if (!statSync(path).isFile()) {
      errors.push(`spec.snapshot: ${snapshot} is not a regular file`);
      return errors;
    }
    text = readFileSync(path, "utf8");
  } catch {
    errors.push(`spec.snapshot: ${snapshot} does not exist or cannot be read`);
    return errors;
  }
  if (!text.includes(quote)) errors.push(`spec.quote: not found verbatim in ${snapshot}`);
  else if (!atBoundary(text, quote)) errors.push(`spec.quote: does not start and end at a boundary in ${snapshot} (quote minimum)`);
  return errors;
}

/**
 * Reads every `*.yaml` record in `dir` and applies SPEC 1.8 rules 1-5. Never throws on a bad record.
 * `opts.root`: directory `spec.snapshot` is relative to (default: the repository root).
 */
export function loadRecords(dir: string, opts: { root?: string } = {}): LoadedRecords {
  const root = opts.root ?? REPO_ROOT;
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".yaml"))
    .sort();
  const read = files.map((file) => {
    const errors: string[] = [];
    let value: unknown;
    try {
      value = parse(readFileSync(join(dir, file), "utf8"));
    } catch (err) {
      errors.push(`yaml: ${(err as Error).message.split("\n")[0]}`);
    }
    const id = isObject(value) && typeof value.id === "string" ? value.id : undefined;
    const profile = isObject(value) && typeof value.profile === "string" ? value.profile : undefined;
    return { file, value, id, profile, errors };
  });

  const idCount = new Map<string, number>();
  for (const r of read) if (r.id !== undefined) idCount.set(r.id, (idCount.get(r.id) ?? 0) + 1);

  for (const r of read) {
    if (r.errors.length > 0) continue;
    r.errors.push(...validateRecord(r.value));
    if (r.id !== undefined && r.file !== `${r.id}.yaml`) r.errors.push(`id: ${r.id} does not match the file name ${r.file}`);
    if (r.id !== undefined && (idCount.get(r.id) ?? 0) > 1) r.errors.push(`id: ${r.id} is used by more than one record`);
    const rec = r.value as Record<string, unknown>;
    if (!isObject(rec)) continue;
    r.errors.push(...quoteErrors(rec.spec, rec.profile, root));
    if (Array.isArray(rec.depends_on)) {
      for (const dep of rec.depends_on) {
        if (typeof dep === "string" && !idCount.has(dep)) r.errors.push(`depends_on: ${dep} names no record`);
      }
    }
    if (rec.status === "tentative") r.errors.push("status: tentative records are listed, never scored");
  }

  const loaded: LoadedRecords = { records: [], unscored: [] };
  for (const r of read) {
    if (r.errors.length === 0) loaded.records.push(r.value as CaseRecord);
    else loaded.unscored.push({ file: r.file, ...(r.id !== undefined ? { id: r.id } : {}), ...(r.profile !== undefined ? { profile: r.profile } : {}), errors: r.errors });
  }
  return loaded;
}

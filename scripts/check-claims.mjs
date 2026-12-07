#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Claims linter (XST-006). Flags wording that breaks:
// - G-NOVELTY (docs/GATES.md): calling something "first", "novel" or "nobody has built";
// - the scoreboard wording rule: never "certified" or "compliant"; a result reads
//   "Passed N of M applicable cases (suite vX, spec @sha, Stellar testnet), last full run <date>";
// - the wallet name: "Varial" replaced "Freighter" in the Stellar docs (2026-10-29).
//
// Files read (tracked, or untracked and not ignored): Markdown, MDX, Astro, HTML,
// TSX/JSX, package.json, site/astro.config.mjs and the .ts sources under web/src and
// site/src. Not read: work/ (ticket records quote the rules), .claude/ (agent
// instructions that define the rules), recorded evidence and fixtures (records).
// Any new source of user-facing text (for example the M8 scoreboard renderer and its
// output) must be added to INCLUDE when it lands.
//
// Exemptions, kept narrow on purpose:
// - Mention, not use: only in Markdown/MDX prose (not frontmatter, not JSON, not code
//   or markup files), and only when a quoted or code-span text is exactly the rule
//   word or phrase, as in: the gate forbids "first" and "novel".
// - Negation: only for word claims (not result counts), and only when the negation
//   directly precedes the claim, at most four plain words before it with no
//   punctuation in between ("not presented as the first"). "Not only", "no doubt"
//   and "without (any) doubt" never count.
// - The S13 disclaimer "not a certification, endorsement or security audit".
// - scripts/claims-allow.txt: path | rule id | text found on exactly one line | reason.
//   Each entry exempts one rule on one line; every use is printed.
//
// The patterns match claim forms, not every use of a word ("the first deposit" is
// fine). Wording they do not match passes; the claims auditor still reads every line.
//
// Usage: node scripts/check-claims.mjs [--root <dir>]   lint the repository
//        node scripts/check-claims.mjs --self-test       run scripts/check-claims.cases.txt
// Exit: 0 clean, 1 findings or a failed case, 2 tool error.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const rootArg = args.indexOf('--root');
const root = resolve(rootArg >= 0 ? args[rootArg + 1] ?? '' : join(here, '..'));

const INCLUDE = /(\.(md|mdx|astro|html|tsx|jsx)|(^|\/)package\.json)$|^site\/astro\.config\.mjs$|^(web|site)\/src\/.+\.ts$/;
// docs/scoreboard/spec-snapshot/: verbatim upstream spec copies (XST-007); their wording
// is upstream's, not ours. Only those two exact files; anything else there is read.
const EXCLUDE = /^(work\/|\.claude\/|fixtures\/|docs\/[^/]+\/evidence\/|docs\/scoreboard\/spec-snapshot\/(x402-specification-v2|scheme_exact_stellar)\.md$)|node_modules\//;
const ALLOW_FILE = 'scripts/claims-allow.txt';
const CASES_FILE = join(here, 'check-claims.cases.txt');

const CANONICAL =
  /Passed \d+ of \d+ applicable cases \(suite v[0-9][\w.-]*, spec @[0-9a-f]{7,40}, Stellar testnet\), last full run \d{4}-\d{2}-\d{2}/g;
const DISCLAIMERS = [/not a certification, endorsement or security audit/gi];

const COUNTED = String.raw`(?:cases|tests|checks)`;
const RULES = [
  {
    id: 'novelty-novel',
    rule: 'G-NOVELTY',
    kind: 'word',
    patterns: [/\bnovel\b/gi],
    fix: 'drop the novelty claim; cite PRIOR-ART.md instead',
  },
  {
    id: 'novelty-first',
    rule: 'G-NOVELTY',
    kind: 'word',
    patterns: [
      /\bfirst[- ](?:ever|of its kind)\b/gi,
      /\bfor\s+the\s+first\s+time\b/gi,
      /\b(?:world|industry|ecosystem|stellar|soroban|x402)['’]s\s+first\b/gi,
      /\b(?:is|are|was|were|be|being|become|becomes|became|as)\s+(?:the\s+|our\s+)?first\b(?![- ](?:time|step|run|call|load|pass|deposit|start)\b)/gi,
      /\bfirst\s+(?:one\s+|team\s+|project\s+)?to\s+(?:build|ship|bring|offer|support|launch|implement|deliver|run|provide|create|do)\b/gi,
      /\bfirst\s+(?:[\w-]+\s+){0,6}(?:on|for|in)\s+(?:the\s+)?(?:stellar|soroban)\b/gi,
    ],
    fix: 'drop "first"; say what exists and cite PRIOR-ART.md',
  },
  {
    id: 'novelty-nobody',
    rule: 'G-NOVELTY',
    kind: 'word',
    patterns: [
      /\b(?:nobody|no one|no-one)\s+(?:else\s+)?(?:has|have|had|is|was)\s+(?:ever\s+|yet\s+)?(?:built|done|shipped|made|solved|tried|doing|building|implemented|implementing|created|written|released|launched|attempted|published|offered)\b/gi,
      /\b(?:has|have)\s+never\s+been\s+(?:built|done|implemented|attempted)\b/gi,
    ],
    fix: 'drop the claim; the prior-art search is in PRIOR-ART.md',
  },
  {
    id: 'scoreboard-words',
    rule: 'S13',
    kind: 'word',
    patterns: [/\bcertified\b/gi, /\bcompliant\b/gi, /\bcertification\b/gi, /\bendorse(?:d|ment|s)?\b/gi],
    fix: 'say "Passed N of M applicable cases (...)" and "Independent test results; not a certification, endorsement or security audit"',
  },
  {
    id: 'scoreboard-result-line',
    rule: 'S13',
    kind: 'result',
    // Runs on the line with complete S13 result lines blanked out, so any "Passed N of M" left is incomplete.
    patterns: [/\bpassed\s+\d+\s+of\s+\d+\b/gi],
    fix: 'complete the form: Passed N of M applicable cases (suite vX, spec @sha, Stellar testnet), last full run <yyyy-mm-dd>',
  },
  {
    id: 'scoreboard-result-count',
    rule: 'S13',
    kind: 'result',
    // Pass counts and rates in any other shape hide the denominator, suite, spec commit or date.
    patterns: [
      new RegExp(String.raw`\bpass(?:es|ed|ing)?\s+(?:all\s+)?(?:the\s+)?\d+(?:\s*(?:\/|of|out of)\s*\d+)?\s+(?:[\w-]+\s+){0,3}${COUNTED}\b`, 'gi'),
      new RegExp(String.raw`\b\d+\s*\/\s*\d+\s+(?:[\w-]+\s+){0,2}${COUNTED}\b`, 'gi'),
      new RegExp(String.raw`\b\d+(?:\s+(?:of|out of)\s+\d+)?\s+(?:[\w-]+\s+){0,2}${COUNTED}\s+pass(?:es|ed)?\b`, 'gi'),
      /\b\d+(?:\.\d+)?\s*%\s+(?:pass(?:\s+rate)?|passing|conformance|conformant)\b/gi,
    ],
    fix: 'state the result as: Passed N of M applicable cases (suite vX, spec @sha, Stellar testnet), last full run <yyyy-mm-dd>',
  },
  {
    id: 'wallet-name',
    rule: 'naming',
    kind: 'name',
    patterns: [/\bfreighter\b/gi],
    fix: 'say "Varial" (Freighter was renamed in the Stellar docs, 2026-10-29)',
  },
];
const RULE_IDS = new Set(RULES.map((r) => r.id));

const NEGATION = /\b(?:not|no|never|nor|nothing|none|neither|without|isn['’]t|aren['’]t|wasn['’]t|doesn['’]t|don['’]t)\b/gi;
const NOT_A_NEGATION = /^(?:not\s+(?:only|just)|no\s+doubt|without\s+(?:any\s+)?doubt|no\s+question)\b/i;

/** True when a negation word directly precedes `index`: at most four plain words, no punctuation, in between. */
function negated(line, index) {
  const before = line.slice(0, index);
  for (const m of before.matchAll(NEGATION)) {
    if (NOT_A_NEGATION.test(line.slice(m.index))) continue;
    const gap = before.slice(m.index + m[0].length);
    if (!/^[\s\w'’-]*$/.test(gap)) continue;
    if (gap.trim().split(/\s+/).filter(Boolean).length <= 4) return true;
  }
  return false;
}

/** Spans [start, end, content] of quoted text and code spans on a prose line. Attribute and JSX values are left out. */
function mentionSpans(line) {
  const spans = [];
  for (const re of [/"([^"\n]*)"/g, /“([^”\n]*)”/g, /(`+)([^`\n]*?)\1/g]) {
    for (const m of line.matchAll(re)) {
      if (/[={:]\s*$/.test(line.slice(0, m.index))) continue; // title="...", {"..."}, key: "..."
      spans.push([m.index, m.index + m[0].length, m[m.length - 1]]);
    }
  }
  return spans;
}

const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.,;:!?]+$/, '');

/** Blank out spans matching `res` so other patterns cannot match inside them. */
function blank(line, res) {
  let out = line;
  for (const re of res) out = out.replace(re, (s) => ' '.repeat(s.length));
  return out;
}

/**
 * Findings on one line. `prose` is true for Markdown/MDX body text, where quoted or
 * code-span mentions of a rule word are allowed.
 */
export function lintLine(line, { prose }) {
  const hits = [];
  const spans = prose ? mentionSpans(line) : [];
  const words = blank(line, DISCLAIMERS);
  const results = blank(line, [CANONICAL]);
  for (const r of RULES) {
    const text = r.kind === 'result' ? results : words;
    for (const re of r.patterns) {
      for (const m of text.matchAll(re)) {
        const at = m.index;
        const end = at + m[0].length;
        if (r.kind === 'name') {
          // Package names, APIs and identifiers keep their names: @stellar/freighter-api, window.freighter.
          // A dot counts only between identifier characters, so a sentence-ending "Freighter." is still prose.
          if (/(?:[@/_-]|\w\.)$/.test(line.slice(0, at)) || /^(?:[-_/(]|\.\w)/.test(line.slice(end))) continue;
          if (prose && spans.some(([s, e, c]) => at >= s && end <= e && !/\s/.test(c.trim()))) continue;
        }
        if (prose && spans.some(([s, e, c]) => at >= s && end <= e && norm(c) === norm(m[0]))) continue;
        if (r.kind === 'word' && negated(line, at)) continue;
        hits.push({ rule: r, text: m[0], index: at });
      }
    }
  }
  return hits;
}

function listFiles() {
  try {
    return execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
      .split('\0')
      .filter((f) => f && INCLUDE.test(f) && !EXCLUDE.test(f) && existsSync(join(root, f)))
      .sort();
  } catch (err) {
    console.error(`check-claims: cannot list files with git in ${root}: ${err.message}`);
    process.exit(2);
  }
}

/** Lines of a file with whether each is Markdown/MDX prose (frontmatter is not). */
function linesOf(file) {
  const lines = readFileSync(join(root, file), 'utf8').split('\n');
  const md = /\.mdx?$/.test(file);
  let front = md && lines[0]?.trim() === '---';
  return lines.map((line, i) => {
    if (front && i > 0 && line.trim() === '---') {
      front = false;
      return { line, prose: false };
    }
    return { line, prose: md && !front };
  });
}

function loadAllow(contents) {
  const path = join(root, ALLOW_FILE);
  if (!existsSync(path)) return { entries: [], errors: [] };
  const errors = [];
  const entries = readFileSync(path, 'utf8')
    .split('\n')
    .map((l, i) => [l, i + 1])
    .filter(([l]) => l.trim() && !l.trimStart().startsWith('#'))
    .map(([l, n]) => {
      const parts = l.split(' | ');
      const [file, rule, text] = parts;
      const reason = parts.slice(3).join(' | ').trim();
      if (parts.length < 4 || !file?.trim() || !text || !reason) {
        errors.push(`${ALLOW_FILE}:${n}: expected "path | rule id | exact text | reason"`);
        return null;
      }
      if (!RULE_IDS.has(rule.trim())) errors.push(`${ALLOW_FILE}:${n}: unknown rule id "${rule.trim()}"`);
      const lines = contents(file.trim());
      const at = lines ? lines.flatMap((x, i) => (x.line.includes(text) ? [i] : [])) : [];
      if (at.length !== 1) errors.push(`${ALLOW_FILE}:${n}: text must match exactly one line of ${file.trim()}, matches ${at.length}`);
      return { file: file.trim(), rule: rule.trim(), line: at.length === 1 ? at[0] : undefined, reason, used: 0, n };
    })
    .filter(Boolean);
  return { entries, errors };
}

function selfTest() {
  const errors = [];
  let count = 0;
  readFileSync(CASES_FILE, 'utf8')
    .split('\n')
    .forEach((l, i) => {
      if (!l.trim() || l.startsWith('#')) return;
      const parts = l.split(' | ');
      const [expect, kind, rule] = parts;
      const text = parts.slice(3).join(' | ');
      if (!['bad', 'good'].includes(expect) || !['prose', 'code'].includes(kind) || parts.length < 4) {
        errors.push(`${CASES_FILE}:${i + 1}: expected "bad|good | prose|code | rule id or - | line"`);
        return;
      }
      count++;
      const hits = lintLine(text, { prose: kind === 'prose' });
      if (expect === 'bad' && !hits.some((h) => h.rule.id === rule)) {
        errors.push(`case ${i + 1} not flagged as ${rule}: ${text}`);
      }
      if (expect === 'good' && hits.length) {
        errors.push(`case ${i + 1} flagged (${hits.map((h) => `${h.rule.id} "${h.text}"`).join(', ')}) but should pass: ${text}`);
      }
    });
  if (errors.length) {
    console.log(errors.join('\n'));
    console.log(`check-claims self-test: ${errors.length} of ${count} cases wrong`);
    process.exit(1);
  }
  console.log(`check-claims self-test: ${count} cases as expected`);
}

if (args.includes('--self-test')) {
  selfTest();
  process.exit(0);
}

const files = listFiles();
const cache = new Map();
const contents = (f) => {
  if (!cache.has(f)) cache.set(f, existsSync(join(root, f)) ? linesOf(f) : null);
  return cache.get(f);
};
const { entries: allow, errors: allowErrors } = loadAllow(contents);
const findings = [];
const allowed = [];
for (const file of files) {
  contents(file).forEach(({ line, prose }, i) => {
    for (const h of lintLine(line, { prose })) {
      const where = `${file}:${i + 1}: [${h.rule.rule} ${h.rule.id}] "${h.text}"`;
      const a = allow.find((x) => x.file === file && x.line === i && x.rule === h.rule.id);
      if (a) {
        a.used++;
        allowed.push(`${where} allowed (${ALLOW_FILE}:${a.n}: ${a.reason})`);
      } else {
        findings.push(`${where} -> ${h.rule.fix}`);
      }
    }
  });
}

const stale = allow.filter((a) => a.used === 0 && a.line !== undefined).map((a) => `${ALLOW_FILE}:${a.n}: entry exempts no finding; remove it`);
const problems = [...findings, ...allowErrors, ...stale];
if (allowed.length) console.log(allowed.join('\n'));
if (problems.length) {
  console.log(problems.join('\n'));
  console.log(`check-claims: ${findings.length} finding(s), ${allowErrors.length + stale.length} allow-list problem(s) in ${files.length} files`);
  process.exit(1);
}
console.log(`check-claims: ${files.length} files clean (${allowed.length} allowed hit(s) listed above)`);

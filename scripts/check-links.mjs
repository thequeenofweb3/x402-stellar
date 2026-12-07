#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Checks that every relative link in the repository's Markdown and in the docs
// site resolves (XST-006). Offline; external (http, mailto, ...) links are not
// fetched and in-page anchors are not checked.
//
// Files checked: every *.md and *.mdx that git tracks or would track (tracked
// plus untracked, minus .gitignore), so a link to a local-only file such as a
// gitignored planning doc fails here exactly as it would in a fresh checkout.
// Link kinds: [text](target), ![alt](target), [id]: target, href="..." and
// src="...". Inline link text may wrap across lines within a paragraph. Code spans,
// fenced code blocks and HTML comments are skipped.
//
// Resolution:
// - Repository Markdown: relative to the file; a leading "/" means the repo root.
// - Docs site pages (site/src/content/docs/): resolved as site URLs, the way the
//   built site serves them (page "guides/x.md" is served at "/guides/x/"), and
//   must land on a page or on a file in site/public/. The sidebar links in
//   site/astro.config.mjs are checked the same way.
//
// Usage: node scripts/check-links.mjs [--root <dir>]
// Exit: 0 all resolve, 1 broken links found, 2 tool error.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const rootArg = args.indexOf('--root');
const root = resolve(rootArg >= 0 ? args[rootArg + 1] ?? '' : join(dirname(fileURLToPath(import.meta.url)), '..'));

// Drafts written for another repository: their relative links resolve in that
// repository's tree, not here. They are listed on every run, not checked.
const OTHER_REPO = new Map([
  ['drafts/batch-settlement/scheme_batch_settlement_stellar.md', 'x402-foundation/x402 specs/schemes/batch-settlement/'],
  // Verbatim upstream spec copies at the XST-007 pin (docs/scoreboard/spec-snapshot/README.md).
  ['docs/scoreboard/spec-snapshot/x402-specification-v2.md', 'x402-foundation/x402 specs/'],
  ['docs/scoreboard/spec-snapshot/scheme_exact_stellar.md', 'x402-foundation/x402 specs/schemes/exact/'],
]);

const SITE_DOCS = 'site/src/content/docs/';
const SITE_PUBLIC = 'site/public/';
const SITE_CONFIG = 'site/astro.config.mjs';

let listed;
try {
  listed = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
} catch (err) {
  console.error(`check-links: cannot list files with git in ${root}: ${err.message}`);
  process.exit(2);
}
// --cached also lists tracked files deleted from the working tree; those do not resolve.
const files = new Set(listed.split('\0').filter((f) => f && existsSync(join(root, f))));
const dirs = new Set(['']);
for (const f of files) {
  for (let d = posix.dirname(f); d !== '.' && !dirs.has(d); d = posix.dirname(d)) dirs.add(d);
}

/** A repo path (no leading slash) resolves if it is a file or a folder holding files. */
const repoPathExists = (p) => {
  const clean = p.replace(/\/+$/, '');
  return files.has(clean) || dirs.has(clean);
};

/** Site route ("/guides/x/") of a content page, or null when the path is not a page. */
function routeOf(file) {
  const m = file.slice(SITE_DOCS.length).match(/^(.*?)(?:\/?index)?\.mdx?$/);
  if (!m) return null;
  return m[1] ? `/${m[1]}/` : '/';
}
const siteRoutes = new Set([...files].filter((f) => f.startsWith(SITE_DOCS)).map(routeOf).filter(Boolean));

/** A site URL path resolves if it names a page or a public file. */
function siteUrlExists(pathname) {
  const p = decodeURIComponent(pathname);
  const route = p.endsWith('/') ? p : `${p}/`;
  if (siteRoutes.has(route)) return true;
  return files.has(SITE_PUBLIC + p.replace(/^\/+/, ''));
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** True for links this script does not resolve: empty, in-page anchors and external URLs. */
const notLocal = (target) => {
  const t = target.trim();
  return !t || t.startsWith('#') || SCHEME.test(t) || t.startsWith('//');
};

/** Returns an error string when `target`, found in `file`, does not resolve; null when it does. */
function check(file, target) {
  const t = target.trim();
  if (file.startsWith(SITE_DOCS) || file === SITE_CONFIG) {
    const base = file === SITE_CONFIG ? '/' : routeOf(file);
    if (base === null) return null;
    const url = new URL(t, `http://site.invalid${base}`);
    return siteUrlExists(url.pathname) ? null : `site page or public file ${url.pathname} not found`;
  }
  const pathPart = t.split(/[?#]/)[0];
  if (!pathPart) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    return 'malformed percent-encoding';
  }
  const joined = decoded.startsWith('/') ? decoded.slice(1) : posix.join(posix.dirname(file), decoded);
  const normal = posix.normalize(joined);
  if (normal === '..' || normal.startsWith('../')) return `${normal} is outside the repository`;
  return repoPathExists(normal === '.' ? '' : normal) ? null : `${normal} not found`;
}

/** Yields [line number, target] for every link in a Markdown or MDX text. */
function* linksIn(text) {
  const lines = text.split('\n');
  const prose = []; // lines with code blocks, comments and code spans blanked; same line count
  let fence = null;
  let inComment = false;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    const f = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      // A fence closes on a line of only the same character, at least as long.
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
      prose.push('');
      continue;
    }
    if (f) {
      fence = f[1];
      prose.push('');
      continue;
    }
    // HTML comments, possibly spanning lines.
    let out = '';
    let rest = line;
    while (rest) {
      if (inComment) {
        const end = rest.indexOf('-->');
        if (end < 0) { rest = ''; break; }
        inComment = false;
        rest = rest.slice(end + 3);
      } else {
        const start = rest.indexOf('<!--');
        if (start < 0) { out += rest; break; }
        out += rest.slice(0, start);
        inComment = true;
        rest = rest.slice(start + 4);
      }
    }
    line = out.replace(/(`+)[\s\S]*?\1/g, 'code'); // code spans
    prose.push(line);
    const n = i + 1;
    const def = line.match(/^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/);
    if (def) yield [n, def[1]];
    for (const m of line.matchAll(/\b(?:href|src)=(["'])([^"']*)\1/g)) yield [n, m[2]];
  }
  // Inline links and images may wrap across lines inside a paragraph (not across a blank line).
  const joined = prose.join('\n');
  const starts = [0];
  for (let i = 0; i < joined.length; i++) if (joined[i] === '\n') starts.push(i + 1);
  const lineAt = (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const ch = String.raw`(?:[^\[\]\n]|\n(?![ \t]*\n))`; // any character, a newline only inside a paragraph
  const inline = new RegExp(
    String.raw`!?\[(?:${ch}|\[${ch}*\])*\]\(\s*(<[^>\n]*>|[^()\s]+(?:\([^()\s]*\)[^()\s]*)*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)`,
    'g',
  );
  for (const m of joined.matchAll(inline)) {
    yield [lineAt(m.index + m[0].indexOf('](')), m[1].replace(/^<|>$/g, '')];
  }
}

const broken = [];
const elsewhere = [];
let checked = 0;
let docs = 0;
for (const file of [...files].sort()) {
  if (!/\.mdx?$/.test(file)) continue;
  docs++;
  const text = readFileSync(join(root, file), 'utf8');
  for (const [line, target] of linksIn(text)) {
    if (notLocal(target)) continue;
    if (OTHER_REPO.has(file)) {
      elsewhere.push(`${file}:${line}: ${target} (not checked: resolves in ${OTHER_REPO.get(file)})`);
      continue;
    }
    checked++;
    const err = check(file, target);
    if (err) broken.push(`${file}:${line}: ${target} (${err})`);
  }
}
if (files.has(SITE_CONFIG)) {
  const text = readFileSync(join(root, SITE_CONFIG), 'utf8').split('\n');
  text.forEach((l, i) => {
    for (const m of l.matchAll(/\blink:\s*(["'])([^"']+)\1/g)) {
      if (notLocal(m[2])) continue;
      checked++;
      const err = check(SITE_CONFIG, m[2]);
      if (err) broken.push(`${SITE_CONFIG}:${i + 1}: ${m[2]} (${err})`);
    }
  });
}

if (elsewhere.length) console.log(elsewhere.join('\n'));
if (broken.length) {
  console.log(broken.join('\n'));
  console.log(`check-links: ${broken.length} broken of ${checked} relative or local links in ${docs} Markdown files`);
  process.exit(1);
}
console.log(`check-links: ${checked} links in ${docs} Markdown files and the site sidebar; every relative link resolves`);

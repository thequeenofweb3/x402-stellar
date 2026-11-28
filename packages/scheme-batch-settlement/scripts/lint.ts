// SPDX-License-Identifier: Apache-2.0
// Project lint: SPDX header in every source file, no TODO without an XBS
// ticket id, no Stellar secret seeds in tracked text files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Moved into x402-stellar (M3, XST-003): batch-settlement's files now live in several
// part folders, so the lint walks each of them, with paths reported from the repo root.
const root = new URL('../../../', import.meta.url).pathname;
const parts = ['packages/scheme-batch-settlement', 'channel', 'fixtures/batch-settlement', 'drafts/batch-settlement', 'web', 'site', 'docs/batch-settlement'];
const skip = new Set(['node_modules', 'target', '.cache', 'out', 'dist', '.astro']);
const problems: string[] = [];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

for (const f of parts.flatMap((p) => walk(join(root, p)))) {
  const rel = relative(root, f);
  const text = readFileSync(f, 'utf8');
  if (/\.(ts|tsx|mjs|rs|sh)$/.test(f) && !text.includes('SPDX-License-Identifier: Apache-2.0')) problems.push(`${rel}: missing SPDX header`);
  if (/\.(ts|tsx|mjs|rs|sh)$/.test(f)) {
    for (const [i, line] of text.split('\n').entries()) {
      if (/\bTODO\b/.test(line) && !/TODO\(XBS-\d{3}\)/.test(line) && !rel.startsWith('packages/scheme-batch-settlement/scripts/lint.ts')) problems.push(`${rel}:${i + 1}: TODO without XBS ticket id`);
    }
  }
  if (/\bS[A-Z2-7]{55}\b/.test(text)) problems.push(`${rel}: looks like a Stellar secret seed`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('lint ok');

// SPDX-License-Identifier: Apache-2.0
// `pnpm demo:session`: runs the HTTP demo headless on testnet and records it
// to fixtures/batch-settlement/testnet/demo-session.json (public keys, tx hashes, decoded
// headers; no secrets). XBS-022. About 3-5 minutes at <= 2 RPC requests/s.
//   NODE_OPTIONS=--dns-result-order=ipv4first node scripts/demo-session.ts [--deploy]
import { mkdirSync, writeFileSync } from 'node:fs';
import { boot, say, type AgentName } from './demo-lib.ts';
import { TESTNET, server } from '../src/rpc.ts';

const OUT = new URL('../../../fixtures/batch-settlement/testnet/demo-session.json', import.meta.url);
const startedAt = new Date().toISOString();
const demo = await boot({ port: 0, deploy: process.argv.includes('--deploy') });

function must(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`demo-session assertion failed: ${msg}`);
}

const script: Array<['call', AgentName, number] | ['claim'] | ['refund', AgentName]> = [
  ['call', 'A', 25],
  ['call', 'A', 100],
  ['call', 'A', 40],
  ['call', 'B', 10],
  ['call', 'B', 60],
  ['claim'],
  ['claim'],
  ['call', 'A', 30],
  ['refund', 'A'],
  ['call', 'A', 20],
  ['claim'],
];

const snapshots: Array<{ after: string; state: unknown }> = [];
try {
  for (const s of script) {
    if (s[0] === 'call') {
      const r = await demo.call(s[1], s[2]);
      must(r.ok, `call ${s[1]} ${s[2]}: ${r.error}`);
      say(`agent ${s[1]} count=${s[2]}: ${r.exchanges.map((x) => x.status).join(' -> ')}`);
    } else if (s[0] === 'claim') {
      const e = await demo.claim();
      must(e.kind !== 'claim-failed', e.text);
      say(e.text);
    } else {
      const r = await demo.refund(s[1]);
      must(r.ok, `refund ${s[1]}: ${r.error}`);
      say(`agent ${s[1]} refund ok`);
    }
    const st = demo.state() as { channels: unknown };
    snapshots.push({ after: s.join(' '), state: st.channels });
  }
  const final = demo.state();
  const latest = await server().getLatestLedger();
  const out = {
    provenance: {
      script: 'scripts/demo-session.ts',
      rpc: TESTNET.rpcUrl,
      network: TESTNET.network,
      startedAt,
      capturedAt: new Date().toISOString(),
      protocolVersion: latest.protocolVersion,
      latestLedgerAtEnd: latest.sequence,
      note: 'DEMO-ONLY contract, throwaway friendbot keys (public keys only here). Token: native XLM SAC. The paid API, facilitator and agents ran in one local process and talked over HTTP on 127.0.0.1.',
    },
    contractId: demo.contractId,
    contractSource: demo.contractSource,
    token: demo.token,
    requirements: demo.requirements,
    keys: demo.keys,
    script: script.map((s) => s.join(' ')),
    log: demo.log,
    wire: demo.wire,
    snapshots,
    final: (final as { channels: unknown }).channels,
  };
  mkdirSync(new URL('.', OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n');
  say(`wrote ${OUT.pathname}`);
} finally {
  await demo.close();
}

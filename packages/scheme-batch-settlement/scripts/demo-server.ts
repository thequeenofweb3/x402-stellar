// SPDX-License-Identifier: Apache-2.0
// `pnpm demo:serve`: the interactive local testnet demo for web/ (XBS-022).
//   node scripts/demo-server.ts [--port 8402] [--deploy] [--fresh]
// --deploy  deploy a fresh channel contract instead of reusing the recorded one
// --fresh   new throwaway keys (deletes .cache/batch-settlement/demo-keys.json first)
// Binds 127.0.0.1 only. TESTNET ONLY. Ctrl-C to stop; state is in memory.
import { boot, say } from './demo-lib.ts';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const port = Number(arg('--port') ?? process.env.XBS_DEMO_PORT ?? 8402);
const demo = await boot({ port, deploy: process.argv.includes('--deploy'), fresh: process.argv.includes('--fresh') });
say(`listening on ${demo.base}`);
say('open the web app (cd web && pnpm dev, or pnpm preview) and switch to "Live session"');
say(`paid API: ${demo.base}/api/primes?count=25   facilitator: ${demo.base}/facilitator/supported`);
process.on('SIGINT', () => {
  say('stopping; unclaimed charges held in memory are lost (no persistence in the demo)');
  void demo.close().then(() => process.exit(0));
});

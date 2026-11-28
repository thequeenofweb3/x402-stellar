// SPDX-License-Identifier: Apache-2.0
// XBS-022: the local demo, shared by scripts/demo-server.ts (interactive, for
// the web app) and scripts/demo-session.ts (headless, writes a fixture).
// One process plays the three x402 roles over real HTTP on 127.0.0.1:
//   paid API      GET /api/primes?count=N, POST /api/refund
//   facilitator   POST /facilitator/verify|settle, GET /facilitator/supported
//   two agents    A and B, each with its own payer and voucher signer
// plus /demo/* control routes for the web app. TESTNET ONLY: throwaway keys
// are created at runtime in .cache/batch-settlement/demo-keys.json (gitignored), and
// src/rpc.ts refuses to send with any other network passphrase.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Address, Asset, Operation, scValToNative, type Keypair } from '@stellar/stellar-sdk';
import { PayingAgent, type CallResult, type Exchange } from '../src/agent.ts';
import { RpcChain } from '../src/chain.ts';
import { BatchSettlementClient } from '../src/client.ts';
import { networkIdFromPassphrase, u64ScVal, type Domain, type OnchainChannel } from '../src/encoding.ts';
import { StellarBatchSettlementFacilitator } from '../src/facilitator.ts';
import { HEADER, HttpFacilitatorClient, decodeHeader, facilitatorHandler, readJson, sendJson } from '../src/http.ts';
import { PaidApi, type ApiEvent } from '../src/paid-api.ts';
import { TESTNET, friendbot, installFetchRetry, invoke, loadOrCreateKeys, server, view } from '../src/rpc.ts';
import type { PaymentRequirements } from '../src/types.ts';

export const PRICE_CEILING = 1_000_000n; // 0.1 XLM per request, the advertised `amount`
export const PER_PRIME = 10_000n; // 0.001 XLM per prime returned (actual charge)
export const DEPOSIT = 50_000_000n; // 5 XLM escrow per deposit
export const WITHDRAW_DELAY = 900; // seconds; inside the x402 range 900..2592000
export const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';

const KEYS = new URL('../../../.cache/batch-settlement/demo-keys.json', import.meta.url).pathname;
const E2E = new URL('../../../fixtures/batch-settlement/testnet/e2e-run.json', import.meta.url);
const WASM = new URL('../../../channel/target/wasm32v1-none/release/sik_x402_batch_settlement_channel.wasm', import.meta.url);

export type AgentName = 'A' | 'B';

export interface LogEntry {
  seq: number;
  at: string;
  actor: 'agent A' | 'agent B' | 'paid API' | 'demo';
  kind: string;
  text: string;
  tx?: string;
  ledger?: number;
  exchanges?: Exchange[];
  event?: ApiEvent;
}

export interface ChannelView {
  agent: AgentName;
  channelId: string;
  payer: string;
  /** Server watermark: actual charges accepted so far (atomic units). */
  serverCharged: string | null;
  /** Latest payer-signed cumulative ceiling held by the server. */
  signedMax: string | null;
  /** Agent's own confirmed watermark. */
  clientCharged: string | null;
  onchain: { balance: string; totalClaimed: string; refundNonce: string; withdrawRequestedAt: string } | null;
  onchainLedger: number | null;
  onchainReadAt: string | null;
}

export interface WireExample {
  label: string;
  direction: 'request' | 'response';
  header: string;
  status?: number;
  decoded: unknown;
}

export interface Demo {
  base: string;
  contractId: string;
  contractSource: 'recorded-e2e-deployment' | 'deployed-now';
  token: string;
  requirements: PaymentRequirements;
  keys: Record<string, string>;
  log: LogEntry[];
  wire: WireExample[];
  call(agent: AgentName, count: number): Promise<CallResult>;
  claim(): Promise<LogEntry>;
  refund(agent: AgentName): Promise<CallResult>;
  refreshOnchain(): Promise<void>;
  state(): Record<string, unknown>;
  close(): Promise<void>;
}

function say(msg: string): void {
  console.log(`[demo ${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

function stroopsToXlm(v: bigint | string): string {
  const n = BigInt(v);
  const whole = n / 10_000_000n;
  const frac = (n % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

async function contractAlive(sourcePub: string, contractId: string): Promise<boolean> {
  try {
    const v = scValToNative(await view(server(), sourcePub, Operation.invokeContractFunction({ contract: contractId, function: 'withdraw_delay_bounds', args: [] }))) as bigint[];
    return Array.isArray(v) && BigInt(v[0]!) <= BigInt(WITHDRAW_DELAY) && BigInt(v[1]!) >= BigInt(WITHDRAW_DELAY);
  } catch {
    return false;
  }
}

async function deploy(f: Keypair): Promise<string> {
  if (!existsSync(WASM)) throw new Error('no wasm: run `bash scripts/build-wasm.sh` first, or omit --deploy to reuse the recorded deployment');
  const s = server();
  const up = await invoke(s, f, Operation.uploadContractWasm({ wasm: readFileSync(WASM) }));
  const wasmHash = Buffer.from(scValToNative(up.returnValue!) as Uint8Array);
  const cr = await invoke(
    s,
    f,
    Operation.createCustomContract({ address: new Address(f.publicKey()), wasmHash, salt: randomBytes(32), constructorArgs: [u64ScVal(10), u64ScVal(2_592_000)] }),
  );
  return Address.fromScVal(cr.returnValue!).toString();
}

/** Wraps fetch so the first exchange of each kind is kept, decoded, for the "on the wire" panel. */
function recordingFetch(wire: WireExample[], seen: Set<string>): typeof fetch {
  const keep = (key: string, ex: WireExample): void => {
    if (seen.has(key)) return;
    seen.add(key);
    wire.push(ex);
  };
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const h = new Headers(init?.headers);
    const sig = h.get(HEADER.signature);
    if (sig) {
      const p = decodeHeader<{ payload: { type: string; deposit?: { transaction: string } } }>(sig);
      const shown = structuredClone(p);
      if (shown.payload.deposit) shown.payload.deposit.transaction = `${shown.payload.deposit.transaction.slice(0, 48)}… (base64 TransactionEnvelope, ${p.payload.deposit!.transaction.length} chars)`;
      keep(`sig:${p.payload.type}`, { label: `${p.payload.type} payload`, direction: 'request', header: HEADER.signature, decoded: shown });
    }
    const r = await fetch(input, init);
    const req = r.headers.get(HEADER.required);
    if (req) {
      const d = decodeHeader<{ error?: string }>(req);
      keep(`402:${d.error ?? 'none'}`, { label: d.error ? `402 (${d.error})` : '402 Payment Required', direction: 'response', header: HEADER.required, status: r.status, decoded: d });
    }
    const resp = r.headers.get(HEADER.response);
    if (resp) {
      const d = decodeHeader<{ transaction?: string }>(resp);
      keep(`resp:${d.transaction ? 'tx' : 'notx'}`, { label: d.transaction ? '200 with on-chain deposit' : '200 voucher only', direction: 'response', header: HEADER.response, status: r.status, decoded: d });
    }
    return r;
  }) as typeof fetch;
}

export async function boot(opts: { port: number; deploy?: boolean; fresh?: boolean }): Promise<Demo> {
  installFetchRetry();
  if (opts.fresh && existsSync(KEYS)) rmSync(KEYS);
  const k = loadOrCreateKeys(KEYS, ['facilitator', 'receiver', 'receiverAuthorizer', 'payerA', 'signerA', 'payerB', 'signerB']);
  const F = k.facilitator!, R = k.receiver!, RA = k.receiverAuthorizer!;
  say('funding throwaway testnet accounts with friendbot (testnet only)');
  for (const kp of [F, R, k.payerA!, k.payerB!]) await friendbot(kp.publicKey());

  let contractId = '';
  let contractSource: Demo['contractSource'] = 'deployed-now';
  if (!opts.deploy && existsSync(E2E)) {
    const recorded = (JSON.parse(readFileSync(E2E, 'utf8')) as { contract: { contractId: string } }).contract.contractId;
    if (await contractAlive(F.publicKey(), recorded)) {
      contractId = recorded;
      contractSource = 'recorded-e2e-deployment';
    } else say(`recorded contract ${recorded} not readable; deploying a fresh one`);
  }
  if (!contractId) contractId = await deploy(F);
  say(`channel contract ${contractId} (${contractSource})`);

  const token = Asset.native().contractId(TESTNET.passphrase);
  const domain: Domain = { networkId: networkIdFromPassphrase(TESTNET.passphrase), contractId };
  const chain = new RpcChain(server(), F, contractId);
  const fac = new StellarBatchSettlementFacilitator({ network: TESTNET.network, networkPassphrase: TESTNET.passphrase, domain, receiverAuthorizer: RA.publicKey() }, chain);
  const facRoutes = facilitatorHandler(fac);
  const log: LogEntry[] = [];
  const wire: WireExample[] = [];
  const wireSeen = new Set<string>();
  let seq = 0;
  const push = (e: Omit<LogEntry, 'seq' | 'at'>): LogEntry => {
    const row: LogEntry = { seq: ++seq, at: new Date().toISOString(), ...e };
    log.push(row);
    if (log.length > 400) log.shift();
    return row;
  };

  const requirements: PaymentRequirements = {
    scheme: 'batch-settlement',
    network: TESTNET.network,
    amount: PRICE_CEILING.toString(),
    asset: token,
    payTo: R.publicKey(),
    maxTimeoutSeconds: 120,
    extra: { channelContract: contractId, receiverAuthorizer: RA.publicKey(), withdrawDelay: WITHDRAW_DELAY, areFeesSponsored: true },
  };

  let api: PaidApi | undefined;
  let busy = false;
  const onchain = new Map<string, { c: OnchainChannel | null; ledger: number; at: string }>();
  let latestLedger = 0;

  const httpServer: Server = createServer((req, res) => void route(req, res));
  await new Promise<void>((r) => httpServer.listen(opts.port, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

  api = new PaidApi({
    requirements,
    facilitator: new HttpFacilitatorClient(`${base}/facilitator`),
    receiverAuthorizer: RA,
    domain,
    resourceUrl: `${base}/api/primes`,
    pricePerItem: PER_PRIME,
    onEvent: (event) => {
      const text =
        event.kind === 'paid'
          ? `${event.payloadType} accepted: charged ${stroopsToXlm(event.charged ?? '0')} XLM of the ${stroopsToXlm(PRICE_CEILING)} XLM ceiling; watermark ${stroopsToXlm(event.chargedCumulative ?? '0')} XLM`
          : event.kind === 'claim'
            ? `claim batch: ${event.rows} row(s), paid ${stroopsToXlm(event.amount ?? '0')} XLM to the receiver in one transaction`
            : event.kind === 'refund'
              ? `refund: ${stroopsToXlm(event.amount ?? '0')} XLM back to the payer`
              : event.kind === 'payment-required'
                ? '402 Payment Required sent'
                : `rejected: ${event.reason ?? ''}`;
      push({ actor: 'paid API', kind: event.kind, text, tx: event.tx, event });
    },
  });

  const agents: Record<AgentName, PayingAgent> = {
    A: makeAgent(k.payerA!, k.signerA!),
    B: makeAgent(k.payerB!, k.signerB!),
  };
  function makeAgent(payer: Keypair, signer: Keypair): PayingAgent {
    const client = new BatchSettlementClient({ domain, networkPassphrase: TESTNET.passphrase, allowedContracts: [contractId], maxDeposit: DEPOSIT });
    return new PayingAgent({ client, network: TESTNET.network, payer, voucherSigner: signer, depositAmount: DEPOSIT, latestLedger: () => chain.latestLedger(), fetch: recordingFetch(wire, wireSeen) });
  }

  async function readOne(cid: string): Promise<void> {
    const c = await chain.readChannel(cid);
    latestLedger = await chain.latestLedger();
    onchain.set(cid, { c, ledger: latestLedger, at: new Date().toISOString() });
  }

  async function refreshOnchain(): Promise<void> {
    for (const name of ['A', 'B'] as const) {
      const cid = agents[name].channelIdFor(requirements);
      if (agents[name].opts.client.charged.has(cid) || onchain.has(cid)) await readOne(cid);
    }
    if (latestLedger === 0) latestLedger = await chain.latestLedger();
  }

  async function call(agent: AgentName, count: number): Promise<CallResult> {
    const r = await agents[agent].call(`${base}/api/primes?count=${count}`);
    const paid = r.exchanges.find((x) => x.paymentResponse);
    push({
      actor: `agent ${agent}`,
      kind: r.ok ? 'call-ok' : 'call-failed',
      text: r.ok ? `GET /api/primes?count=${count}: ${r.exchanges.map((x) => x.status).join(' → ')}` : `GET /api/primes?count=${count} failed: ${r.error ?? ''}`,
      tx: paid?.paymentResponse?.transaction || undefined,
      exchanges: r.exchanges,
    });
    if (r.channelId) await readOne(r.channelId);
    return r;
  }

  async function claim(): Promise<LogEntry> {
    const out = await api!.claimBatch();
    if (!out) return push({ actor: 'demo', kind: 'claim-none', text: 'claim batch: nothing outstanding, no transaction sent' });
    await refreshOnchain();
    return push({ actor: 'demo', kind: out.settle.success ? 'claim-ok' : 'claim-failed', text: out.settle.success ? `claim batch settled: ${out.rows} row(s)` : `claim batch failed: ${out.settle.errorReason ?? ''} ${out.settle.errorMessage ?? ''}`, tx: out.settle.transaction || undefined });
  }

  async function refund(agent: AgentName): Promise<CallResult> {
    const cid = agents[agent].channelIdFor(requirements);
    const req = agents[agent].lastRequirements.get(cid);
    if (!req) {
      const r: CallResult = { ok: false, status: 0, body: null, exchanges: [], error: `agent ${agent} has no channel yet` };
      push({ actor: `agent ${agent}`, kind: 'refund-failed', text: r.error! });
      return r;
    }
    const r = await agents[agent].refund(`${base}/api/refund`, req);
    push({ actor: `agent ${agent}`, kind: r.ok ? 'refund-ok' : 'refund-failed', text: r.ok ? `POST /api/refund: ${r.exchanges.map((x) => x.status).join(' → ')}` : `refund failed: ${r.error ?? ''} ${JSON.stringify(r.body)}`, tx: r.exchanges[0]?.paymentResponse?.transaction || undefined, exchanges: r.exchanges });
    await readOne(cid);
    return r;
  }

  function channels(): ChannelView[] {
    const out: ChannelView[] = [];
    for (const name of ['A', 'B'] as const) {
      const ag = agents[name];
      const cid = ag.channelIdFor(requirements);
      const rec = api!.vm.channels.get(cid);
      const oc = onchain.get(cid);
      const client = ag.opts.client.charged.get(cid);
      if (!rec && !oc && client === undefined) continue;
      out.push({
        agent: name,
        channelId: cid,
        payer: ag.opts.payer.publicKey(),
        serverCharged: rec ? rec.charged.toString() : null,
        signedMax: rec ? rec.signedMax.toString() : null,
        clientCharged: client === undefined ? null : client.toString(),
        onchain: oc?.c ? { balance: oc.c.balance.toString(), totalClaimed: oc.c.totalClaimed.toString(), refundNonce: oc.c.refundNonce.toString(), withdrawRequestedAt: oc.c.withdrawRequestedAt.toString() } : null,
        onchainLedger: oc?.ledger ?? null,
        onchainReadAt: oc?.at ?? null,
      });
    }
    return out;
  }

  const keys: Record<string, string> = {
    facilitator: F.publicKey(),
    receiver: R.publicKey(),
    receiverAuthorizer: RA.publicKey(),
    payerA: k.payerA!.publicKey(),
    voucherSignerA: k.signerA!.publicKey(),
    payerB: k.payerB!.publicKey(),
    voucherSignerB: k.signerB!.publicKey(),
  };

  function state(): Record<string, unknown> {
    return {
      mode: 'live-local-testnet',
      network: TESTNET.network,
      rpc: TESTNET.rpcUrl,
      contractId,
      contractSource,
      token,
      requirements,
      pricing: { ceiling: PRICE_CEILING.toString(), perPrime: PER_PRIME.toString(), deposit: DEPOSIT.toString() },
      keys,
      latestLedger,
      busy,
      channels: channels(),
      log: log.slice(-200),
      wire,
      explorerTx: EXPLORER_TX,
    };
  }

  const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
  const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = req.headers.origin;
    if (origin && LOCAL_ORIGIN.test(origin)) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-headers', `content-type, ${HEADER.signature}`);
      res.setHeader('access-control-expose-headers', `${HEADER.required}, ${HEADER.response}`);
      res.setHeader('vary', 'origin');
    }
    // Local-only guards (audit: a web page open in the operator's browser could fire a
    // simple cross-origin POST at 127.0.0.1 and spend testnet XLM from the demo accounts).
    // 1) Host must be loopback (blocks DNS rebinding). 2) A browser always sends Origin on a
    // cross-origin POST; refuse any that is not a local web app. 3) /demo/* and /facilitator/*
    // writes must be application/json, which forces a CORS preflight in browsers.
    if (!LOOPBACK_HOST.test(req.headers.host ?? '')) return sendJson(res, 403, { error: 'host not allowed: this demo answers on 127.0.0.1 / localhost only' });
    const writes = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    if (writes && origin !== undefined && !LOCAL_ORIGIN.test(origin)) return sendJson(res, 403, { error: `origin ${origin.slice(0, 80)} not allowed: state-changing routes accept local web apps only` });
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (writes && /^\/(demo|facilitator)\//.test(req.url ?? '') && !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
      return sendJson(res, 415, { error: 'content-type must be application/json' });
    }
    const url = new URL(req.url ?? '/', base);
    try {
      if (await facRoutes(req, res, url.pathname)) return;
      if (await api!.handle(req, res, url)) return;
      if (url.pathname === '/demo/state' && req.method === 'GET') return sendJson(res, 200, state());
      if (url.pathname.startsWith('/demo/') && req.method === 'POST') {
        if (busy) return sendJson(res, 409, { error: 'busy: one testnet action at a time' });
        busy = true;
        try {
          const body = (await readJson(req)) as { agent?: string; count?: number };
          const agent: AgentName = body.agent === 'B' ? 'B' : 'A';
          if (url.pathname === '/demo/call') {
            const count = Number(body.count ?? 25);
            if (!Number.isInteger(count) || count < 1 || count > 100) return sendJson(res, 400, { error: 'count must be 1..100' });
            await call(agent, count);
          } else if (url.pathname === '/demo/claim') await claim();
          else if (url.pathname === '/demo/refund') await refund(agent);
          else if (url.pathname === '/demo/refresh') await refreshOnchain();
          else return sendJson(res, 404, { error: 'unknown demo route' });
          return sendJson(res, 200, state());
        } finally {
          busy = false;
        }
      }
      if (url.pathname === '/' && req.method === 'GET') {
        return sendJson(res, 200, { what: 'x402-batch-settlement local testnet demo (DEMO-ONLY, TESTNET ONLY)', routes: ['/api/primes?count=N', '/api/refund', '/facilitator/supported', '/demo/state'] });
      }
      sendJson(res, 404, { error: 'not found' });
    } catch (e) {
      say(`error: ${(e as Error).message}`);
      if (!res.headersSent) sendJson(res, 500, { error: (e as Error).message.slice(0, 500) });
    }
  }

  latestLedger = await chain.latestLedger();
  push({ actor: 'demo', kind: 'ready', text: `ready on ${base}; contract ${contractId} (${contractSource}); latest testnet ledger ${latestLedger}`, ledger: latestLedger });
  return {
    base,
    contractId,
    contractSource,
    token,
    requirements,
    keys,
    log,
    wire,
    call,
    claim,
    refund,
    refreshOnchain,
    state,
    close: () => new Promise<void>((r) => httpServer.close(() => r())),
  };
}

export { stroopsToXlm, say };

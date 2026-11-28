// SPDX-License-Identifier: Apache-2.0
// Thin testnet helpers. Testnet only: TESTNET is the only network constant
// in this package, and sendAndWait refuses any other passphrase.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { setDefaultAutoSelectFamily, setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  Keypair,
  Networks,
  TransactionBuilder,
  rpc,
  xdr,
  type Transaction,
  type FeeBumpTransaction,
} from '@stellar/stellar-sdk';

export const TESTNET = {
  rpcUrl: 'https://soroban-testnet.stellar.org',
  passphrase: Networks.TESTNET,
  friendbot: 'https://friendbot.stellar.org',
  network: 'stellar:testnet',
} as const;

/**
 * Retries connection-level fetch failures (DNS, ETIMEDOUT, ENETUNREACH) with
 * backoff. HTTP error statuses are returned unchanged. Resending a signed
 * transaction is safe: the same hash comes back as DUPLICATE or is found by
 * getTransaction.
 */
export function installFetchRetry(attempts = 6): void {
  // Node's default is to give each address 250 ms to connect, which fails every
  // attempt on a loaded host or a slow link (audit finding: ETIMEDOUT on the first
  // friendbot call in 3 of 3 tries). Scripts also set the same flag through
  // NODE_OPTIONS because undici reads it at startup; this call covers the SDK's
  // own http client and direct invocations without the flag.
  setDefaultAutoSelectFamily(true);
  setDefaultAutoSelectFamilyAttemptTimeout(15_000);
  const g = globalThis as { fetch: typeof fetch; __sikRetry?: boolean };
  if (g.__sikRetry) return;
  const orig = g.fetch.bind(globalThis);
  g.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        // A stalled remote connection would otherwise wait for undici's 300 s header
        // timeout (seen in the audit-fix run: one top-up deposit took 366 s and failed).
        // Give each remote attempt 60 s and retry; the local demo server is exempt
        // because a deposit settle legitimately runs for minutes on a slow link.
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
        const local = /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url);
        const withTimeout = !local && !init?.signal ? { ...init, signal: AbortSignal.timeout(60_000) } : init;
        return await orig(input, withTimeout);
      } catch (e) {
        last = e;
        await sleep(1500 * (i + 1));
      }
    }
    throw last;
  }) as typeof fetch;
  g.__sikRetry = true;
}

/** Keeps public RPC use at or below 2 requests per second. */
export async function pace(): Promise<void> {
  await sleep(550);
}

export function server(): rpc.Server {
  return new rpc.Server(TESTNET.rpcUrl);
}

export async function friendbot(pub: string): Promise<void> {
  // Reuse an account funded by an earlier run (keys persist in .cache/): no
  // friendbot call, so a restart works even when friendbot is slow or rate limited.
  try {
    await server().getAccount(pub);
    await pace();
    return;
  } catch {
    /* not on chain yet: fund it */
  }
  const r = await fetch(`${TESTNET.friendbot}?addr=${encodeURIComponent(pub)}`);
  if (!r.ok) {
    const body = await r.text();
    if (!body.includes('createAccountAlreadyExist') && !body.includes('already funded')) throw new Error(`friendbot ${r.status}: ${body.slice(0, 200)}`);
  }
  await pace();
  // RPC can lag friendbot by a few ledgers; wait until the account is visible.
  const s = server();
  for (let i = 0; i < 30; i++) {
    try {
      await s.getAccount(pub);
      await pace();
      return;
    } catch {
      await sleep(2000);
    }
  }
  throw new Error(`account ${pub} not visible on RPC after friendbot`);
}

/** Throwaway testnet keys kept in the gitignored .cache/ directory. */
export function loadOrCreateKeys(path: string, names: readonly string[]): Record<string, Keypair> {
  let stored: Record<string, string> = {};
  if (existsSync(path)) stored = JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>;
  const out: Record<string, Keypair> = {};
  for (const n of names) {
    const s = stored[n] ?? Keypair.random().secret();
    stored[n] = s;
    out[n] = Keypair.fromSecret(s);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ _note: 'TESTNET THROWAWAY KEYS. Never commit. Never use on mainnet.', ...stored }, null, 2), { mode: 0o600 });
  return out;
}

export interface Landed {
  hash: string;
  ledger: number;
  status: string;
  returnValue?: xdr.ScVal;
  resultXdr?: string;
}

export async function sendAndWait(s: rpc.Server, tx: Transaction | FeeBumpTransaction): Promise<Landed> {
  if (tx.networkPassphrase !== TESTNET.passphrase) throw new Error('refusing to send outside testnet');
  const sent = await s.sendTransaction(tx);
  await pace();
  if (sent.status === 'ERROR') {
    return { hash: sent.hash, ledger: sent.latestLedger, status: 'ERROR', resultXdr: sent.errorResult?.toXdr('base64') };
  }
  for (let i = 0; i < 60; i++) {
    const got = await s.getTransaction(sent.hash);
    await pace();
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { hash: sent.hash, ledger: got.ledger, status: 'SUCCESS', returnValue: got.returnValue, resultXdr: got.resultXdr.toXdr('base64') };
    }
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) {
      return { hash: sent.hash, ledger: got.ledger, status: 'FAILED', resultXdr: got.resultXdr.toXdr('base64') };
    }
    await sleep(1000);
  }
  throw new Error(`timeout waiting for ${sent.hash}`);
}

/** Simulate, assemble, sign with the source keypair, send, wait. */
export async function invoke(
  s: rpc.Server,
  source: Keypair,
  op: xdr.Operation,
  extraSigners: Keypair[] = [],
): Promise<Landed & { sim: rpc.Api.SimulateTransactionSuccessResponse }> {
  const acct = await s.getAccount(source.publicKey());
  await pace();
  const tx = new TransactionBuilder(acct, { fee: '1000000', networkPassphrase: TESTNET.passphrase })
    .addOperation(op)
    .setTimeout(120)
    .build();
  const sim = await s.simulateTransaction(tx);
  await pace();
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`simulation failed: ${'error' in sim ? sim.error : 'unknown'}`);
  }
  const ready = rpc.assembleTransaction(tx, sim).build();
  ready.sign(source, ...extraSigners);
  const landed = await sendAndWait(s, ready);
  if (landed.status !== 'SUCCESS') throw new Error(`tx ${landed.hash} ${landed.status}: ${landed.resultXdr ?? ''}`);
  return { ...landed, sim };
}

/** Read-only call through simulation; never sent. */
export async function view(s: rpc.Server, sourcePub: string, op: xdr.Operation): Promise<xdr.ScVal> {
  const acct = await s.getAccount(sourcePub);
  await pace();
  const tx = new TransactionBuilder(acct, { fee: '100', networkPassphrase: TESTNET.passphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const sim = await s.simulateTransaction(tx);
  await pace();
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
    throw new Error(`view failed: ${'error' in sim ? sim.error : 'no result'}`);
  }
  return sim.result.retval;
}

export function simCost(sim: rpc.Api.SimulateTransactionSuccessResponse): Record<string, string | number> {
  const r = sim.transactionData.build().resources;
  return {
    instructions: r.instructions,
    diskReadBytes: r.diskReadBytes,
    writeBytes: r.writeBytes,
    readOnlyEntries: r.footprint.readOnly.length,
    readWriteEntries: r.footprint.readWrite.length,
    minResourceFee: sim.minResourceFee,
  };
}

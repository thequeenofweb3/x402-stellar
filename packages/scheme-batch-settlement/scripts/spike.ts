// SPDX-License-Identifier: Apache-2.0
// XBS-002 spike (brief ticket SLC-p090-01): how far out can a Soroban
// address-credential auth entry set `signatureExpirationLedger`?
//
// Testnet only, throwaway friendbot keys in .cache/. Writes
// fixtures/batch-settlement/testnet/spike-auth-expiry.json (no secrets).
//
//   node scripts/spike.ts
import { writeFileSync, mkdirSync } from 'node:fs';
import {
  Address,
  Asset,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  xdr,
  type Keypair,
} from '@stellar/stellar-sdk';
import { TESTNET, friendbot, installFetchRetry, loadOrCreateKeys, pace, sendAndWait, server } from '../src/rpc.ts';

installFetchRetry();

const OUT = new URL('../../../fixtures/batch-settlement/testnet/spike-auth-expiry.json', import.meta.url);
const KEYS = new URL('../../../.cache/batch-settlement/spike-keys.json', import.meta.url).pathname;

/** Depth-first search of an XDR wire object for the first value under `key`. */
function findKey(o: unknown, key: string): unknown {
  if (o === null || typeof o !== 'object') return undefined;
  const rec = o as Record<string, unknown>;
  if (key in rec) return rec[key];
  for (const v of Object.values(rec)) {
    const f = findKey(v, key);
    if (f !== undefined) return f;
  }
  return undefined;
}

async function configSetting(s: rpc.Server, id: xdr.ConfigSettingId): Promise<unknown> {
  const key = xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: id }));
  const r = await s.getLedgerEntries(key);
  await pace();
  const e = r.entries[0];
  if (!e) throw new Error('config setting not found');
  return { wire: e.val.toXdrObject(), lastModified: e.lastModifiedLedgerSeq };
}

function json(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? Buffer.from(x).toString('hex') : x), 2);
}

async function recordAuth(s: rpc.Server, payer: Keypair, src: Keypair, sac: string) {
  const acct = await s.getAccount(src.publicKey());
  await pace();
  const op = Operation.invokeContractFunction({
    contract: sac,
    function: 'transfer',
    args: [new Address(payer.publicKey()).toScVal(), new Address(src.publicKey()).toScVal(), nativeToScVal(1n, { type: 'i128' })],
  });
  const tx = new TransactionBuilder(acct, { fee: '1000000', networkPassphrase: TESTNET.passphrase }).addOperation(op).setTimeout(120).build();
  const sim = await s.simulateTransaction(tx, undefined, 'record');
  await pace();
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result || sim.result.auth.length !== 1) throw new Error('record simulation failed');
  const entry = sim.result.auth[0]!;
  const func = (tx.operations[0] as Operation.InvokeHostFunction).func;
  return { entry, func };
}

async function buildWithAuth(s: rpc.Server, src: Keypair, func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]) {
  const acct = await s.getAccount(src.publicKey());
  await pace();
  return new TransactionBuilder(acct, { fee: '1000000', networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setTimeout(120)
    .build();
}

function cloneEntry(e: xdr.SorobanAuthorizationEntry): xdr.SorobanAuthorizationEntry {
  return xdr.SorobanAuthorizationEntry.fromXdr(e.toXdr());
}

async function main(): Promise<void> {
  const s = server();
  const keys = loadOrCreateKeys(KEYS, ['payer', 'source']);
  const payer = keys.payer!;
  const src = keys.source!;
  await friendbot(payer.publicKey());
  await friendbot(src.publicKey());
  const sac = Asset.native().contractId(TESTNET.passphrase);

  const latest0 = await s.getLatestLedger();
  await pace();
  const archival = await configSetting(s, xdr.ConfigSettingId.configSettingStateArchival);
  const maxEntryTtl = Number(findKey(archival, 'maxEntryTtl'));
  const ledgerCost = await configSetting(s, xdr.ConfigSettingId.configSettingContractLedgerCostV0);
  const compute = await configSetting(s, xdr.ConfigSettingId.configSettingContractComputeV0);
  if (!Number.isInteger(maxEntryTtl) || maxEntryTtl <= 0) throw new Error('could not read maxEntryTtl');
  console.log(`protocol ${latest0.protocolVersion}, latest ledger ${latest0.sequence}, maxEntryTtl ${maxEntryTtl}`);

  // 1. Simulation (enforce mode) at offsets around the expected ceiling.
  const { entry, func } = await recordAuth(s, payer, src, sac);
  const sims: Array<Record<string, unknown>> = [];
  for (const delta of [-3, -2, -1, 0, 1, 2, 100]) {
    const L = (await s.getLatestLedger()).sequence;
    await pace();
    const exp = L + maxEntryTtl + delta;
    const signed = await authorizeEntry(cloneEntry(entry), payer, exp, TESTNET.passphrase);
    const tx = await buildWithAuth(s, src, func, [signed]);
    const sim = await s.simulateTransaction(tx, undefined, 'enforce');
    await pace();
    const ok = rpc.Api.isSimulationSuccess(sim);
    const row = {
      latestLedgerBeforeSigning: L,
      simLatestLedger: sim.latestLedger,
      signatureExpirationLedger: exp,
      expMinusSimLatest: exp - sim.latestLedger,
      ok,
      error: ok ? undefined : String('error' in sim ? sim.error : '').slice(0, 400),
    };
    console.log(json(row));
    sims.push(row);
  }
  const accepted = sims.filter((r) => r.ok).map((r) => r.expMinusSimLatest as number);
  const rejected = sims.filter((r) => !r.ok).map((r) => r.expMinusSimLatest as number);
  const maxAcceptedOffset = Math.max(...accepted);
  const minRejectedOffset = Math.min(...rejected);

  // 2. Real submission at the largest accepted offset.
  const fresh = await recordAuth(s, payer, src, sac);
  const L1 = (await s.getLatestLedger()).sequence;
  await pace();
  const expOk = L1 + maxAcceptedOffset;
  const signedOk = await authorizeEntry(cloneEntry(fresh.entry), payer, expOk, TESTNET.passphrase);
  const txOk = await buildWithAuth(s, src, fresh.func, [signedOk]);
  const simOk = await s.simulateTransaction(txOk, undefined, 'enforce');
  await pace();
  if (!rpc.Api.isSimulationSuccess(simOk)) throw new Error(`enforce sim failed at accepted offset: ${'error' in simOk ? simOk.error : ''}`);
  const readyOk = rpc.assembleTransaction(txOk, simOk).build();
  readyOk.sign(src);
  const landedOk = await sendAndWait(s, readyOk);
  console.log('submit at max accepted offset:', landedOk.status, landedOk.hash, landedOk.ledger);

  // 3. Real submission with an expiration past the ceiling, reusing resources
  //    from a valid simulation of the same nonce (the simulator refuses it).
  const third = await recordAuth(s, payer, src, sac);
  const L2 = (await s.getLatestLedger()).sequence;
  await pace();
  const validSigned = await authorizeEntry(cloneEntry(third.entry), payer, L2 + 20, TESTNET.passphrase);
  const simValid = await s.simulateTransaction(await buildWithAuth(s, src, third.func, [validSigned]), undefined, 'enforce');
  await pace();
  if (!rpc.Api.isSimulationSuccess(simValid)) throw new Error('valid sim failed');
  const expLate = L2 + maxEntryTtl + 20;
  const lateSigned = await authorizeEntry(cloneEntry(third.entry), payer, expLate, TESTNET.passphrase);
  const txLate = await buildWithAuth(s, src, third.func, [lateSigned]);
  const readyLate = rpc.assembleTransaction(txLate, simValid).build();
  readyLate.sign(src);
  const landedLate = await sendAndWait(s, readyLate);
  console.log('submit past the ceiling:', landedLate.status, landedLate.hash, landedLate.ledger);

  const out = {
    provenance: {
      script: 'scripts/spike.ts',
      rpc: TESTNET.rpcUrl,
      network: TESTNET.network,
      capturedAt: new Date().toISOString(),
      protocolVersion: latest0.protocolVersion,
      latestLedgerAtStart: latest0.sequence,
      note: 'Testnet throwaway keys; public keys only. Native XLM SAC transfer of 1 stroop used as the auth-requiring call.',
    },
    networkSettings: {
      maxEntryTtl,
      stateArchival: archival,
      contractLedgerCostV0: ledgerCost,
      contractComputeV0: compute,
    },
    payer: payer.publicKey(),
    txSource: src.publicKey(),
    sac,
    simulation: { rows: sims, maxAcceptedOffset, minRejectedOffset },
    submissionAtMaxAcceptedOffset: { signatureExpirationLedger: expOk, latestLedgerAtSigning: L1, ...landedOk, returnValue: undefined },
    submissionPastCeiling: {
      signatureExpirationLedger: expLate,
      latestLedgerAtSigning: L2,
      ...landedLate,
      returnValue: undefined,
      resultDecoded: landedLate.resultXdr ? xdr.TransactionResult.fromXdr(landedLate.resultXdr, 'base64').toXdrObject() : undefined,
    },
  };
  mkdirSync(new URL('.', OUT), { recursive: true });
  writeFileSync(OUT, json(out) + '\n');
  console.log(`wrote ${OUT.pathname}`);
}

await main();

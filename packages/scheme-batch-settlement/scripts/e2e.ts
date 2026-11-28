// SPDX-License-Identifier: Apache-2.0
// XBS-008 testnet e2e. Deploys the DEMO-ONLY channel contract, then runs the
// draft binding end to end with throwaway friendbot keys (stored in .cache/):
// deposit -> vouchers with dynamic pricing -> one claim batch over two
// channels -> claim replay (no-op) -> cooperative refund -> timed withdrawal
// with a claim inside the delay -> post-withdrawal claim refused. Also
// simulates claim batches of 1..K rows to measure per-row cost.
//
//   stellar contract build   # or: bash scripts/build-wasm.sh
//   node scripts/e2e.ts [--batch K]
//
// Writes fixtures/batch-settlement/testnet/e2e-run.json (public keys and tx hashes only).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Address, Asset, Operation, TransactionBuilder, rpc, scValToNative, xdr, type Keypair } from '@stellar/stellar-sdk';
import { RpcChain } from '../src/chain.ts';
import { BatchSettlementClient, makeConfig, signVoucher } from '../src/client.ts';
import {
  bytesScVal,
  channelId,
  claimMessage,
  claimRowScVal,
  configScVal,
  hex32,
  i128ScVal,
  networkIdFromPassphrase,
  refundMessage,
  signHex,
  u64ScVal,
  voucherMessage,
  type ChannelConfig,
  type Domain,
} from '../src/encoding.ts';
import { StellarBatchSettlementFacilitator } from '../src/facilitator.ts';
import { VoucherManager } from '../src/server.ts';
import type { ClientPayload, PaymentPayload, PaymentRequirements, RefundSettlePayload, SettlePayload } from '../src/types.ts';
import { TESTNET, friendbot, installFetchRetry, invoke, loadOrCreateKeys, pace, server, simCost, view } from '../src/rpc.ts';

installFetchRetry();

const WASM = new URL('../../../channel/target/wasm32v1-none/release/sik_x402_batch_settlement_channel.wasm', import.meta.url);
const OUT = new URL('../../../fixtures/batch-settlement/testnet/e2e-run.json', import.meta.url);
const KEYS = new URL('../../../.cache/batch-settlement/e2e-keys.json', import.meta.url).pathname;
const WITHDRAW_DELAY = 120; // testnet deployment allows >= 10 s; x402 conformance range is 900..2592000
const PRICE = 1_000_000n; // 0.1 XLM per request ceiling
const batchArg = process.argv.indexOf('--batch');
const BATCH_K = batchArg > 0 ? Number(process.argv[batchArg + 1]) : 6;

const log: Array<Record<string, unknown>> = [];
function step(name: string, data: Record<string, unknown> = {}): void {
  const row = { step: name, at: new Date().toISOString(), ...data };
  log.push(row);
  console.log(JSON.stringify(row, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}
function must(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`e2e assertion failed: ${msg}`);
}

const s = server();

async function deploy(f: Keypair): Promise<{ contractId: string; wasmHash: string; uploadTx: string; createTx: string }> {
  const wasm = readFileSync(WASM);
  const up = await invoke(s, f, Operation.uploadContractWasm({ wasm }));
  const wasmHash = Buffer.from(scValToNative(up.returnValue!) as Uint8Array);
  const cr = await invoke(
    s,
    f,
    Operation.createCustomContract({
      address: new Address(f.publicKey()),
      wasmHash,
      salt: randomBytes(32),
      constructorArgs: [u64ScVal(10), u64ScVal(2_592_000)],
    }),
  );
  const contractId = Address.fromScVal(cr.returnValue!).toString();
  return { contractId, wasmHash: wasmHash.toString('hex'), uploadTx: up.hash, createTx: cr.hash };
}

async function xlmBalance(pub: string, who: string): Promise<bigint> {
  const op = Operation.invokeContractFunction({ contract: Asset.native().contractId(TESTNET.passphrase), function: 'balance', args: [new Address(who).toScVal()] });
  return scValToNative(await view(s, pub, op)) as bigint;
}

async function simulateCost(src: Keypair, op: xdr.Operation) {
  const acct = await s.getAccount(src.publicKey());
  await pace();
  const tx = new TransactionBuilder(acct, { fee: '100', networkPassphrase: TESTNET.passphrase }).addOperation(op).setTimeout(60).build();
  const sim = await s.simulateTransaction(tx);
  await pace();
  if (!rpc.Api.isSimulationSuccess(sim)) return { ok: false, error: String('error' in sim ? sim.error : '').slice(0, 300) };
  return { ok: true, ...simCost(sim) };
}

async function main(): Promise<void> {
  const k = loadOrCreateKeys(KEYS, ['facilitator', 'payer', 'payer2', 'receiver', 'voucherSigner', 'receiverAuthorizer']);
  const F = k.facilitator!, P1 = k.payer!, P2 = k.payer2!, R = k.receiver!, VS = k.voucherSigner!, RA = k.receiverAuthorizer!;
  for (const kp of [F, P1, P2, R]) await friendbot(kp.publicKey());
  step('funded', { facilitator: F.publicKey(), payer: P1.publicKey(), payer2: P2.publicKey(), receiver: R.publicKey(), voucherSigner: VS.publicKey(), receiverAuthorizer: RA.publicKey() });

  const dep = await deploy(F);
  step('deployed', dep);
  const token = Asset.native().contractId(TESTNET.passphrase);
  const domain: Domain = { networkId: networkIdFromPassphrase(TESTNET.passphrase), contractId: dep.contractId };
  const chain = new RpcChain(s, F, dep.contractId);
  const fac = new StellarBatchSettlementFacilitator({ network: TESTNET.network, networkPassphrase: TESTNET.passphrase, domain, minWithdrawDelay: 10 }, chain);
  const client = new BatchSettlementClient({ domain, networkPassphrase: TESTNET.passphrase, allowedContracts: [dep.contractId], maxDeposit: 100_000_000n });
  const vm = new VoucherManager();
  const req: PaymentRequirements = {
    scheme: 'batch-settlement',
    network: TESTNET.network,
    amount: PRICE.toString(),
    asset: token,
    payTo: R.publicKey(),
    maxTimeoutSeconds: 120,
    extra: { channelContract: dep.contractId, receiverAuthorizer: RA.publicKey(), withdrawDelay: WITHDRAW_DELAY, areFeesSponsored: true },
  };
  const wrap = <P>(payload: P): PaymentPayload<P> => ({ x402Version: 2, accepted: req, payload });
  const cfgA = makeConfig(req, P1.publicKey(), VS.publicKey(), randomBytes(32).toString('hex'));
  const cfgB = makeConfig(req, P2.publicKey(), VS.publicKey(), randomBytes(32).toString('hex'));
  const cidA = channelId(cfgA, domain);
  const cidB = channelId(cfgB, domain);

  // Byte-layout parity with the deployed contract.
  const onId = Buffer.from(scValToNative(await view(s, F.publicKey(), Operation.invokeContractFunction({ contract: dep.contractId, function: 'channel_id', args: [configScVal(cfgA)] }))) as Uint8Array).toString('hex');
  const onMsg = Buffer.from(scValToNative(await view(s, F.publicKey(), Operation.invokeContractFunction({ contract: dep.contractId, function: 'voucher_message', args: [bytesScVal(hex32(cidA, 'c')), i128ScVal(123n)] }))) as Uint8Array);
  must(onId === cidA, 'channel_id parity');
  must(onMsg.equals(voucherMessage(cidA, 123n, domain)), 'voucher_message parity');
  step('parity', { channelIdMatches: true, voucherMessageMatches: true });

  // One paid request through the full server path.
  async function paid(payload: ClientPayload, actual: bigint, cid: string, settleDeposit: boolean): Promise<void> {
    const v = await fac.verify(wrap(payload), req);
    must(v.isValid, `verify ${payload.type}: ${v.invalidReason}`);
    const pre = vm.precheck(payload, req, v.extra!);
    must(pre.ok, `precheck: ${pre.ok ? '' : pre.reason}`);
    let state = v.extra!;
    let tx = '';
    if (settleDeposit) {
      const st = await fac.settle(wrap<SettlePayload>(payload as SettlePayload), req);
      must(st.success, `deposit settle: ${st.errorReason} ${st.errorMessage ?? ''}`);
      state = st.extra!.channelState!;
      tx = st.transaction;
    }
    const res = vm.commit(payload, req, actual, state);
    must(client.applyResponse(req, cid, res), 'client apply');
    step(`paid:${payload.type}`, { channel: cid.slice(0, 12), max: payload.voucher.maxClaimableAmount, actual, chargedCumulative: res.extra?.channelState?.chargedCumulativeAmount, tx });
  }

  // Channel A: deposit 5 XLM + 4 vouchers (dynamic pricing). Channel B: deposit 3 XLM + 1 voucher.
  await paid(await client.buildDeposit(req, cfgA, P1, VS, 50_000_000n, await chain.latestLedger()), PRICE, cidA, true);
  for (const actual of [PRICE, 400_000n, PRICE, 250_000n]) await paid(client.buildVoucher(req, cfgA, VS), actual, cidA, false);
  await paid(await client.buildDeposit(req, cfgB, P2, VS, 30_000_000n, await chain.latestLedger()), 700_000n, cidB, true);
  await paid(client.buildVoucher(req, cfgB, VS), PRICE, cidB, false);

  // One claim batch over both channels: one transfer to the shared receiver.
  const rBefore = await xlmBalance(F.publicKey(), R.publicKey());
  const batch = vm.claimPayload(RA, domain);
  must(batch && batch.claims.length === 2, 'two claim rows');
  const claimed = await fac.settle(wrap<SettlePayload>(batch), req);
  must(claimed.success, `claim: ${claimed.errorReason}`);
  const rAfter = await xlmBalance(F.publicKey(), R.publicKey());
  const expected = (vm.charged(cidA) ?? 0n) + (vm.charged(cidB) ?? 0n);
  must(BigInt(claimed.amount!) === expected && rAfter - rBefore === expected, 'claim paid the actual charges');
  for (const c of batch.claims) vm.markClaimed(c.voucher.channelId, BigInt(c.totalClaimed));
  step('claim', { rows: 2, paid: claimed.amount, receiverDelta: rAfter - rBefore, tx: claimed.transaction, signedCeilings: batch.claims.map((c) => c.voucher.maxClaimableAmount) });

  // Replay of the same batch: valid signatures, but at or below totalClaimed -> no-op.
  const replay = await fac.settle(wrap<SettlePayload>(batch), req);
  must(replay.success && replay.amount === '0', 'replay is a no-op');
  step('claim-replay', { paid: replay.amount, tx: replay.transaction });

  // Cooperative refund on B (fully claimed): zero-charge voucher + receiver-authorizer consent.
  const refundReq = client.buildRefund(req, cfgB, VS);
  const rv = await fac.verify(wrap<ClientPayload>(refundReq), req);
  must(rv.isValid, `refund verify: ${rv.invalidReason}`);
  const unclaimedB = BigInt(rv.extra!.balance) - BigInt(rv.extra!.totalClaimed);
  const nonce = BigInt(rv.extra!.refundNonce);
  const refundSettle: RefundSettlePayload = {
    type: 'refund',
    channelConfig: cfgB,
    voucher: refundReq.voucher,
    amount: unclaimedB.toString(),
    refundNonce: nonce.toString(),
    refundAuthorizerSignature: signHex(RA, refundMessage(cidB, nonce, unclaimedB, domain)),
  };
  const p2Before = await xlmBalance(F.publicKey(), P2.publicKey());
  const refunded = await fac.settle(wrap<SettlePayload>(refundSettle), req);
  must(refunded.success && BigInt(refunded.amount!) === unclaimedB, `refund: ${refunded.errorReason}`);
  const p2After = await xlmBalance(F.publicKey(), P2.publicKey());
  must(p2After - p2Before === unclaimedB, 'payer2 got the refund');
  step('refund', { amount: refunded.amount, refundNonceAfter: refunded.extra?.channelState?.refundNonce, tx: refunded.transaction });

  // Timed withdrawal on A, with the server claiming inside the delay.
  await paid(client.buildVoucher(req, cfgA, VS), 600_000n, cidA, false);
  const init = await chain.invokeAsPayer(P1, 'initiate_withdraw', [bytesScVal(hex32(cidA, 'c'))]);
  step('initiate-withdraw', { tx: init.hash, ledger: init.ledger });
  const early = await fac.settle(wrap<SettlePayload>({ type: 'finalizeWithdraw', channelId: cidA }), req);
  must(!early.success, 'finalize before delay must fail');
  step('finalize-too-early', { success: early.success, errorReason: early.errorReason });
  const inDelay = vm.claimPayload(RA, domain);
  must(inDelay && inDelay.claims.length === 1, 'one outstanding row');
  const c2 = await fac.settle(wrap<SettlePayload>(inDelay), req);
  must(c2.success, `claim during delay: ${c2.errorReason}`);
  vm.markClaimed(cidA, BigInt(inDelay.claims[0]!.totalClaimed));
  step('claim-during-delay', { paid: c2.amount, tx: c2.transaction });
  await sleep((WITHDRAW_DELAY + 12) * 1000);
  const p1Before = await xlmBalance(F.publicKey(), P1.publicKey());
  const fin = await fac.settle(wrap<SettlePayload>({ type: 'finalizeWithdraw', channelId: cidA }), req);
  must(fin.success, `finalize: ${fin.errorReason}`);
  const p1After = await xlmBalance(F.publicKey(), P1.publicKey());
  must(p1After - p1Before === BigInt(fin.amount!), 'payer got the withdrawal');
  step('finalize-withdraw', { amount: fin.amount, channelState: fin.extra?.channelState, tx: fin.transaction });

  // Escrow drained: a newer voucher can no longer be claimed (expiry via depletion, not via ledger number).
  const late = signVoucher(VS, cidA, (vm.charged(cidA) ?? 0n) + PRICE, domain);
  const lateTotal = BigInt(late.maxClaimableAmount);
  const lateSig = signHex(RA, claimMessage([{ channelId: cidA, totalClaimed: lateTotal }], domain));
  const after = await fac.settle(wrap<SettlePayload>({ type: 'claim', claims: [{ voucher: late, totalClaimed: late.maxClaimableAmount }], claimAuthorizerSignature: lateSig }), req);
  must(!after.success, 'claim after withdrawal must fail');
  step('claim-after-withdraw', { success: after.success, errorReason: after.errorReason });

  // Batch-size measurement: K fresh channels, simulate claim with 1..K rows.
  const batchRows: Array<Record<string, unknown>> = [];
  if (BATCH_K > 0) {
    const rows: Array<{ cid: string; cfg: ChannelConfig }> = [];
    for (let i = 0; i < BATCH_K; i++) {
      const cfg = makeConfig(req, P1.publicKey(), VS.publicKey(), randomBytes(32).toString('hex'));
      const d = await client.buildDeposit(req, cfg, P1, VS, 2_000_000n, await chain.latestLedger());
      const st = await fac.settle(wrap<SettlePayload>(d), req);
      must(st.success, `batch deposit ${i}: ${st.errorReason}`);
      rows.push({ cid: channelId(cfg, domain), cfg });
    }
    for (let n = 1; n <= BATCH_K; n++) {
      const sel = rows.slice(0, n).map((r) => {
        const v = signVoucher(VS, r.cid, 1_000_000n, domain);
        return { channelId: r.cid, maxClaimableAmount: 1_000_000n, signature: v.signature, totalClaimed: 1_000_000n };
      });
      const sig = signHex(RA, claimMessage(sel, domain));
      const op = Operation.invokeContractFunction({ contract: dep.contractId, function: 'claim', args: [xdr.ScVal.scvVec(sel.map(claimRowScVal)), bytesScVal(Buffer.from(sig, 'hex'))] });
      const cost = await simulateCost(F, op);
      batchRows.push({ rows: n, ...cost });
      step('batch-sim', { rows: n, ...cost });
    }
  }

  const costs = chain.costs.map((c) => ({ fn: c.fn, ...simCost(c.sim) }));
  const out = {
    provenance: {
      script: 'scripts/e2e.ts',
      rpc: TESTNET.rpcUrl,
      network: TESTNET.network,
      capturedAt: new Date().toISOString(),
      protocolVersion: (await s.getLatestLedger()).protocolVersion,
      note: 'DEMO-ONLY contract, throwaway friendbot keys (public keys only here). Token: native XLM SAC.',
      withdrawDelaySeconds: WITHDRAW_DELAY,
    },
    contract: dep,
    token,
    channels: { A: cidA, B: cidB },
    steps: log,
    submittedCosts: costs,
    claimBatchSimulation: batchRows,
  };
  mkdirSync(new URL('.', OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n');
  console.log(`e2e OK; wrote ${OUT.pathname}`);
}

await main();

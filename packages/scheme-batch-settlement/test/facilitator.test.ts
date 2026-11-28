// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { channelId, claimMessage, refundMessage, signHex, verifyHex } from '../src/encoding.ts';
import { scI128 } from '../src/facilitator.ts';
import { E, type ClientPayload, type PaymentPayload, type SettlePayload } from '../src/types.ts';
import { CONTRACT, SALT, config, domain, onchain, payer, receiver, receiverAuthorizer, requirements, seed, setup, voucherSigner } from './helpers.ts';

const wrap = <P>(payload: P, req = requirements()): PaymentPayload<P> => ({ x402Version: 2, accepted: req, payload });

function voucherPayload(max?: bigint) {
  const { client } = setup();
  const req = requirements();
  const p = client.buildVoucher(req, config(req), voucherSigner);
  if (max !== undefined) {
    const cid = p.voucher.channelId;
    p.voucher = { channelId: cid, maxClaimableAmount: max.toString(), signature: signHex(voucherSigner, Buffer.from('x')) };
  }
  return p;
}

test('voucher on an open channel verifies and returns the channel snapshot', async () => {
  const { fac, chain, client } = setup();
  const req = requirements();
  const p = client.buildVoucher(req, config(req), voucherSigner);
  chain.channels.set(p.voucher.channelId, onchain(100_000n));
  const r = await fac.verify(wrap(p), req);
  assert.equal(r.isValid, true, r.invalidReason);
  assert.equal(r.payer, payer.publicKey());
  assert.equal(r.extra?.balance, '100000');
  assert.equal(p.voucher.maxClaimableAmount, '1000');
});

test('voucher signed by the wrong key is rejected', async () => {
  const { fac, chain, client } = setup();
  const req = requirements();
  const p = client.buildVoucher(req, config(req), seed(9));
  chain.channels.set(p.voucher.channelId, onchain(100_000n));
  assert.equal((await fac.verify(wrap(p), req)).invalidReason, E.voucherSignature);
});

test('tampered amount breaks the signature', async () => {
  const { fac, chain, client } = setup();
  const req = requirements();
  const p = client.buildVoucher(req, config(req), voucherSigner);
  chain.channels.set(p.voucher.channelId, onchain(100_000n));
  p.voucher.maxClaimableAmount = '2000';
  assert.equal((await fac.verify(wrap(p), req)).invalidReason, E.voucherSignature);
});

test('config must bind to requirements and to the channel id', async () => {
  const { fac } = setup();
  const req = requirements();
  const cases: Array<[Partial<ReturnType<typeof config>>, string]> = [
    [{ receiver: seed(8).publicKey() }, E.receiverMismatch],
    [{ token: CONTRACT }, E.tokenMismatch],
    [{ receiverAuthorizer: seed(8).publicKey() }, E.receiverAuthorizerMismatch],
    [{ withdrawDelay: 7200 }, E.withdrawDelayMismatch],
  ];
  for (const [over, reason] of cases) {
    const p = voucherPayload();
    p.channelConfig = { ...p.channelConfig, ...over };
    assert.equal((await fac.verify(wrap(p), req)).invalidReason, reason);
  }
  const p = voucherPayload();
  p.channelConfig = { ...p.channelConfig, salt: '00'.repeat(31) + '02' };
  assert.equal((await fac.verify(wrap(p), req)).invalidReason, E.channelIdMismatch);
});

test('requirements are checked: scheme, network, contract, withdraw delay range', async () => {
  const { fac } = setup();
  const p = voucherPayload();
  assert.equal((await fac.verify(wrap(p), requirements({ scheme: 'exact' }))).invalidReason, E.scheme);
  assert.equal((await fac.verify(wrap(p), requirements({ network: 'stellar:pubnet' }))).invalidReason, E.network);
  const r1 = requirements();
  r1.extra = { ...r1.extra, channelContract: seed(7).publicKey() };
  assert.equal((await fac.verify(wrap(p, r1), r1)).invalidReason, E.contractMismatch);
  const r2 = requirements();
  r2.extra = { ...r2.extra, withdrawDelay: 60 };
  assert.equal((await fac.verify(wrap(p, r2), r2)).invalidReason, E.withdrawDelayOutOfRange);
  const r3 = requirements({ amount: '-1' });
  assert.equal((await fac.verify(wrap(p, r3), r3)).invalidReason, E.payload);
});

test('cumulative floor and ceiling', async () => {
  const { fac, chain, client } = setup();
  const req = requirements();
  const cfg = config(req);
  const cid = channelId(cfg, domain);
  // Ceiling: above balance.
  chain.channels.set(cid, onchain(500n));
  assert.equal((await fac.verify(wrap(client.buildVoucher(req, cfg, voucherSigner)), req)).invalidReason, E.cumulativeExceedsBalance);
  // Floor: the voucher must reach totalClaimed + amount.
  chain.channels.set(cid, onchain(100_000n, 5_000n));
  client.charged.set(cid, 4_500n);
  assert.equal((await fac.verify(wrap(client.buildVoucher(req, cfg, voucherSigner)), req)).invalidReason, E.cumulativeBelowClaimed);
  client.charged.set(cid, 5_000n);
  assert.equal((await fac.verify(wrap(client.buildVoucher(req, cfg, voucherSigner)), req)).isValid, true);
  // Zero-price route cannot be paid with a voucher equal to totalClaimed.
  const free = requirements({ amount: '0' });
  assert.equal((await fac.verify(wrap(client.buildVoucher(free, cfg, voucherSigner), free), free)).invalidReason, E.cumulativeBelowClaimed);
  // Refund (zero-charge) may equal totalClaimed.
  assert.equal((await fac.verify(wrap(client.buildRefund(req, cfg, voucherSigner)), req)).isValid, true);
});

test('voucher for a missing channel is rejected', async () => {
  const { fac } = setup();
  assert.equal((await fac.verify(wrap(voucherPayload()), requirements())).invalidReason, E.channelNotFound);
});

test('deposit payload: valid, then tampered transaction and expiration', async () => {
  const { fac, chain, client } = setup();
  const req = requirements();
  const cfg = config(req);
  const p = await client.buildDeposit(req, cfg, payer, voucherSigner, 50_000n, chain.ledger);
  const ok = await fac.verify(wrap<ClientPayload>(p), req);
  assert.equal(ok.isValid, true, ok.invalidReason);
  // Amount in the payload differs from the amount in the transaction.
  const p2 = { ...p, deposit: { ...p.deposit, amount: '60000' } };
  assert.equal((await fac.verify(wrap<ClientPayload>(p2), req)).invalidReason, E.depositTransaction);
  // Auth entry signed for too many ledgers (client used a stale "latest").
  const p3 = await client.buildDeposit(req, cfg, payer, voucherSigner, 50_000n, chain.ledger + 500);
  assert.equal((await fac.verify(wrap<ClientPayload>(p3), req)).invalidReason, E.depositAuthExpiration);
  // Already expired.
  chain.ledger += 1_000;
  assert.equal((await fac.verify(wrap<ClientPayload>(p), req)).invalidReason, E.depositAuthExpiration);
  chain.ledger -= 1_000;
  // A different payer's config with this payer's auth: tree differs.
  const p4 = await client.buildDeposit(req, cfg, payer, voucherSigner, 50_000n, chain.ledger);
  const tx = TransactionBuilder.fromXDR(p4.deposit.transaction, Networks.TESTNET);
  assert.equal(tx.operations.length, 1);
  // Voucher above deposit + balance.
  const p5 = await client.buildDeposit(requirements({ amount: '60000' }), cfg, payer, voucherSigner, 50_000n, chain.ledger);
  const r5 = requirements({ amount: '60000' });
  assert.equal((await fac.verify(wrap<ClientPayload>(p5, r5), r5)).invalidReason, E.cumulativeExceedsBalance);
});

test('deposit settle re-verifies and submits', async () => {
  const { fac, chain, client } = setup();
  const req = requirements();
  const p = await client.buildDeposit(req, config(req), payer, voucherSigner, 50_000n, chain.ledger);
  const r = await fac.settle(wrap<SettlePayload>(p), req);
  assert.equal(r.success, true, r.errorReason);
  assert.equal(r.amount, '50000');
  assert.equal(chain.deposits, 1);
  const bad = { ...p, voucher: { ...p.voucher, signature: '00'.repeat(64) } };
  const r2 = await fac.settle(wrap<SettlePayload>(bad), req);
  assert.equal(r2.errorReason, E.voucherSignature);
  assert.equal(chain.deposits, 1);
});

test('client refuses contracts outside its allowlist and oversize deposits', async () => {
  const { client, chain } = setup();
  const r = requirements();
  r.extra = { ...r.extra, channelContract: seed(6).publicKey() };
  assert.throws(() => client.buildVoucher(r, config(), voucherSigner), /allowlist/);
  await assert.rejects(client.buildDeposit(requirements(), config(), payer, voucherSigner, 2_000_000n, chain.ledger), /local bounds/);
});

test('claim settle checks shapes and passes rows plus authorizer signature', async () => {
  const { fac, chain, client } = setup();
  const req = requirements();
  const v = client.buildVoucher(req, config(req), voucherSigner).voucher;
  const sig = signHex(receiverAuthorizer, claimMessage([{ channelId: v.channelId, totalClaimed: 800n }], domain));
  const r = await fac.settle(wrap<SettlePayload>({ type: 'claim', claims: [{ voucher: v, totalClaimed: '800' }], claimAuthorizerSignature: sig }), req);
  assert.equal(r.success, true, r.errorReason);
  assert.equal(chain.calls[0]?.fn, 'claim');
  assert.equal(chain.calls[0]?.args.length, 2);
  const over = await fac.settle(wrap<SettlePayload>({ type: 'claim', claims: [{ voucher: v, totalClaimed: '1001' }], claimAuthorizerSignature: sig }), req);
  assert.equal(over.errorReason, E.claimPayload);
  const empty = await fac.settle(wrap<SettlePayload>({ type: 'claim', claims: [], claimAuthorizerSignature: sig }), req);
  assert.equal(empty.errorReason, E.claimPayload);
});

test('refund settle: receiver-authorizer consent, nonce, claim-then-refund', async () => {
  const { fac, chain, client } = setup();
  const req = requirements();
  const cfg = config(req);
  const cid = channelId(cfg, domain);
  chain.channels.set(cid, onchain(10_000n, 0n, 2n));
  client.charged.set(cid, 3_000n);
  const refund = client.buildRefund(req, cfg, voucherSigner);
  const base = {
    type: 'refund' as const,
    channelConfig: cfg,
    voucher: refund.voucher,
    amount: '7000',
    refundNonce: '2',
    refundAuthorizerSignature: signHex(receiverAuthorizer, refundMessage(cid, 2n, 7000n, domain)),
    claim: { totalClaimed: '3000', claimAuthorizerSignature: signHex(receiverAuthorizer, claimMessage([{ channelId: cid, totalClaimed: 3000n }], domain)) },
  };
  const forged = { ...base, refundAuthorizerSignature: signHex(payer, refundMessage(cid, 2n, 7000n, domain)) };
  assert.equal((await fac.settle(wrap<SettlePayload>(forged), req)).errorReason, E.refundAuthorizerSignature);
  const stale = { ...base, refundNonce: '1', refundAuthorizerSignature: signHex(receiverAuthorizer, refundMessage(cid, 1n, 7000n, domain)) };
  assert.equal((await fac.settle(wrap<SettlePayload>(stale), req)).errorReason, E.refundNonceMismatch);
  const noClaim = { ...base, claim: undefined };
  assert.equal((await fac.settle(wrap<SettlePayload>(noClaim), req)).errorReason, E.claimPayload);
  const ok = await fac.settle(wrap<SettlePayload>(base), req);
  assert.equal(ok.success, true, ok.errorReason);
  assert.deepEqual(chain.calls.map((c) => c.fn), ['claim', 'refund']);
});

test('finalizeWithdraw settle is a permissionless crank', async () => {
  const { fac, chain } = setup();
  const r = await fac.settle(wrap<SettlePayload>({ type: 'finalizeWithdraw', channelId: 'ab'.repeat(32) }), requirements());
  assert.equal(r.success, true);
  assert.equal(chain.calls[0]?.fn, 'finalize_withdraw');
});

test('supported advertises the channel contract', () => {
  const { fac } = setup();
  assert.equal(fac.supported().extra.channelContract, CONTRACT);
});

test('scI128 decodes negative and large values', async () => {
  const { nativeToScVal } = await import('@stellar/stellar-sdk');
  for (const v of [0n, 1n, -1n, (1n << 100n) + 7n, -(1n << 120n)]) assert.equal(scI128(nativeToScVal(v, { type: 'i128' })), v);
});

test('ed25519 helpers reject malformed signatures', () => {
  const kp = Keypair.random();
  assert.equal(verifyHex(kp.publicKey(), Buffer.from('m'), 'zz'), false);
  assert.equal(verifyHex(kp.publicKey(), Buffer.from('m'), signHex(kp, Buffer.from('m'))), true);
  assert.equal(verifyHex(receiver.publicKey(), Buffer.from('m'), signHex(kp, Buffer.from('m'))), false);
  assert.equal(SALT.length, 64);
});

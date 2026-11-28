// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelId, claimMessage, i128be, u64be, hex32, verifyHex } from '../src/encoding.ts';
import { VoucherManager } from '../src/server.ts';
import { E, type ChannelState } from '../src/types.ts';
import { config, domain, receiverAuthorizer, requirements, setup, voucherSigner } from './helpers.ts';

const snap = (cid: string, totalClaimed = '0'): ChannelState => ({ channelId: cid, balance: '100000', totalClaimed, withdrawRequestedAt: 0, refundNonce: '0' });

test('server: dynamic pricing round trip, then one claim batch at the actual charge', () => {
  const { client } = setup();
  const vm = new VoucherManager();
  const req = requirements();
  const cfg = config(req);
  const cid = channelId(cfg, domain);
  const actuals = [1000n, 400n, 1000n, 0n, 250n];
  for (const actual of actuals) {
    const p = client.buildVoucher(req, cfg, voucherSigner);
    const pre = vm.precheck(p, req, snap(cid));
    assert.equal(pre.ok, true);
    const res = vm.commit(p, req, actual, snap(cid));
    assert.equal(client.applyResponse(req, cid, res), true);
  }
  const charged = actuals.reduce((a, b) => a + b, 0n);
  assert.equal(client.charged.get(cid), charged);
  assert.equal(vm.charged(cid), charged);
  const batch = vm.claimPayload(receiverAuthorizer, domain);
  assert.ok(batch);
  assert.equal(batch.claims.length, 1);
  assert.equal(batch.claims[0]!.totalClaimed, charged.toString());
  // The last signed ceiling is previous charged + amount.
  assert.equal(batch.claims[0]!.voucher.maxClaimableAmount, (charged - 250n + 1000n).toString());
  const msg = claimMessage([{ channelId: cid, totalClaimed: charged }], domain);
  assert.equal(verifyHex(receiverAuthorizer.publicKey(), msg, batch.claimAuthorizerSignature), true);
});

test('server: per-channel lock and abort', () => {
  const { client } = setup();
  const vm = new VoucherManager();
  const req = requirements();
  const cfg = config(req);
  const cid = channelId(cfg, domain);
  const p = client.buildVoucher(req, cfg, voucherSigner);
  assert.equal(vm.precheck(p, req, snap(cid)).ok, true);
  const busy = vm.precheck(p, req, snap(cid));
  assert.equal(busy.ok, false);
  vm.abort(p);
  assert.equal(vm.precheck(p, req, snap(cid)).ok, true);
});

test('server corrective 402 and client recovery after state loss', () => {
  const { client } = setup();
  const vm = new VoucherManager();
  const req = requirements();
  const cfg = config(req);
  const cid = channelId(cfg, domain);
  for (let i = 0; i < 3; i++) {
    const p = client.buildVoucher(req, cfg, voucherSigner);
    vm.precheck(p, req, snap(cid));
    client.applyResponse(req, cid, vm.commit(p, req, 700n, snap(cid)));
  }
  // Client loses its local state and signs from zero.
  client.charged.delete(cid);
  const p = client.buildVoucher(req, cfg, voucherSigner);
  const pre = vm.precheck(p, req, snap(cid));
  assert.equal(pre.ok, false);
  if (pre.ok) return;
  assert.equal(pre.reason, E.cumulativeMismatch);
  assert.ok(pre.corrective?.extra.voucherState);
  assert.equal(client.applyCorrective(pre.corrective!, cid, voucherSigner.publicKey()), true);
  assert.equal(client.charged.get(cid), 2100n);
  const retry = client.buildVoucher(req, cfg, voucherSigner);
  assert.equal(vm.precheck(retry, req, snap(cid)).ok, true);
});

test('client refuses a corrective 402 whose voucher it did not sign', () => {
  const { client } = setup();
  const req = requirements();
  const cid = channelId(config(req), domain);
  const bad = requirements();
  bad.extra = { ...bad.extra, channelState: { ...snap(cid), chargedCumulativeAmount: '50' }, voucherState: { signedMaxClaimable: '1000', signature: '00'.repeat(64) } };
  assert.equal(client.applyCorrective(bad, cid, voucherSigner.publicKey()), false);
});

test('client steady-state rules: untrusted PAYMENT-RESPONSE extra', () => {
  const { client } = setup();
  const req = requirements();
  const cid = channelId(config(req), domain);
  const res = (charged: string, cum?: string) => ({
    success: true,
    transaction: '',
    network: 'stellar:testnet',
    extra: { chargedAmount: charged, ...(cum ? { channelState: { ...snap(cid), chargedCumulativeAmount: cum } } : {}) },
  });
  assert.equal(client.applyResponse(req, cid, res('1001')), false);
  assert.equal(client.applyResponse(req, cid, res('500', '600')), false);
  assert.equal(client.applyResponse(req, cid, res('01')), false);
  assert.equal(client.charged.get(cid), undefined);
  assert.equal(client.applyResponse(req, cid, res('500', '500')), true);
  assert.equal(client.charged.get(cid), 500n);
});

test('encoding helpers: integer layouts and hex guards', () => {
  assert.equal(i128be(-1n).toString('hex'), 'ff'.repeat(16));
  assert.equal(i128be(1n).toString('hex'), '00'.repeat(15) + '01');
  assert.throws(() => i128be(1n << 127n), RangeError);
  assert.equal(u64be(258).toString('hex'), '0000000000000102');
  assert.throws(() => u64be(-1), RangeError);
  assert.throws(() => hex32('AB'.repeat(32), 'x'), /lowercase hex/);
});

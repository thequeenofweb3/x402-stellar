// SPDX-License-Identifier: Apache-2.0
// XBS-021: the three x402 roles over real localhost HTTP (offline). The chain
// is a small in-memory model of the channel contract's accounting; the real
// contract is covered by the Rust tests and the testnet scripts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Networks, StrKey, nativeToScVal, scValToNative, type Transaction, type xdr } from '@stellar/stellar-sdk';
import { PayingAgent } from '../src/agent.ts';
import { BatchSettlementClient } from '../src/client.ts';
import { channelId, type ChannelConfig, type OnchainChannel } from '../src/encoding.ts';
import { StellarBatchSettlementFacilitator, type Chain, type Landed } from '../src/facilitator.ts';
import { HEADER, HttpFacilitatorClient, decodeHeader, encodeHeader, facilitatorHandler, sendJson, type PaymentRequired } from '../src/http.ts';
import { PaidApi, firstPrimes, type ApiEvent } from '../src/paid-api.ts';
import { E, type SettleResponse } from '../src/types.ts';
import { CONTRACT, domain, receiverAuthorizer, requirements, seed } from './helpers.ts';

const hex = (b: unknown): string => Buffer.from(b as Uint8Array).toString('hex');

/** In-memory model of deposit / claim / refund accounting. */
class ModelChain implements Chain {
  ledger = 2_000;
  readonly channels = new Map<string, OnchainChannel>();
  deposits = 0;
  readonly calls: string[] = [];

  async latestLedger(): Promise<number> {
    return this.ledger;
  }
  async readChannel(cid: string): Promise<OnchainChannel | null> {
    const c = this.channels.get(cid);
    return c ? { ...c } : null;
  }
  async submitDeposit(tx: Transaction): Promise<Landed> {
    const op = tx.operations[0] as unknown as { func: xdr.HostFunction };
    if (op.func.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a contract call');
    const [cfgVal, amtVal] = op.func.invokeContract.args;
    const m = scValToNative(cfgVal!) as Record<string, unknown>;
    const cfg: ChannelConfig = {
      payer: String(m.payer),
      payerAuthorizer: StrKey.encodeEd25519PublicKey(Buffer.from(m.payer_authorizer as Uint8Array)),
      receiver: String(m.receiver),
      receiverAuthorizer: StrKey.encodeEd25519PublicKey(Buffer.from(m.receiver_authorizer as Uint8Array)),
      token: String(m.token),
      withdrawDelay: Number(m.withdraw_delay),
      salt: hex(m.salt),
    };
    const cid = channelId(cfg, domain);
    const amount = scValToNative(amtVal!) as bigint;
    const c = this.channels.get(cid) ?? { balance: 0n, totalClaimed: 0n, withdrawRequestedAt: 0n, refundNonce: 0n };
    this.channels.set(cid, { ...c, balance: c.balance + amount });
    this.deposits++;
    this.calls.push('deposit');
    return { hash: 'de'.repeat(32), ledger: this.ledger, status: 'SUCCESS' };
  }
  async invoke(fn: string, args: xdr.ScVal[]): Promise<Landed> {
    this.calls.push(fn);
    let ret = 0n;
    if (fn === 'claim') {
      for (const row of scValToNative(args[0]!) as Array<Record<string, unknown>>) {
        const cid = hex(row.channel_id);
        const c = this.channels.get(cid)!;
        const total = row.total_claimed as bigint;
        if (total > c.totalClaimed) {
          ret += total - c.totalClaimed;
          this.channels.set(cid, { ...c, totalClaimed: total });
        }
      }
    } else if (fn === 'refund') {
      const cid = hex(scValToNative(args[0]!));
      const amount = scValToNative(args[1]!) as bigint;
      const c = this.channels.get(cid)!;
      const free = c.balance - c.totalClaimed;
      ret = amount < free ? amount : free;
      this.channels.set(cid, { ...c, balance: c.balance - ret, refundNonce: c.refundNonce + 1n });
    }
    return { hash: 'cc'.repeat(32), ledger: this.ledger, status: 'SUCCESS', returnValue: nativeToScVal(ret, { type: 'i128' }) };
  }
}

interface Harness {
  base: string;
  chain: ModelChain;
  api: PaidApi;
  events: ApiEvent[];
  agent(n: number, opts?: { allowed?: string[] }): PayingAgent;
  close(): Promise<void>;
}

const PRICE_CEILING = 1_000n;
const PER_PRIME = 10n;

async function harness(): Promise<Harness> {
  const chain = new ModelChain();
  const fac = new StellarBatchSettlementFacilitator({ network: 'stellar:testnet', networkPassphrase: Networks.TESTNET, domain }, chain);
  const facRoutes = facilitatorHandler(fac);
  const events: ApiEvent[] = [];
  let api: PaidApi | undefined;
  const srv: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    void (async () => {
      try {
        if (await facRoutes(req, res, url.pathname)) return;
        if (api && (await api.handle(req, res, url))) return;
        sendJson(res, 404, { error: 'not found' });
      } catch (e) {
        sendJson(res, 500, { error: (e as Error).message });
      }
    })();
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  api = new PaidApi({
    requirements: requirements({ amount: PRICE_CEILING.toString() }),
    facilitator: new HttpFacilitatorClient(`${base}/facilitator`),
    receiverAuthorizer,
    domain,
    resourceUrl: `${base}/api/primes`,
    pricePerItem: PER_PRIME,
    onEvent: (e) => events.push(e),
  });
  return {
    base,
    chain,
    api,
    events,
    agent(n, o = {}) {
      const client = new BatchSettlementClient({ domain, networkPassphrase: Networks.TESTNET, allowedContracts: o.allowed ?? [CONTRACT], maxDeposit: 1_000_000n });
      return new PayingAgent({ client, network: 'stellar:testnet', payer: seed(40 + n), voucherSigner: seed(60 + n), depositAmount: 100_000n, latestLedger: () => chain.latestLedger() });
    },
    close: () => new Promise<void>((r) => srv.close(() => r())),
  };
}

test('http: header codec round trip and refusals', () => {
  const v = { x402Version: 2, accepts: [{ amount: '1' }] };
  assert.deepEqual(decodeHeader(encodeHeader(v)), v);
  assert.throws(() => decodeHeader('not base64!'));
  assert.throws(() => decodeHeader(Buffer.from('[1,2]').toString('base64')));
  assert.throws(() => decodeHeader(undefined));
});

test('http: primes are the metered work', () => {
  assert.deepEqual(firstPrimes(10), [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]);
});

test('http: 402, deposit, vouchers with dynamic pricing, one claim batch over two channels', async () => {
  const h = await harness();
  try {
    // Unpaid request: 402 with PAYMENT-REQUIRED.
    const r0 = await fetch(`${h.base}/api/primes?count=5`);
    assert.equal(r0.status, 402);
    const pr = decodeHeader<PaymentRequired>(r0.headers.get(HEADER.required));
    assert.equal(pr.x402Version, 2);
    assert.equal(pr.accepts[0]!.scheme, 'batch-settlement');
    assert.equal(pr.accepts[0]!.amount, PRICE_CEILING.toString());

    const a = h.agent(1);
    const b = h.agent(2);
    const first = await a.call(`${h.base}/api/primes?count=25`);
    assert.equal(first.ok, true, first.error);
    assert.equal(h.chain.deposits, 1);
    assert.deepEqual(first.exchanges.map((x) => x.status), [402, 200]);
    assert.equal(first.exchanges[1]!.sent!.payloadType, 'deposit');
    assert.equal(first.exchanges[1]!.paymentResponse!.chargedAmount, '250');
    assert.equal((first.body as { primes: number[] }).primes.length, 25);

    const second = await a.call(`${h.base}/api/primes?count=100`);
    assert.equal(second.ok, true, second.error);
    assert.equal(second.exchanges[1]!.sent!.payloadType, 'voucher');
    // Ceiling is charged-so-far + amount; the charge is capped at the ceiling.
    assert.equal(second.exchanges[1]!.sent!.signedMax, (250n + PRICE_CEILING).toString());
    assert.equal(second.exchanges[1]!.paymentResponse!.chargedCumulative, '1250');
    assert.equal(h.chain.deposits, 1, 'no deposit on the second call');

    const third = await b.call(`${h.base}/api/primes?count=7`);
    assert.equal(third.ok, true, third.error);
    assert.equal(h.chain.deposits, 2);

    // One claim transaction for both channels, at the actual charges.
    const claim = await h.api.claimBatch();
    assert.ok(claim);
    assert.equal(claim.rows, 2);
    assert.equal(claim.settle.success, true);
    assert.equal(claim.settle.amount, (1250n + 70n).toString());
    assert.equal(h.chain.calls.filter((c) => c === 'claim').length, 1);
    assert.equal(h.chain.channels.get(first.channelId!)!.totalClaimed, 1250n);
    // Nothing outstanding: no second transaction.
    assert.equal(await h.api.claimBatch(), null);

    const sup = (await (await fetch(`${h.base}/facilitator/supported`)).json()) as { kinds: Array<{ scheme: string }> };
    assert.equal(sup.kinds[0]!.scheme, 'batch-settlement');
    assert.deepEqual(
      h.events.filter((e) => e.kind === 'paid').map((e) => e.charged),
      ['250', '1000', '70'],
    );
  } finally {
    await h.close();
  }
});

test('http: cooperative refund claims what was earned, refunds the rest, and the next call tops up', async () => {
  const h = await harness();
  try {
    const a = h.agent(3);
    const first = await a.call(`${h.base}/api/primes?count=30`);
    assert.equal(first.ok, true, first.error);
    const cid = first.channelId!;
    const req = a.lastRequirements.get(cid)!;
    const refund = await a.refund(`${h.base}/api/refund`, req);
    assert.equal(refund.ok, true, refund.error);
    const after = h.chain.channels.get(cid)!;
    // Earned 300 was claimed first; the other 99,700 went back to the payer.
    assert.equal(after.totalClaimed, 300n);
    assert.equal(after.balance, 300n);
    assert.equal(after.refundNonce, 1n);
    assert.equal((refund.body as { refunded: string }).refunded, '99700');
    assert.deepEqual(h.chain.calls, ['deposit', 'claim', 'refund']);

    const next = await a.call(`${h.base}/api/primes?count=10`);
    assert.equal(next.ok, true, next.error);
    assert.equal(next.exchanges[1]!.sent!.payloadType, 'deposit', 'top-up deposit after a refund');
    assert.equal(h.chain.deposits, 2);
    assert.equal(next.exchanges[1]!.paymentResponse!.chargedCumulative, '400');
  } finally {
    await h.close();
  }
});

test('http: corrective 402 after client state loss is adopted only with our own signed voucher', async () => {
  const h = await harness();
  try {
    const a = h.agent(4);
    assert.equal((await a.call(`${h.base}/api/primes?count=20`)).ok, true);
    assert.equal((await a.call(`${h.base}/api/primes?count=20`)).ok, true);
    a.opts.client.charged.clear(); // client forgets its watermark
    const r = await a.call(`${h.base}/api/primes?count=20`);
    assert.equal(r.ok, true, r.error);
    const reasons = r.exchanges.map((x) => x.paymentRequired?.error).filter(Boolean);
    assert.deepEqual(reasons, [E.cumulativeMismatch]);
    assert.equal(r.exchanges.at(-1)!.paymentResponse!.chargedCumulative, '600');
  } finally {
    await h.close();
  }
});

test('http: garbage PAYMENT-SIGNATURE, bad count, and a contract outside the allowlist', async () => {
  const h = await harness();
  try {
    const bad = await fetch(`${h.base}/api/primes?count=3`, { headers: { [HEADER.signature]: 'zz$$' } });
    assert.equal(bad.status, 402);
    assert.equal(decodeHeader<PaymentRequired>(bad.headers.get(HEADER.required)).error, E.payload);
    assert.equal((await fetch(`${h.base}/api/primes?count=0`)).status, 400);
    const stranger = h.agent(5, { allowed: [] });
    await assert.rejects(stranger.call(`${h.base}/api/primes?count=3`), /allowlist/);
    assert.equal(h.chain.deposits, 0);
  } finally {
    await h.close();
  }
});

test('http: a tampered PAYMENT-RESPONSE does not advance the client watermark', async () => {
  const h = await harness();
  try {
    const a = h.agent(6);
    const ok = await a.call(`${h.base}/api/primes?count=10`);
    const cid = ok.channelId!;
    const req = a.lastRequirements.get(cid)!;
    const forged: SettleResponse = { success: true, transaction: '', network: 'stellar:testnet', extra: { chargedAmount: '5000' } };
    assert.equal(a.opts.client.applyResponse(req, cid, forged), false);
    assert.equal(a.opts.client.charged.get(cid), 100n);
  } finally {
    await h.close();
  }
});

test('http: a refund whose PAYMENT-RESPONSE breaks the client rules fails closed and leaves the agent funded', async () => {
  const h = await harness();
  try {
    const a = h.agent(3);
    const first = await a.call(`${h.base}/api/primes?count=10`);
    assert.equal(first.ok, true, first.error);
    const cid = first.channelId!;
    const req = a.lastRequirements.get(cid)!;
    const tamper: typeof fetch = async (input, init) => {
      const r = await fetch(input, init);
      const raw = r.headers.get(HEADER.response);
      if (!raw || !String(input).endsWith('/api/refund')) return r;
      const d = decodeHeader<SettleResponse>(raw);
      d.extra = { ...d.extra, chargedAmount: '999999999' };
      const headers = new Headers(r.headers);
      headers.set(HEADER.response, encodeHeader(d));
      return new Response(await r.text(), { status: r.status, headers });
    };
    a.opts.fetch = tamper;
    const out = await a.refund(`${h.base}/api/refund`, req);
    assert.equal(out.ok, false);
    assert.match(out.error ?? '', /failed the client verification rules/);
    assert.equal(a.opts.client.charged.get(cid), 100n, 'watermark not advanced by the forged refund response');
  } finally {
    await h.close();
  }
});

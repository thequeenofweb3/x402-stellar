// SPDX-License-Identifier: Apache-2.0
// Cross-language check: the TS encoder reproduces bytes the Rust contract
// produced (fixtures/batch-settlement/vectors/encoding.json, written by the contract tests).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Address, Keypair, StrKey, xdr } from '@stellar/stellar-sdk';
import { channelId, claimMessage, refundMessage, signHex, voucherMessage, type ChannelConfig, type Domain } from '../src/encoding.ts';

interface Vectors {
  networkId: string;
  contractXdr: string;
  config: { payerXdr: string; payerAuthorizer: string; receiverXdr: string; receiverAuthorizer: string; tokenXdr: string; withdrawDelay: number; salt: string };
  payerAuthorizerSeed: string;
  channelId: string;
  voucher: { maxClaimableAmount: string; message: string; signature: string };
  refund: { nonce: number; amount: string; message: string };
  claim: { totalClaimed: string; message: string };
}

const v = JSON.parse(readFileSync(new URL('../../../fixtures/batch-settlement/vectors/encoding.json', import.meta.url), 'utf8')) as Vectors;
const addr = (h: string): string => Address.fromScVal(xdr.ScVal.fromXdr(h, 'hex')).toString();
const d: Domain = { networkId: Buffer.from(v.networkId, 'hex'), contractId: addr(v.contractXdr) };
const cfg: ChannelConfig = {
  payer: addr(v.config.payerXdr),
  payerAuthorizer: StrKey.encodeEd25519PublicKey(Buffer.from(v.config.payerAuthorizer, 'hex')),
  receiver: addr(v.config.receiverXdr),
  receiverAuthorizer: StrKey.encodeEd25519PublicKey(Buffer.from(v.config.receiverAuthorizer, 'hex')),
  token: addr(v.config.tokenXdr),
  withdrawDelay: v.config.withdrawDelay,
  salt: v.config.salt,
};

test('vector: networkId is the testnet passphrase hash', () => {
  assert.equal(v.networkId, 'cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472');
});

test('vector: channel id', () => {
  assert.equal(channelId(cfg, d), v.channelId);
});

test('vector: voucher message and deterministic ed25519 signature', () => {
  const m = voucherMessage(v.channelId, BigInt(v.voucher.maxClaimableAmount), d);
  assert.equal(m.toString('hex'), v.voucher.message);
  const kp = Keypair.fromRawEd25519Seed(Buffer.from(v.payerAuthorizerSeed, 'hex'));
  assert.equal(kp.publicKey(), cfg.payerAuthorizer);
  assert.equal(signHex(kp, m), v.voucher.signature);
});

test('vector: refund message', () => {
  assert.equal(refundMessage(v.channelId, BigInt(v.refund.nonce), BigInt(v.refund.amount), d).toString('hex'), v.refund.message);
});

test('vector: claim message', () => {
  assert.equal(claimMessage([{ channelId: v.channelId, totalClaimed: BigInt(v.claim.totalClaimed) }], d).toString('hex'), v.claim.message);
});

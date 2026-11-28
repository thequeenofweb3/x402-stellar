// SPDX-License-Identifier: Apache-2.0
import { Keypair, Networks, StrKey, nativeToScVal, type Transaction, type xdr } from '@stellar/stellar-sdk';
import { networkIdFromPassphrase, type Domain, type OnchainChannel } from '../src/encoding.ts';
import type { Chain, Landed } from '../src/facilitator.ts';
import { StellarBatchSettlementFacilitator } from '../src/facilitator.ts';
import { BatchSettlementClient, makeConfig } from '../src/client.ts';
import type { PaymentRequirements } from '../src/types.ts';

export const seed = (n: number): Keypair => Keypair.fromRawEd25519Seed(Buffer.alloc(32, n));

export const payer = seed(1);
export const voucherSigner = seed(2);
export const receiver = seed(3);
export const receiverAuthorizer = seed(4);
export const facilitatorKey = seed(5);
export const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 0xc1));
export const TOKEN = StrKey.encodeContract(Buffer.alloc(32, 0x70));
export const SALT = '00'.repeat(31) + '01';

export const domain: Domain = { networkId: networkIdFromPassphrase(Networks.TESTNET), contractId: CONTRACT };

export function requirements(over: Partial<PaymentRequirements> = {}): PaymentRequirements {
  return {
    scheme: 'batch-settlement',
    network: 'stellar:testnet',
    amount: '1000',
    asset: TOKEN,
    payTo: receiver.publicKey(),
    maxTimeoutSeconds: 60,
    extra: { channelContract: CONTRACT, receiverAuthorizer: receiverAuthorizer.publicKey(), withdrawDelay: 3600 },
    ...over,
  };
}

export const config = (req = requirements()) => makeConfig(req, payer.publicKey(), voucherSigner.publicKey(), SALT);

export class FakeChain implements Chain {
  ledger = 1_000;
  readonly channels = new Map<string, OnchainChannel>();
  readonly calls: Array<{ fn: string; args: xdr.ScVal[] }> = [];
  deposits = 0;
  nextReturn: xdr.ScVal | undefined = nativeToScVal(0n, { type: 'i128' });

  async latestLedger(): Promise<number> {
    return this.ledger;
  }
  async readChannel(cid: string): Promise<OnchainChannel | null> {
    return this.channels.get(cid) ?? null;
  }
  async submitDeposit(_tx: Transaction): Promise<Landed> {
    this.deposits++;
    return { hash: 'aa'.repeat(32), ledger: this.ledger, status: 'SUCCESS' };
  }
  async invoke(fn: string, args: xdr.ScVal[]): Promise<Landed> {
    this.calls.push({ fn, args });
    const r: Landed = { hash: 'bb'.repeat(32), ledger: this.ledger, status: 'SUCCESS' };
    if (this.nextReturn) r.returnValue = this.nextReturn;
    return r;
  }
}

export function setup() {
  const chain = new FakeChain();
  const fac = new StellarBatchSettlementFacilitator(
    { network: 'stellar:testnet', networkPassphrase: Networks.TESTNET, domain },
    chain,
  );
  const client = new BatchSettlementClient({ domain, networkPassphrase: Networks.TESTNET, allowedContracts: [CONTRACT], maxDeposit: 1_000_000n });
  return { chain, fac, client };
}

export function onchain(balance: bigint, totalClaimed = 0n, refundNonce = 0n): OnchainChannel {
  return { balance, totalClaimed, withdrawRequestedAt: 0n, refundNonce };
}

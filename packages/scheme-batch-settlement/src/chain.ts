// SPDX-License-Identifier: Apache-2.0
// Testnet `Chain` for the facilitator: reads channel state by simulation and
// submits with the facilitator's own account as transaction source.
import { Address, Operation, TransactionBuilder, rpc, scValToNative, type Keypair, type Transaction, type xdr } from '@stellar/stellar-sdk';
import { bytesScVal, hex32, type OnchainChannel } from './encoding.ts';
import type { Chain, Landed } from './facilitator.ts';
import { TESTNET, invoke, pace, sendAndWait, view } from './rpc.ts';

export class RpcChain implements Chain {
  readonly s: rpc.Server;
  readonly facilitator: Keypair;
  readonly contractId: string;
  /** Simulation results of the most recent submissions, for cost reporting. */
  readonly costs: Array<{ fn: string; sim: rpc.Api.SimulateTransactionSuccessResponse }> = [];

  constructor(s: rpc.Server, facilitator: Keypair, contractId: string) {
    this.s = s;
    this.facilitator = facilitator;
    this.contractId = contractId;
  }

  async latestLedger(): Promise<number> {
    const l = await this.s.getLatestLedger();
    await pace();
    return l.sequence;
  }

  async readChannel(channelIdHex: string): Promise<OnchainChannel | null> {
    const op = Operation.invokeContractFunction({ contract: this.contractId, function: 'channel', args: [bytesScVal(hex32(channelIdHex, 'channelId'))] });
    const v = scValToNative(await view(this.s, this.facilitator.publicKey(), op)) as null | Record<string, unknown>;
    if (v === null || v === undefined) return null;
    return {
      balance: BigInt(v.balance as bigint),
      totalClaimed: BigInt(v.total_claimed as bigint),
      withdrawRequestedAt: BigInt(v.withdraw_requested_at as bigint),
      refundNonce: BigInt(v.refund_nonce as bigint),
    };
  }

  async submitDeposit(clientTx: Transaction): Promise<Landed> {
    if (clientTx.networkPassphrase !== TESTNET.passphrase) throw new Error('testnet only');
    const op = clientTx.operations[0] as unknown as { func: xdr.HostFunction; auth: xdr.SorobanAuthorizationEntry[] };
    const acct = await this.s.getAccount(this.facilitator.publicKey());
    await pace();
    const tx = new TransactionBuilder(acct, { fee: '1000000', networkPassphrase: TESTNET.passphrase })
      .addOperation(Operation.invokeHostFunction({ func: op.func, auth: op.auth }))
      .setTimeout(60)
      .build();
    const sim = await this.s.simulateTransaction(tx, undefined, 'enforce');
    await pace();
    if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`deposit simulation failed: ${'error' in sim ? sim.error : ''}`);
    this.costs.push({ fn: 'deposit', sim });
    const ready = rpc.assembleTransaction(tx, sim).build();
    ready.sign(this.facilitator);
    const landed = await sendAndWait(this.s, ready);
    return landed;
  }

  async invoke(fn: string, args: xdr.ScVal[]): Promise<Landed> {
    const op = Operation.invokeContractFunction({ contract: this.contractId, function: fn, args });
    const r = await invoke(this.s, this.facilitator, op);
    this.costs.push({ fn, sim: r.sim });
    return r;
  }

  /** Payer-signed call (initiate_withdraw): the payer is the transaction source, so source-account auth covers it. */
  async invokeAsPayer(payer: Keypair, fn: string, args: xdr.ScVal[]): Promise<Landed> {
    const op = Operation.invokeContractFunction({ contract: this.contractId, function: fn, args });
    return invoke(this.s, payer, op);
  }
}

export function contractAddress(id: string): Address {
  return Address.fromString(id);
}

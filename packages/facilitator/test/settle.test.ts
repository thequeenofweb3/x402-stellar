// SPDX-License-Identifier: Apache-2.0
import { Keypair, Networks, type rpc, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import type { PaymentRequirements } from "@relay-mesh/protocol";
import { decodeExactTransaction } from "@relay-mesh/stellar";
import { fixtureTransaction, TOKEN } from "../../stellar/test/fixtures.ts";
import { type SignerLane, type SubmitContext, submitSingle } from "../src/settle.ts";
import type { RpcLike, VerifiedPayment } from "../src/verify.ts";

const payer = Keypair.random();
const merchant = Keypair.random().publicKey();
const requirements: PaymentRequirements = {
  scheme: "exact",
  network: "stellar:testnet",
  amount: "5000",
  asset: TOKEN,
  payTo: merchant,
  maxTimeoutSeconds: 60,
  extra: { areFeesSponsored: true },
};

async function verifiedPayment(): Promise<VerifiedPayment> {
  const decoded = decodeExactTransaction(
    await fixtureTransaction({ payer, to: merchant, amount: 5_000n, expirationLedger: 1_012 }),
    Networks.TESTNET,
  );
  const simulation = {
    id: "1",
    latestLedger: 1_000,
    events: [],
    minResourceFee: "20000",
    transactionData: new SorobanDataBuilder(),
    _parsed: true,
  } as unknown as rpc.Api.SimulateTransactionSuccessResponse;
  return { decoded, payerEntry: decoded.auth[0]!, simulation, latestLedger: 1_000, settlementFeeStroops: 20_100, timings: {} };
}

/** A fake network holding one account: accepts a transaction only at the next sequence number. */
function fakeNetwork(startSequence: bigint) {
  let sequence = startSequence;
  const calls: string[] = [];
  const seen: bigint[] = [];
  const server = {
    async getAccount(address: string) {
      calls.push("getAccount");
      return { accountId: () => address, sequenceNumber: () => sequence.toString() };
    },
    async sendTransaction(tx: { sequence: string }) {
      calls.push("sendTransaction");
      const offered = BigInt(tx.sequence);
      seen.push(offered);
      if (offered !== sequence + 1n) {
        const errorResult = new xdr.TransactionResult({
          feeCharged: 0n,
          result: xdr.TransactionResultResult.txBadSeq(),
          ext: xdr.TransactionResultExt.v0(),
        });
        return { status: "ERROR", errorResult };
      }
      sequence = offered;
      return { status: "PENDING" };
    },
    async getTransaction() {
      calls.push("getTransaction");
      return { status: "SUCCESS", ledger: 1_001 };
    },
  } as unknown as RpcLike;
  return { server, calls, seen, bump: (by: bigint) => (sequence += by) };
}

const context = (server: RpcLike): SubmitContext => ({
  server,
  networkPassphrase: Networks.TESTNET,
  inclusionFeeStroops: 100,
  maxTransactionFeeStroops: 50_000,
  pollIntervalMs: 1,
});

describe("submitSingle", () => {
  it("reads the signer's sequence once and then tracks it locally", async () => {
    const net = fakeNetwork(100n);
    const lane: SignerLane = { keypair: Keypair.random() };
    const first = await submitSingle(context(net.server), lane, await verifiedPayment(), requirements);
    const second = await submitSingle(context(net.server), lane, await verifiedPayment(), requirements);
    expect(first.status).toBe("confirmed");
    expect(second.status).toBe("confirmed");
    expect(net.calls.filter((c) => c === "getAccount")).toHaveLength(1);
    expect(net.seen).toEqual([101n, 102n]);
    expect(second.timings?.accountMs).toBe(0);
    expect(lane.sequence).toBe("102");
  });

  it("reads the account again when the remembered sequence is refused", async () => {
    const net = fakeNetwork(100n);
    const lane: SignerLane = { keypair: Keypair.random() };
    await submitSingle(context(net.server), lane, await verifiedPayment(), requirements);
    net.bump(5n); // the key was used somewhere else
    const result = await submitSingle(context(net.server), lane, await verifiedPayment(), requirements);
    expect(result.status).toBe("confirmed");
    expect(net.seen).toEqual([101n, 102n, 107n]);
    expect(net.calls.filter((c) => c === "getAccount")).toHaveLength(2);
  });

  it("forgets the sequence after anything other than a confirmation", async () => {
    const net = fakeNetwork(100n);
    const lane: SignerLane = { keypair: Keypair.random(), sequence: "100" };
    (net.server as { getTransaction: unknown }).getTransaction = async () => ({ status: "FAILED" });
    const result = await submitSingle(context(net.server), lane, await verifiedPayment(), requirements);
    expect(result.status).toBe("failed");
    expect(lane.sequence).toBeUndefined();
  });
});

// SPDX-License-Identifier: Apache-2.0
import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { type PaymentPayload, type PaymentRequirements, Reason } from "@relay-mesh/protocol";
import { networkConfig } from "@relay-mesh/stellar";
import { fixtureTransaction, TOKEN } from "../../stellar/test/fixtures.ts";
import { type RpcLike, type VerifyContext, verifyExactPayment } from "../src/verify.ts";

const payer = Keypair.random();
const merchant = Keypair.random().publicKey();
const facilitator = Keypair.random().publicKey();
const LATEST = 1_000;

const requirements: PaymentRequirements = {
  scheme: "exact",
  network: "stellar:testnet",
  amount: "5000",
  asset: TOKEN,
  payTo: merchant,
  maxTimeoutSeconds: 60,
  extra: { areFeesSponsored: true },
};

function transferEvent(o: { from?: string; to?: string; amount?: bigint; contract?: string; symbol?: string } = {}): xdr.DiagnosticEvent {
  return new xdr.DiagnosticEvent({
    inSuccessfulContractCall: true,
    event: new xdr.ContractEvent({
      ext: new xdr.ExtensionPoint(0),
      contractId: Address.fromString(o.contract ?? TOKEN).toBuffer() as never,
      type: xdr.ContractEventType.contract(),
      body: new xdr.ContractEventBody(
        0,
        new xdr.ContractEventV0({
          topics: [
            xdr.ScVal.scvSymbol(o.symbol ?? "transfer"),
            Address.fromString(o.from ?? payer.publicKey()).toScVal(),
            Address.fromString(o.to ?? merchant).toScVal(),
          ],
          data: nativeToScVal(o.amount ?? 5_000n, { type: "i128" }),
        }),
      ),
    }),
  });
}

interface FakeOptions {
  events?: xdr.DiagnosticEvent[];
  simulationError?: string;
  minResourceFee?: string;
  nonceConsumed?: boolean;
}

function fakeServer(o: FakeOptions = {}): { server: RpcLike; calls: string[] } {
  const calls: string[] = [];
  const server = {
    async getLatestLedger() {
      calls.push("getLatestLedger");
      return { id: "x", sequence: LATEST, protocolVersion: 23 };
    },
    async simulateTransaction() {
      calls.push("simulateTransaction");
      if (o.simulationError) return { error: o.simulationError, events: [], latestLedger: LATEST, id: "1", _parsed: true };
      return {
        id: "1",
        latestLedger: LATEST,
        events: o.events ?? [transferEvent()],
        minResourceFee: o.minResourceFee ?? "20000",
        transactionData: {},
        _parsed: true,
      };
    },
    async getLedgerEntries() {
      calls.push("getLedgerEntries");
      return { latestLedger: LATEST, entries: o.nonceConsumed ? [{ liveUntilLedgerSeq: LATEST + 5 }] : [] };
    },
  } as unknown as RpcLike;
  return { server, calls };
}

function ctx(server: RpcLike, over: Partial<VerifyContext> = {}): VerifyContext {
  return {
    network: networkConfig("stellar:testnet"),
    server,
    facilitatorAddresses: new Set([facilitator]),
    maxTransactionFeeStroops: 50_000,
    inclusionFeeStroops: 100,
    expirationLedgerTolerance: 2,
    ledgerSeconds: async () => 5,
    ...over,
  };
}

type Fixture = Parameters<typeof fixtureTransaction>[0];

async function proof(over: Partial<Fixture> = {}, req = requirements): Promise<PaymentPayload> {
  const base: Fixture = { payer, to: merchant, amount: 5_000n, expirationLedger: LATEST + 12 };
  const transaction = await fixtureTransaction({ ...base, ...over });
  return { x402Version: 2, accepted: req, payload: { transaction } };
}

async function reasonFor(payload: PaymentPayload, req = requirements, fake: FakeOptions = {}, over: Partial<VerifyContext> = {}) {
  const { server, calls } = fakeServer(fake);
  const out = await verifyExactPayment(ctx(server, over), payload, req);
  return { reason: out.response.invalidReason, valid: out.response.isValid, calls, out };
}

describe("verifyExactPayment", () => {
  it("accepts a correctly signed payment and names the payer", async () => {
    const { out } = await reasonFor(await proof());
    expect(out.response).toEqual({ isValid: true, payer: payer.publicKey() });
    expect(out.verified?.settlementFeeStroops).toBe(20_100);
  });

  it("verifies with a single RPC round trip, the simulation", async () => {
    const { calls, out } = await reasonFor(await proof());
    expect(calls).toEqual(["simulateTransaction"]);
    expect(out.verified?.latestLedger).toBe(LATEST);
    expect(out.timings?.simulateMs).toBeGreaterThanOrEqual(0);
  });

  it("rejects protocol mismatches before decoding anything", async () => {
    const p = await proof();
    expect((await reasonFor({ ...p, x402Version: 1 })).reason).toBe(Reason.invalidX402Version);
    const upto = { ...requirements, scheme: "upto" };
    expect((await reasonFor({ ...p, accepted: upto }, upto)).reason).toBe(Reason.unsupportedScheme);
    expect((await reasonFor({ ...p, accepted: { ...requirements, network: "stellar:pubnet" } })).reason).toBe(Reason.networkMismatch);
    const pubnet = { ...requirements, network: "stellar:pubnet" };
    expect((await reasonFor({ ...p, accepted: pubnet }, pubnet)).reason).toBe(Reason.invalidNetwork);
  });

  it("rejects malformed XDR without any RPC call", async () => {
    const r = await reasonFor({ x402Version: 2, accepted: requirements, payload: { transaction: "bm9wZQ==" } });
    expect(r.reason).toBe(Reason.malformed);
    expect(r.calls).toEqual([]);
  });

  it("rejects wrong asset, function, recipient and amount", async () => {
    const other = Address.contract(Buffer.alloc(32, 9)).toString();
    expect((await reasonFor(await proof({ token: other }))).reason).toBe(Reason.wrongAsset);
    expect((await reasonFor(await proof({ functionName: "approve" }))).reason).toBe(Reason.wrongFunctionName);
    expect((await reasonFor(await proof({ to: Keypair.random().publicKey() }))).reason).toBe(Reason.wrongRecipient);
    expect((await reasonFor(await proof({ amount: 4_999n }))).reason).toBe(Reason.wrongAmount);
  });

  it("honors the asset allow-list", async () => {
    const r = await reasonFor(await proof(), requirements, {}, { allowedAssets: new Set(["CSOMETHINGELSE"]) });
    expect(r.reason).toBe(Reason.wrongAsset);
  });

  it("protects the facilitator's own accounts", async () => {
    expect((await reasonFor(await proof({ txSource: facilitator }))).reason).toBe(Reason.unsafeSource);
    const facilitatorKey = Keypair.random();
    const p = await proof({ payer: facilitatorKey } as never);
    const r = await reasonFor(p, requirements, {}, { facilitatorAddresses: new Set([facilitatorKey.publicKey()]) });
    expect(r.reason).toBe(Reason.facilitatorIsPayer);
  });

  it("rejects an unsigned authorization without simulating", async () => {
    const r = await reasonFor(await proof({ sign: false }));
    expect(r.reason).toBe(Reason.missingPayerSignature);
    expect(r.calls).toEqual([]);
  });

  it("rejects an authorization for different arguments than the transaction carries", async () => {
    // Signed for 1, transaction moves 5000: a facilitator must not relay this.
    const r = await reasonFor(await proof({ signedAmount: 1n }));
    expect(r.reason).toBe(Reason.authInvocationMismatch);
    expect(r.calls).toEqual([]);
  });

  it("rejects a corrupted signature offline", async () => {
    const p = await proof();
    // Verified against a different network id, the same signature bytes no longer match the preimage.
    const r = await reasonFor(p, requirements, {}, { network: { ...networkConfig("stellar:testnet"), passphrase: "another network" } });
    expect(r.reason).toBe(Reason.invalidPayerSignature);
    expect(r.calls).toEqual([]);
  });

  it("enforces the expiration window", async () => {
    // 60 s at 5 s per ledger is 12 ledgers, plus 2 of tolerance.
    expect((await reasonFor(await proof({ expirationLedger: LATEST + 14 }))).valid).toBe(true);
    expect((await reasonFor(await proof({ expirationLedger: LATEST + 15 }))).reason).toBe(Reason.expirationTooFar);
    expect((await reasonFor(await proof({ expirationLedger: LATEST - 1 }))).reason).toBe(Reason.signatureExpired);
  });

  it("rejects when simulation fails, and flags a consumed authorization", async () => {
    const plain = await reasonFor(await proof(), requirements, { simulationError: "HostError: Error(Auth, InvalidAction)" });
    expect(plain.reason).toBe(Reason.simulationFailed);
    expect(plain.out.authorizationConsumed).toBe(false);

    const replay = await reasonFor(await proof(), requirements, { simulationError: "HostError: Error(Auth, ExistingValue)", nonceConsumed: true });
    expect(replay.reason).toBe(Reason.simulationFailed);
    expect(replay.out.authorizationConsumed).toBe(true);
    expect(replay.out.response.extensions).toEqual({ "relay-mesh": { authorizationConsumed: true } });
  });

  it("applies the fee ceiling", async () => {
    expect((await reasonFor(await proof(), requirements, { minResourceFee: "49901" })).reason).toBe(Reason.feeExceedsMaximum);
    expect((await reasonFor(await proof(), requirements, { minResourceFee: "49900" })).valid).toBe(true);
  });

  it("accepts only the one expected balance change in simulation events", async () => {
    const stranger = Keypair.random().publicKey();
    expect((await reasonFor(await proof(), requirements, { events: [] })).reason).toBe(Reason.noTransferEvents);
    expect((await reasonFor(await proof(), requirements, { events: [transferEvent(), transferEvent()] })).reason).toBe(Reason.multipleTransfers);
    expect((await reasonFor(await proof(), requirements, { events: [transferEvent({ symbol: "mint" })] })).reason).toBe(Reason.eventNotTransfer);
    expect((await reasonFor(await proof(), requirements, { events: [transferEvent({ to: stranger })] })).reason).toBe(Reason.eventWrongTo);
    expect((await reasonFor(await proof(), requirements, { events: [transferEvent({ from: stranger })] })).reason).toBe(Reason.eventWrongFrom);
    expect((await reasonFor(await proof(), requirements, { events: [transferEvent({ amount: 5_001n })] })).reason).toBe(Reason.eventWrongAmount);
    const otherToken = Address.contract(Buffer.alloc(32, 9)).toString();
    expect((await reasonFor(await proof(), requirements, { events: [transferEvent({ contract: otherToken })] })).reason).toBe(Reason.eventWrongAsset);
  });
});

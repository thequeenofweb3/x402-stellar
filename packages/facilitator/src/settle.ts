// SPDX-License-Identifier: Apache-2.0
import {
  Account,
  Address,
  type Keypair,
  nativeToScVal,
  Operation,
  rpc,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { type NodeTimings, type PaymentRequirements, Reason } from "@relay-mesh/protocol";
import { scanTransferEvents, type TransferEvent } from "@relay-mesh/stellar";
import type { RpcLike, VerifiedPayment } from "./verify.ts";

export interface SubmitContext {
  server: RpcLike;
  networkPassphrase: string;
  inclusionFeeStroops: number;
  maxTransactionFeeStroops: number;
  /** Delay between confirmation polls. */
  pollIntervalMs: number;
}

export type SubmitResult = (
  | { status: "confirmed"; hash: string; ledger: number }
  /** Rejected before entering the ledger, or included and failed. Nothing moved. */
  | { status: "failed"; hash: string; reason: string; detail?: string }
  /** Broadcast, but confirmation could not be established in time. May still land. */
  | { status: "pending"; hash: string }
) & { timings?: NodeTimings };

/** One facilitator key and what this process knows about its account. */
export interface SignerLane {
  keypair: Keypair;
  /**
   * The account's sequence number after this node's last confirmed
   * transaction. While it is known, a settlement does not ask the RPC for it.
   * It is forgotten after any outcome other than a confirmation, and a
   * transaction refused for a bad sequence is rebuilt from a fresh read.
   */
  sequence?: string;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Serializes submissions per facilitator key. A Stellar account's sequence
 * number is consumed in order, and the network keeps at most one pending
 * Soroban transaction per source account, so each key settles one transaction
 * at a time. More keys, or batching, raise throughput.
 */
export class SignerPool {
  private readonly lanes: Array<SignerLane & { tail: Promise<unknown>; depth: number }>;

  constructor(keypairs: Keypair[]) {
    if (keypairs.length === 0) throw new Error("at least one facilitator signer is required");
    this.lanes = keypairs.map((keypair) => ({ keypair, tail: Promise.resolve(), depth: 0 }));
  }

  get addresses(): string[] {
    return this.lanes.map((l) => l.keypair.publicKey());
  }

  /** Runs `job` with exclusive use of the least busy signer. */
  run<T>(job: (lane: SignerLane) => Promise<T>): Promise<T> {
    const lane = this.lanes.reduce((a, b) => (b.depth < a.depth ? b : a));
    lane.depth += 1;
    const result = lane.tail.then(() => job(lane));
    lane.tail = result.catch(() => undefined).finally(() => {
      lane.depth -= 1;
    });
    return result;
  }
}

/**
 * Wraps the payer-authorized call in a transaction whose source is the
 * facilitator: the facilitator spends its own sequence number and pays the
 * fee. The host function and the signed authorization entries are copied
 * verbatim; fee and Soroban resources come from the settle-time simulation.
 */
export function buildSettlementTransaction(
  ctx: SubmitContext,
  source: Account,
  hostFunction: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  simulation: rpc.Api.SimulateTransactionSuccessResponse,
  timeoutSeconds: number,
): Transaction {
  const raw = new TransactionBuilder(source, {
    // Inclusion bid only; assembleTransaction adds the simulated resource fee.
    fee: String(ctx.inclusionFeeStroops),
    networkPassphrase: ctx.networkPassphrase,
  })
    .addOperation(Operation.invokeHostFunction({ func: hostFunction, auth }))
    .setTimeout(timeoutSeconds)
    .build();
  return rpc.assembleTransaction(raw, simulation).build();
}

async function sendAndConfirm(
  ctx: SubmitContext,
  tx: Transaction,
  timeoutSeconds: number,
): Promise<SubmitResult> {
  const hash = Buffer.from(tx.hash()).toString("hex");
  const started = Date.now();
  let sent = await ctx.server.sendTransaction(tx);
  for (let i = 0; sent.status === "TRY_AGAIN_LATER" && i < 5; i++) {
    await sleep(1_000);
    sent = await ctx.server.sendTransaction(tx);
  }
  const timings: NodeTimings = { sendMs: Date.now() - started };
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
    const detail = sent.errorResult?.result.type ?? sent.status;
    return { status: "failed", hash, reason: Reason.submissionFailed, detail, timings };
  }
  // PENDING or DUPLICATE: the network has it. It can only appear once the
  // next ledger closes, so this wait is bounded below by the ledger time.
  const broadcast = Date.now();
  const deadline = broadcast + timeoutSeconds * 1_000;
  timings.polls = 0;
  while (Date.now() < deadline) {
    await sleep(ctx.pollIntervalMs);
    try {
      timings.polls += 1;
      const got = await ctx.server.getTransaction(hash);
      timings.confirmMs = Date.now() - broadcast;
      if (got.status === "SUCCESS") return { status: "confirmed", hash, ledger: got.ledger, timings };
      if (got.status === "FAILED") {
        return { status: "failed", hash, reason: Reason.transactionFailed, detail: "included and failed", timings };
      }
    } catch {
      // Transient RPC error; keep polling until the deadline.
    }
  }
  timings.confirmMs = Date.now() - broadcast;
  return { status: "pending", hash, timings };
}

/**
 * Runs `attempt` with the lane's account. The sequence number comes from this
 * node's own record when it has one, saving an RPC round trip per settlement.
 * If the network refuses the transaction for a bad sequence (the key was used
 * elsewhere), the account is read again and the transaction rebuilt once.
 * Nothing was broadcast in that case, so rebuilding cannot settle twice.
 */
async function withSequence<R extends { status: string; detail?: string; timings?: NodeTimings }>(
  ctx: SubmitContext,
  lane: SignerLane,
  attempt: (account: Account) => Promise<R>,
): Promise<R> {
  const address = lane.keypair.publicKey();
  for (;;) {
    const remembered = lane.sequence;
    const started = Date.now();
    const sequence = remembered ?? (await ctx.server.getAccount(address)).sequenceNumber();
    const accountMs = Date.now() - started;
    lane.sequence = undefined;
    const result = await attempt(new Account(address, sequence));
    if (result.timings) result.timings.accountMs = (result.timings.accountMs ?? 0) + accountMs;
    if (result.status === "confirmed") lane.sequence = (BigInt(sequence) + 1n).toString();
    if (result.status === "failed" && result.detail === "txBadSeq" && remembered !== undefined) continue;
    return result;
  }
}

/** Settles one verified payment in its own transaction. */
export async function submitSingle(
  ctx: SubmitContext,
  lane: SignerLane,
  payment: VerifiedPayment,
  requirements: PaymentRequirements,
): Promise<SubmitResult> {
  const { decoded, simulation } = payment;
  const { hostFunction } = decoded;
  if (!hostFunction) throw new Error("verified payment has no host function");
  return withSequence(ctx, lane, (account) => {
    const tx = buildSettlementTransaction(
      ctx,
      account,
      hostFunction,
      decoded.auth.map((a) => a.raw),
      simulation,
      requirements.maxTimeoutSeconds,
    );
    tx.sign(lane.keypair);
    return sendAndConfirm(ctx, tx, requirements.maxTimeoutSeconds);
  });
}

export interface BatchItem {
  payment: VerifiedPayment;
  requirements: PaymentRequirements;
}

/** `Transfer { amount, from, to, token }` as the router contract's struct (keys sorted). */
function transferStruct(item: BatchItem): xdr.ScVal {
  const t = item.payment.decoded.transfer!;
  const entry = (key: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val });
  return xdr.ScVal.scvMap([
    entry("amount", nativeToScVal(t.amount, { type: "i128" })),
    entry("from", Address.fromString(t.from).toScVal()),
    entry("to", Address.fromString(t.to).toScVal()),
    entry("token", Address.fromString(item.requirements.asset).toScVal()),
  ]);
}

const transferKey = (t: TransferEvent) => `${t.contract}|${t.from}|${t.to}|${t.amount}`;

export type BatchResult =
  | SubmitResult
  /** The batch could not be formed; nothing was submitted. Settle the items one by one. */
  | { status: "not_batched"; detail: string };

/**
 * Settles several verified payments in one transaction through the batch
 * router contract. Each payer's signed authorization entry is attached
 * unchanged; Soroban matches it against the nested `transfer` call.
 *
 * The batch is atomic. If its simulation does not show exactly the expected
 * transfers, or the fee is over the ceiling, nothing is submitted.
 */
export async function submitBatch(
  ctx: SubmitContext,
  lane: SignerLane,
  routerContract: string,
  items: BatchItem[],
): Promise<BatchResult> {
  const signer = lane.keypair;
  const hostFunction = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(routerContract).toScAddress(),
      functionName: "batch_transfer",
      args: [xdr.ScVal.scvVec(items.map(transferStruct))],
    }),
  );
  const auth = items.flatMap((i) => i.payment.decoded.auth.map((a) => a.raw));
  const timeoutSeconds = Math.min(...items.map((i) => i.requirements.maxTimeoutSeconds));

  // The simulation does not depend on the source account's sequence number.
  const probe = new TransactionBuilder(new Account(signer.publicKey(), "0"), {
    fee: String(ctx.inclusionFeeStroops),
    networkPassphrase: ctx.networkPassphrase,
  })
    .addOperation(Operation.invokeHostFunction({ func: hostFunction, auth }))
    .setTimeout(timeoutSeconds)
    .build();
  const simulation = await ctx.server.simulateTransaction(probe);
  if (!rpc.Api.isSimulationSuccess(simulation)) {
    const detail = rpc.Api.isSimulationError(simulation) ? simulation.error : "restore required";
    return { status: "not_batched", detail: `batch simulation failed: ${detail.split("\n")[0]}` };
  }

  // The batch must move exactly the verified payments, nothing more or less.
  const scan = scanTransferEvents(simulation.events);
  if (!scan.ok) return { status: "not_batched", detail: `unexpected event in batch: ${scan.problem}` };
  const expected = items
    .map((i) => {
      const t = i.payment.decoded.transfer!;
      return transferKey({ contract: i.requirements.asset, from: t.from, to: t.to, amount: t.amount });
    })
    .sort();
  const actual = scan.transfers.map(transferKey).sort();
  if (expected.length !== actual.length || expected.some((k, i) => k !== actual[i])) {
    return { status: "not_batched", detail: "batch simulation transfers differ from the verified payments" };
  }
  const fee = Number.parseInt(simulation.minResourceFee, 10) + ctx.inclusionFeeStroops;
  if (fee > ctx.maxTransactionFeeStroops * items.length) {
    return { status: "not_batched", detail: `batch fee ${fee} exceeds ceiling` };
  }

  return withSequence(ctx, lane, (account) => {
    const tx = buildSettlementTransaction(ctx, account, hostFunction, auth, simulation, timeoutSeconds);
    tx.sign(signer);
    return sendAndConfirm(ctx, tx, timeoutSeconds);
  });
}

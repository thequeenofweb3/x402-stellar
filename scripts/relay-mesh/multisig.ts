// SPDX-License-Identifier: Apache-2.0
/**
 * Operating a contract's admin as a classic multisig account.
 *
 * The registry only asks that its `admin` address authorizes `slash` and
 * `resolve_dispute`. When that address is a classic account with several
 * signers and a threshold, the Soroban host adds up the weights of whoever
 * signed the authorization entry and compares the total with the account's
 * medium threshold. So an admin action becomes a three-step process that the
 * signers can carry out on separate machines:
 *
 *   propose   simulate the call and write down the authorization entry it needs
 *   sign      each signer adds an Ed25519 signature over that entry's hash
 *   submit    anyone wraps the signed entry in a transaction and pays the fee
 *
 * A proposal is a plain JSON document, so it can be mailed around. The fee
 * payer needs no authority: without enough signatures the call fails.
 */
import { Account, Address, Keypair, nativeToScVal, Operation, rpc, scValToNative, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import {
  type AccountSignature,
  attachAccountSignatures,
  authorizationPreimageHash,
  decodeAuthEntry,
  NULL_ACCOUNT,
  prepareAuthEntry,
  readAccountEntry,
  signAuthPayload,
} from "@relay-mesh/stellar";
import { NETWORK, retry, server, sleep } from "./lib.ts";

export interface Proposal {
  network: string;
  contract: string;
  method: string;
  /** Arguments as base64 XDR `ScVal`s. */
  args: string[];
  /** The multisig account whose authorization the call needs. */
  account: string;
  /** The authorization entry to sign, unsigned, base64 XDR, with its expiration set. */
  entry: string;
  expirationLedger: number;
  /** Hex SHA-256 the signers sign; recomputed from `entry` before anyone signs. */
  payloadHash: string;
  signatures: Array<{ publicKey: string; signature: string }>;
}

export interface AccountSigners {
  thresholds: { master: number; low: number; medium: number; high: number };
  signers: Array<{ key: string; weight: number }>;
}

export async function accountSigners(address: string): Promise<AccountSigners> {
  const entry = await readAccountEntry(server, address);
  const [master, low, medium, high] = [...entry.thresholds.toBytes()] as [number, number, number, number];
  const signers = entry.signers.map((s) => ({
    key: StrKey.encodeEd25519PublicKey(xdr.expectUnionVariant(s.key, "signerKeyTypeEd25519").ed25519.toBytes()),
    weight: s.weight,
  }));
  return { thresholds: { master, low, medium, high }, signers: [{ key: address, weight: master }, ...signers] };
}

async function confirm(hash: string, label: string): Promise<rpc.Api.GetTransactionResponse> {
  for (let i = 0; i < 120; i++) {
    await sleep(1_000);
    const got = await server.getTransaction(hash).catch(() => undefined);
    if (got && got.status !== "NOT_FOUND") return got;
  }
  throw new Error(`${label} not confirmed in time (${hash})`);
}

/**
 * Turns `account` into an M-of-N multisig: adds `cosigners` with weight 1,
 * keeps the master key at weight 1, and sets every threshold to `threshold`.
 * Returns the transaction hash, or undefined when the account is already set up.
 */
export async function ensureMultisig(account: Keypair, cosigners: string[], threshold: number): Promise<string | undefined> {
  const current = await accountSigners(account.publicKey());
  const have = new Set(current.signers.filter((s) => s.weight > 0).map((s) => s.key));
  if (current.thresholds.medium === threshold && cosigners.every((c) => have.has(c))) return undefined;
  if (current.thresholds.medium > 1) throw new Error(`${account.publicKey()} is already a multisig with a different configuration`);
  const source = await retry("getAccount", () => server.getAccount(account.publicKey()), 4, 1_500);
  const builder = new TransactionBuilder(source, { fee: "1000", networkPassphrase: NETWORK.passphrase });
  for (const c of cosigners) builder.addOperation(Operation.setOptions({ signer: { ed25519PublicKey: c, weight: 1 } }));
  // Last, so the master key alone can still authorize the operations before it.
  builder.addOperation(Operation.setOptions({ masterWeight: 1, lowThreshold: threshold, medThreshold: threshold, highThreshold: threshold }));
  const tx = builder.setTimeout(300).build();
  tx.sign(account);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(`multisig setup rejected: ${sent.errorResult?.result.type}`);
  const got = await confirm(sent.hash, "multisig setup");
  if (got.status !== "SUCCESS") throw new Error(`multisig setup failed on-chain (${sent.hash})`);
  return sent.hash;
}

const invocation = (p: Pick<Proposal, "contract" | "method" | "args">) =>
  Operation.invokeContractFunction({ contract: p.contract, function: p.method, args: p.args.map((a) => xdr.ScVal.fromXdr(a, "base64")) });

/** Simulates the call and records the authorization entry `account` has to sign. */
export async function propose(input: { contract: string; method: string; args: xdr.ScVal[]; account: string; validLedgers?: number }): Promise<Proposal> {
  const base = { contract: input.contract, method: input.method, args: input.args.map((a) => a.toXdr("base64")) };
  const tx = new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: "1000", networkPassphrase: NETWORK.passphrase })
    .addOperation(invocation(base))
    .setTimeout(300)
    .build();
  // Legacy `address` credentials, as under stellar-sdk 16.x (17 defaults to CAP-71 `addressV2`;
  // the SDK documents the flag as a no-op from protocol 28).
  const sim = await retry("simulate", () => server.simulateTransaction(tx, undefined, undefined, false), 4, 1_500);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`${input.method} would fail regardless of signatures: ${describeSimulationError(sim)}`);
  }
  const entries = sim.result?.auth ?? [];
  const mine = entries.filter((e) => decodeAuthEntry(e).address === input.account);
  if (entries.length !== 1 || mine.length !== 1) {
    throw new Error(`expected the call to need exactly one authorization, by ${input.account}; simulation asked for ${entries.length}`);
  }
  const expirationLedger = sim.latestLedger + (input.validLedgers ?? 720);
  const prepared = prepareAuthEntry(mine[0]!, expirationLedger, NETWORK.passphrase);
  return {
    network: NETWORK.network,
    ...base,
    account: input.account,
    entry: prepared.entry.toXdr("base64"),
    expirationLedger,
    payloadHash: prepared.payload.toString("hex"),
    signatures: [],
  };
}

/** What a signer is being asked to approve, decoded from the entry itself rather than taken on trust. */
export function describeProposal(p: Proposal): { call: string; payloadHash: string } {
  const entry = xdr.SorobanAuthorizationEntry.fromXdr(p.entry, "base64");
  const decoded = decodeAuthEntry(entry);
  if (decoded.address !== p.account) throw new Error("the entry authorizes a different address than the proposal names");
  if (!decoded.invocation || decoded.subInvocationCount > 0) throw new Error("the entry is not a single contract call");
  if (decoded.invocation.contract !== p.contract || decoded.invocation.functionName !== p.method) {
    throw new Error("the entry authorizes a different call than the proposal names");
  }
  const show = (v: xdr.ScVal) => JSON.stringify(scValToNative(v), (_k, x) => (typeof x === "bigint" ? x.toString() : x instanceof Uint8Array ? Buffer.from(x).toString("hex") : x));
  return {
    call: `${decoded.invocation.contract}.${decoded.invocation.functionName}(${decoded.invocation.args.map(show).join(", ")})`,
    payloadHash: authorizationPreimageHash(entry, NETWORK.passphrase).toString("hex"),
  };
}

/** Adds one signer's signature. The hash is recomputed from the entry, never read from the file. */
export function sign(p: Proposal, signer: Keypair): Proposal {
  if (p.network !== NETWORK.network) throw new Error(`proposal is for ${p.network}`);
  const { payloadHash } = describeProposal(p);
  const s = signAuthPayload(Buffer.from(payloadHash, "hex"), signer);
  const others = p.signatures.filter((x) => x.publicKey !== s.publicKey);
  return { ...p, payloadHash, signatures: [...others, { publicKey: s.publicKey, signature: s.signature.toString("base64") }] };
}

function signedEntry(p: Proposal): xdr.SorobanAuthorizationEntry {
  const signatures: AccountSignature[] = p.signatures.map((s) => ({ publicKey: s.publicKey, signature: Buffer.from(s.signature, "base64") }));
  return attachAccountSignatures(xdr.SorobanAuthorizationEntry.fromXdr(p.entry, "base64"), signatures);
}

function describeSimulationError(sim: rpc.Api.SimulateTransactionResponse): string {
  if (!rpc.Api.isSimulationError(sim)) return "archived state needs restoring";
  const text = sim.error;
  const reason = /"([^"]*(?:threshold|signature|weight|auth)[^"]*)"/i.exec(text)?.[1];
  const code = /Error\((\w+), (\w+|#\d+)\)/.exec(text)?.[0];
  return [code, reason].filter(Boolean).join(": ") || (text.split("\n")[0] ?? text).slice(0, 200);
}

function transaction(p: Proposal, source: Account) {
  const call = invocation(p);
  const func = xdr.expectUnionVariant(call.body, "invokeHostFunction").invokeHostFunctionOp.hostFunction;
  return new TransactionBuilder(source, { fee: "1000", networkPassphrase: NETWORK.passphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth: [signedEntry(p)] }))
    .setTimeout(300)
    .build();
}

export type Check = { ok: true; simulation: rpc.Api.SimulateTransactionSuccessResponse } | { ok: false; reason: string };

/** Asks the network whether the signatures collected so far are enough. Read-only. */
export async function check(p: Proposal): Promise<Check> {
  const sim = await retry("simulate", () => server.simulateTransaction(transaction(p, new Account(NULL_ACCOUNT, "0"))), 4, 1_500);
  return rpc.Api.isSimulationSuccess(sim) ? { ok: true, simulation: sim } : { ok: false, reason: describeSimulationError(sim) };
}

export interface Submitted {
  hash: string;
  status: "SUCCESS" | "FAILED";
  value?: unknown;
}

/**
 * Wraps the signed entry in a transaction paid for by `feePayer` and submits it.
 * Normally the proposal is checked first and nothing is sent if it would fail.
 * `resources` skips that check and uses the given simulation's footprint and
 * fees, which is how an under-signed proposal can be put on-chain to show the
 * network itself refusing it.
 */
export async function submit(p: Proposal, feePayer: Keypair, resources?: rpc.Api.SimulateTransactionSuccessResponse): Promise<Submitted> {
  let simulation = resources;
  if (!simulation) {
    const checked = await check(p);
    if (!checked.ok) throw new Error(`not submitted, the network would refuse it: ${checked.reason}`);
    simulation = checked.simulation;
  }
  const source = await retry("getAccount", () => server.getAccount(feePayer.publicKey()), 4, 1_500);
  const tx = rpc.assembleTransaction(transaction(p, source), simulation).build();
  tx.sign(feePayer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(`${p.method} rejected at submission: ${sent.errorResult?.result.type}`);
  const got = await confirm(sent.hash, p.method);
  if (got.status === "SUCCESS") return { hash: sent.hash, status: "SUCCESS", value: got.returnValue ? scValToNative(got.returnValue) : undefined };
  return { hash: sent.hash, status: "FAILED" };
}

/** `addr:G...`, `u32:2`, `i128:300000000`, `str:text`, `bool:true`, `bytes:<hex>`, `sym:name`. */
export function parseArg(token: string): xdr.ScVal {
  const at = token.indexOf(":");
  const [type, value] = [token.slice(0, at), token.slice(at + 1)];
  switch (type) {
    case "addr":
      return Address.fromString(value).toScVal();
    case "u32":
    case "i128":
    case "u64":
      return nativeToScVal(BigInt(value), { type });
    case "str":
      return nativeToScVal(value, { type: "string" });
    case "sym":
      return nativeToScVal(value, { type: "symbol" });
    case "bool":
      return nativeToScVal(value === "true");
    case "bytes":
      return xdr.ScVal.scvBytes(Buffer.from(value, "hex"));
    default:
      throw new Error(`unknown argument type in "${token}" (use addr:, u32:, u64:, i128:, str:, sym:, bool:, bytes:)`);
  }
}

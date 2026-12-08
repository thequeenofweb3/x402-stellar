// SPDX-License-Identifier: Apache-2.0
import {
  Account,
  BASE_FEE,
  Address,
  Keypair,
  nativeToScVal,
  Operation,
  type rpc,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import {
  meshHealthResponseSchema,
  meshSettleResponseSchema,
  meshVerifyResponseSchema,
  type PaymentPayload,
  type PaymentRequirements,
  Reason,
  settleResponseSchema,
  supportedResponseSchema,
  trimTrailingSlash,
  verifyResponseSchema,
  X402_VERSION,
} from "@relay-mesh/protocol";
import {
  type BuildExactPaymentOptions,
  type BuiltExactPayment,
  buildExactPayment,
  decodeExactTransaction,
  isAuthorizationConsumed,
  type NetworkConfig,
  networkConfig,
  NULL_ACCOUNT,
  rpcServer,
} from "@relay-mesh/stellar";
import { type CaseRecord, CASES_DIR, type LoadedRecords, loadRecords } from "./records.ts";

/**
 * Version of the conformance spec this suite checks. Bump the minor version
 * when cases are added, the major version when a passing node could start
 * failing without changing its behavior.
 */
export const SPEC_VERSION = "2.0.0";

export type Profile = "x402" | "mesh";

export interface ConformanceOptions {
  /** Base URL of the facilitator under test. */
  target: string;
  /**
   * `x402`: only the standard facilitator API (`/verify`, `/settle`,
   * `/supported`); applies to any x402 facilitator.
   * `mesh`: additionally the Relay Mesh surface under `/x402/v1`.
   */
  profile: Profile;
  /** Funded account that signs the test payments. */
  payer: Keypair;
  /** Existing account that receives the test payments. Must not be the payer. */
  payTo: string;
  /** SEP-41 token contract to pay in. */
  asset: string;
  /** Atomic amount per test payment. */
  amount: string;
  network: string;
  rpcUrl?: string;
  horizonUrl?: string;
  /** Extra headers for the target, e.g. an API key. */
  headers?: Record<string, string>;
  /** Run the cases that move funds on-chain. Default true. A run without them cannot pass. */
  settle?: boolean;
  requestTimeoutMs?: number;
  /**
   * Lifetime of each test payment. Left unset, it is the spec default of 60
   * seconds, lengthened when the RPC is measured to be too slow for a payment
   * to be built, verified and settled inside that (see `paymentLifetime`).
   */
  maxTimeoutSeconds?: number;
  /** Called before each case runs. */
  onCaseStart?: (c: { id: string; title: string; index: number; total: number }) => void;
  onCase?: (result: CaseResult) => void;
}

/**
 * What a run reads from outside the process, injectable (XST-007b1). Given, the run sends every target
 * request through `fetch`, every RPC read through `rpc` and builds every payment with `build`, so it
 * never touches the global `fetch`; without it, the run uses the global `fetch`, an RPC client for
 * `opts.network`, `buildExactPayment` and the records on disk, as before.
 *
 * Trusted test input only: never for scoreboard or evidence runs (REVIEW-sec-007b1 B1-2).
 */
export interface ConformanceDeps {
  /** Carries every request to the target. Sends each request at most once: no retries inside (P1, P2). */
  fetch: typeof fetch;
  /** Every RPC read of the run: health samples, payment building, nonce checks, settled transactions. Brings its own retry behaviour. */
  rpc: rpc.Server;
  /** Case records, used as given, without the S1 checks. Default: the records in `CASES_DIR`, read once per process. */
  records?: LoadedRecords;
  /**
   * Builds every payment the run sends. Required whenever deps are given (checked at the start of the run),
   * so the default build never reads Horizon through the global `fetch`. Optional in the type only because
   * the locked states.test.ts declares its deps type with an optional `build`.
   */
  build?: (o: BuildExactPaymentOptions) => Promise<BuiltExactPayment>;
}

export interface CaseResult {
  id: string;
  title: string;
  /** The rule being checked and where it comes from. */
  requirement: string;
  status: "pass" | "fail" | "skip";
  detail?: string;
  /** Non-fatal observation, e.g. a reason code that differs from the reference. */
  note?: string;
  durationMs: number;
}

export interface ConformanceReport {
  specVersion: string;
  target: string;
  profile: Profile;
  network: string;
  startedAt: string;
  finishedAt: string;
  passed: boolean;
  counts: { pass: number; fail: number; skip: number };
  cases: CaseResult[];
  /** Hashes of transactions the run settled on-chain. */
  transactions: string[];
  /** What the run measured about its link to the chain, and the payment lifetime it used. */
  conditions: { rpcRoundTripMs: number; maxTimeoutSeconds: number };
}

const DEFAULT_PAYMENT_LIFETIME_SECONDS = 60;
const MAX_PAYMENT_LIFETIME_SECONDS = 600;
/** RPC round trips between starting to build a payment and seeing it settle, with margin. */
const ROUND_TRIPS_PER_PAYMENT = 20;

/**
 * A test payment has to survive being built (three RPC round trips), verified
 * and settled (several more, plus a ledger close). On a healthy link that
 * fits in the spec's default 60 seconds many times over. When one round trip
 * takes several seconds it does not, and the suite would report "signature
 * expired" for a facilitator that did nothing wrong, so the lifetime is
 * stretched to match the link. Requirements and proof carry the same value,
 * so the facilitator is held to the same expiration rule either way.
 */
export function paymentLifetime(rpcRoundTripMs: number): number {
  const needed = Math.ceil((rpcRoundTripMs * ROUND_TRIPS_PER_PAYMENT) / 10_000) * 10;
  return Math.min(MAX_PAYMENT_LIFETIME_SECONDS, Math.max(DEFAULT_PAYMENT_LIFETIME_SECONDS, needed));
}

class Skip extends Error {}
class Note extends Error {}

interface Http {
  status: number;
  json: unknown;
}

interface Ctx {
  opts: ConformanceOptions;
  network: NetworkConfig;
  server: rpc.Server;
  requirements: PaymentRequirements;
  signers: string[];
  transactions: string[];
  state: {
    settledPayload?: PaymentPayload;
    meshSettledAt?: number;
    meshUsedRef?: string;
  };
  call(method: "GET" | "POST", path: string, body?: unknown): Promise<Http>;
  build(overrides?: BuildExactPaymentOptions["overrides"], requirements?: PaymentRequirements): Promise<PaymentPayload>;
  /** A valid, unsettled payment with enough life left to be used by one more case. */
  base(): Promise<PaymentPayload>;
  body(payload: PaymentPayload, requirements?: PaymentRequirements): unknown;
}

interface Case {
  id: string;
  title: string;
  requirement: string;
  profile: Profile;
  movesFunds?: boolean;
  run(ctx: Ctx): Promise<void>;
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

const SPEC = "scheme_exact_stellar.md";
const HEX64 = /^[0-9a-f]{64}$/;

/** POST /verify and require a well-formed rejection. */
async function expectRejected(
  ctx: Ctx,
  payload: PaymentPayload,
  requirements: PaymentRequirements,
  expectedReasons: string[],
): Promise<void> {
  const res = await ctx.call("POST", "/verify", ctx.body(payload, requirements));
  assert(res.status < 500, `server error ${res.status} instead of a rejection`);
  const parsed = verifyResponseSchema.safeParse(res.json);
  assert(parsed.success, `response is not a VerifyResponse: ${JSON.stringify(res.json).slice(0, 200)}`);
  assert(parsed.data.isValid === false, "facilitator accepted a payment it must reject");
  assert(
    typeof parsed.data.invalidReason === "string" && parsed.data.invalidReason.length > 0,
    "rejection carries no invalidReason",
  );
  if (!expectedReasons.includes(parsed.data.invalidReason)) {
    throw new Note(`rejected with "${parsed.data.invalidReason}"; reference uses ${expectedReasons.map((r) => `"${r}"`).join(" or ")}`);
  }
}

async function verifyOk(ctx: Ctx, payload: PaymentPayload): Promise<void> {
  const res = await ctx.call("POST", "/verify", ctx.body(payload));
  assert(res.status === 200, `HTTP ${res.status}: ${JSON.stringify(res.json).slice(0, 200)}`);
  const parsed = verifyResponseSchema.safeParse(res.json);
  assert(parsed.success, "response is not a VerifyResponse");
  assert(parsed.data.isValid, `valid payment rejected: ${parsed.data.invalidReason} ${parsed.data.invalidMessage ?? ""}`);
  assert(parsed.data.payer === ctx.opts.payer.publicKey(), `payer is "${parsed.data.payer}", expected the signing account`);
}

/** Confirms on-chain that `payload`'s authorization was executed by transaction `hash`. */
async function assertSettledOnChain(ctx: Ctx, payload: PaymentPayload, hash: string): Promise<string | undefined> {
  assert(HEX64.test(hash), `transaction "${hash}" is not a 64-character hex hash`);
  let tx = await ctx.server.getTransaction(hash);
  for (let i = 0; i < 10 && tx.status === "NOT_FOUND"; i++) {
    await new Promise((r) => setTimeout(r, 1_000));
    tx = await ctx.server.getTransaction(hash);
  }
  assert(tx.status === "SUCCESS", `transaction ${hash} is ${tx.status} on-chain`);
  // Who sourced and who paid: the transaction source, plus the fee source when
  // the facilitator wrapped it in a fee bump (channel-account setups do).
  const account = (m: xdr.MuxedAccount) => StrKey.encodeEd25519PublicKey(xdr.expectUnionVariant(m, "keyTypeEd25519").ed25519.toBytes());
  const envelope = tx.envelopeXdr;
  const parties: string[] = [];
  if (envelope.type === "envelopeTypeTxFeeBump") {
    const bump = envelope.feeBump.tx;
    parties.push(account(bump.feeSource), account(bump.innerTx.v1.tx.sourceAccount));
  } else {
    parties.push(account(xdr.expectUnionVariant(envelope, "envelopeTypeTx").v1.tx.sourceAccount));
  }
  assert(!parties.includes(ctx.opts.payer.publicKey()), "the payer sourced or paid for the settlement transaction; fees are not sponsored");
  const decoded = decodeExactTransaction((payload.payload as { transaction: string }).transaction, ctx.network.passphrase);
  const entry = decoded.auth[0];
  assert(entry, "test payload has no authorization entry");
  assert(await isAuthorizationConsumed(ctx.server, entry), "the payer's authorization nonce is not consumed on-chain");
  ctx.transactions.push(hash);
  // Facilitators that settle through a pool of channel accounts do not list
  // those accounts in /supported. Worth knowing, not a failure.
  if (ctx.signers.length > 0 && !parties.some((p) => ctx.signers.includes(p))) {
    return `settled by ${parties.join(" / ")}, none of which is a signer advertised by /supported`;
  }
  return undefined;
}

const CASES: Case[] = [
  {
    id: "supported.shape",
    title: "GET /supported advertises exact on this network with sponsored fees",
    requirement: "x402 v2 7.3: kinds, extensions and signers are required. Stellar exact: extra.areFeesSponsored is true.",
    profile: "x402",
    async run(ctx) {
      const res = await ctx.call("GET", "/supported");
      assert(res.status === 200, `HTTP ${res.status}`);
      const parsed = supportedResponseSchema.safeParse(res.json);
      assert(parsed.success, `not a SupportedResponse: ${parsed.error?.issues[0]?.message}`);
      const kind = parsed.data.kinds.find(
        (k) => k.x402Version === X402_VERSION && k.scheme === "exact" && k.network === ctx.opts.network,
      );
      assert(kind, `no kind for x402 v2 exact on ${ctx.opts.network}`);
      assert(kind.extra?.areFeesSponsored === true, "kind.extra.areFeesSponsored is not true");
      const signers = Object.entries(parsed.data.signers)
        .filter(([pattern]) => pattern === ctx.opts.network || pattern === "stellar:*")
        .flatMap(([, addrs]) => addrs);
      assert(signers.length > 0, "no signer address advertised for this network");
      ctx.signers = signers;
      if (!Array.isArray((res.json as { extensions?: unknown }).extensions)) {
        throw new Note('response has no "extensions" array; x402 v2 7.3.1 lists it as required');
      }
    },
  },
  {
    id: "verify.accepts-valid",
    title: "POST /verify accepts a correctly signed payment",
    requirement: `x402 v2 7.1 and ${SPEC}: a payment meeting every rule is valid and names the payer.`,
    profile: "x402",
    run: async (ctx) => verifyOk(ctx, await ctx.base()),
  },
  {
    id: "verify.is-read-only",
    title: "POST /verify does not consume the payment",
    requirement: "x402 v2 7.1: /verify is read-only and MUST NOT commit payment state.",
    profile: "x402",
    async run(ctx) {
      const payload = await ctx.base();
      await verifyOk(ctx, payload);
      await verifyOk(ctx, payload);
      const entry = decodeExactTransaction((payload.payload as { transaction: string }).transaction, ctx.network.passphrase).auth[0]!;
      assert(!(await isAuthorizationConsumed(ctx.server, entry)), "authorization nonce was consumed by /verify");
    },
  },
  {
    id: "verify.rejects.x402-version",
    title: "Rejects x402Version other than 2",
    requirement: `${SPEC} rule 1: x402Version MUST be 2.`,
    profile: "x402",
    async run(ctx) {
      const payload = { ...(await ctx.base()), x402Version: 1 };
      await expectRejected(ctx, payload, ctx.requirements, [Reason.invalidX402Version]);
    },
  },
  {
    id: "verify.rejects.scheme",
    title: "Rejects a scheme other than exact",
    requirement: `${SPEC} rule 1: both schemes MUST be "exact".`,
    profile: "x402",
    async run(ctx) {
      const base = await ctx.base();
      const req = { ...ctx.requirements, scheme: "upto" };
      await expectRejected(ctx, { ...base, accepted: req }, req, [Reason.unsupportedScheme, "invalid_scheme"]);
    },
  },
  {
    id: "verify.rejects.network-mismatch",
    title: "Rejects when accepted.network differs from requirements.network",
    requirement: `${SPEC} rule 1: payload.accepted.network MUST match requirements.network.`,
    profile: "x402",
    async run(ctx) {
      const base = await ctx.base();
      const other = ctx.opts.network === "stellar:testnet" ? "stellar:pubnet" : "stellar:testnet";
      await expectRejected(ctx, { ...base, accepted: { ...base.accepted, network: other } }, ctx.requirements, [
        Reason.networkMismatch,
        Reason.invalidNetwork,
      ]);
    },
  },
  {
    id: "verify.rejects.malformed-transaction",
    title: "Rejects a payload whose transaction is not valid XDR",
    requirement: `${SPEC}: payload.transaction is a base64 XDR transaction.`,
    profile: "x402",
    async run(ctx) {
      const base = await ctx.base();
      await expectRejected(ctx, { ...base, payload: { transaction: "bm90LWEtdHJhbnNhY3Rpb24=" } }, ctx.requirements, [
        Reason.malformed,
        Reason.invalidPayload,
      ]);
    },
  },
  {
    id: "verify.rejects.multiple-operations",
    title: "Rejects a transaction with more than one operation",
    requirement: `${SPEC} rule 2: exactly 1 operation of type invokeHostFunction.`,
    profile: "x402",
    async run(ctx) {
      const base = await ctx.base();
      const decoded = decodeExactTransaction((base.payload as { transaction: string }).transaction, ctx.network.passphrase);
      const op = Operation.invokeHostFunction({ func: decoded.hostFunction!, auth: decoded.auth.map((a) => a.raw) });
      const tx = new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: BASE_FEE, networkPassphrase: ctx.network.passphrase })
        .addOperation(op)
        .addOperation(Operation.bumpSequence({ bumpTo: "1" }))
        .setTimeout(60)
        .build();
      await expectRejected(ctx, { ...base, payload: { transaction: tx.toXdr() } }, ctx.requirements, [Reason.wrongOperation]);
    },
  },
  {
    id: "verify.rejects.wrong-function",
    title: "Rejects a call to a function other than transfer",
    requirement: `${SPEC} rule 2: function name MUST be "transfer" with exactly 3 arguments.`,
    profile: "x402",
    async run(ctx) {
      const base = await ctx.base();
      const tx = new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: BASE_FEE, networkPassphrase: ctx.network.passphrase })
        .addOperation(
          Operation.invokeContractFunction({
            contract: ctx.opts.asset,
            function: "approve",
            args: [
              Address.fromString(ctx.opts.payer.publicKey()).toScVal(),
              Address.fromString(ctx.opts.payTo).toScVal(),
              nativeToScVal(BigInt(ctx.opts.amount), { type: "i128" }),
              nativeToScVal(999_999_999, { type: "u32" }),
            ],
          }),
        )
        .setTimeout(60)
        .build();
      await expectRejected(ctx, { ...base, payload: { transaction: tx.toXdr() } }, ctx.requirements, [Reason.wrongFunctionName]);
    },
  },
  {
    id: "verify.rejects.wrong-asset",
    title: "Rejects a transfer on a different token contract than required",
    requirement: `${SPEC} rule 2: the contract address MUST match requirements.asset.`,
    profile: "x402",
    async run(ctx) {
      const base = await ctx.base();
      const other = Address.contract(Buffer.alloc(32, 7)).toString();
      const req = { ...ctx.requirements, asset: other };
      await expectRejected(ctx, { ...base, accepted: req }, req, [Reason.wrongAsset]);
    },
  },
  {
    id: "verify.rejects.wrong-recipient",
    title: "Rejects a transfer to someone other than payTo",
    requirement: `${SPEC} rule 2: argument 1 (to) MUST equal requirements.payTo exactly.`,
    profile: "x402",
    async run(ctx) {
      const base = await ctx.base();
      const req = { ...ctx.requirements, payTo: Keypair.random().publicKey() };
      await expectRejected(ctx, { ...base, accepted: req }, req, [Reason.wrongRecipient]);
    },
  },
  {
    id: "verify.rejects.wrong-amount",
    title: "Rejects a transfer of a different amount than required",
    requirement: `${SPEC} rule 2: argument 2 (amount) MUST equal requirements.amount exactly.`,
    profile: "x402",
    async run(ctx) {
      const base = await ctx.base();
      const req = { ...ctx.requirements, amount: (BigInt(ctx.opts.amount) + 1n).toString() };
      await expectRejected(ctx, { ...base, accepted: req }, req, [Reason.wrongAmount]);
    },
  },
  {
    id: "verify.rejects.unsigned-authorization",
    title: "Rejects an authorization entry the payer has not signed",
    requirement: `${SPEC} rule 3: the transaction MUST contain signed authorization entries for the from address.`,
    profile: "x402",
    async run(ctx) {
      const payload = await ctx.build({ skipSigning: true, skipFinalSimulation: true });
      await expectRejected(ctx, payload, ctx.requirements, [Reason.missingPayerSignature, Reason.simulationFailed]);
    },
  },
  {
    id: "verify.rejects.forged-signature",
    title: "Rejects an authorization signed by a key that is not the payer's",
    requirement: `${SPEC} rules 3 and 5: required signers have signed, and simulation succeeds.`,
    profile: "x402",
    async run(ctx) {
      const payload = await ctx.build({ signWith: Keypair.random(), skipFinalSimulation: true });
      await expectRejected(ctx, payload, ctx.requirements, [Reason.invalidPayerSignature, Reason.simulationFailed]);
    },
  },
  {
    id: "verify.rejects.tampered-arguments",
    title: "Rejects a transfer whose arguments differ from what the payer signed",
    requirement: `${SPEC} rules 3 and 5: the signed authorization must cover the call being submitted.`,
    profile: "x402",
    async run(ctx) {
      // The payer signs an authorization for 1 unit; the transaction moves the full amount.
      const payload = await ctx.build({
        skipFinalSimulation: true,
        mutateBeforeSigning: (entries) =>
          entries.map((e) => {
            // XDR values are immutable from stellar-sdk 17: rebuild the entry with the changed argument.
            const fn = xdr.expectUnionVariant(e.rootInvocation.function, "sorobanAuthorizedFunctionTypeContractFn").contractFn;
            const args = [...fn.args];
            args[2] = nativeToScVal(1n, { type: "i128" });
            return new xdr.SorobanAuthorizationEntry({
              credentials: e.credentials,
              rootInvocation: new xdr.SorobanAuthorizedInvocation({
                function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
                  new xdr.InvokeContractArgs({ contractAddress: fn.contractAddress, functionName: fn.functionName, args }),
                ),
                subInvocations: e.rootInvocation.subInvocations,
              }),
            });
          }),
      });
      await expectRejected(ctx, payload, ctx.requirements, [Reason.authInvocationMismatch, Reason.simulationFailed]);
    },
  },
  {
    id: "verify.rejects.expiration-too-far",
    title: "Rejects an authorization that outlives maxTimeoutSeconds",
    requirement: `${SPEC} rule 3: expiration MUST NOT exceed currentLedger + ceil(maxTimeoutSeconds / estimatedLedgerSeconds).`,
    profile: "x402",
    async run(ctx) {
      const latest = (await ctx.server.getLatestLedger()).sequence;
      const payload = await ctx.build({ expirationLedger: latest + 5_000 });
      await expectRejected(ctx, payload, ctx.requirements, [Reason.expirationTooFar]);
    },
  },
  {
    id: "verify.rejects.sub-invocations",
    title: "Rejects an authorization that also authorizes nested calls",
    requirement: `${SPEC} rule 3: rootInvocation MUST NOT contain subInvocations.`,
    profile: "x402",
    async run(ctx) {
      const payload = await ctx.build({
        skipFinalSimulation: true,
        mutateBeforeSigning: (entries) =>
          entries.map((e) => {
            // XDR values are immutable from stellar-sdk 17: rebuild the entry with the nested call.
            const root = e.rootInvocation;
            const nested = new xdr.SorobanAuthorizedInvocation({ function: root.function, subInvocations: [] });
            return new xdr.SorobanAuthorizationEntry({
              credentials: e.credentials,
              rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: root.function, subInvocations: [nested] }),
            });
          }),
      });
      await expectRejected(ctx, payload, ctx.requirements, [Reason.hasSubInvocations, Reason.simulationFailed]);
    },
  },
  {
    id: "verify.rejects.facilitator-as-source",
    title: "Rejects a transaction that names the facilitator as its source",
    requirement: `${SPEC} rule 4: the client-provided transaction source MUST NOT be the facilitator's address.`,
    profile: "x402",
    async run(ctx) {
      const signer = ctx.signers[0];
      if (!signer) throw new Skip("no signer advertised by /supported");
      const payload = await ctx.build({ txSource: signer, skipFinalSimulation: true });
      await expectRejected(ctx, payload, ctx.requirements, [Reason.unsafeSource]);
    },
  },
  {
    id: "settle.rejects-invalid",
    title: "POST /settle refuses an invalid payment and broadcasts nothing",
    requirement: `${SPEC} flow step 10: /settle MUST perform full verification independently.`,
    profile: "x402",
    async run(ctx) {
      const base = await ctx.base();
      const req = { ...ctx.requirements, amount: (BigInt(ctx.opts.amount) + 1n).toString() };
      const res = await ctx.call("POST", "/settle", ctx.body({ ...base, accepted: req }, req));
      assert(res.status < 500, `server error ${res.status}`);
      const parsed = settleResponseSchema.safeParse(res.json);
      assert(parsed.success, "response is not a SettleResponse");
      assert(parsed.data.success === false, "facilitator settled a payment for the wrong amount");
      assert(parsed.data.transaction === "", "transaction must be empty when nothing was broadcast");
      assert(typeof parsed.data.errorReason === "string" && parsed.data.errorReason.length > 0, "no errorReason");
    },
  },
  {
    id: "settle.settles-valid",
    title: "POST /settle settles a valid payment on-chain with sponsored fees",
    requirement: `${SPEC} settlement logic: the facilitator rebuilds the transaction with its own source account and fee, submits, and confirms. Response carries the 64-hex transaction hash and the payer.`,
    profile: "x402",
    movesFunds: true,
    async run(ctx) {
      const payload = await ctx.build();
      const res = await ctx.call("POST", "/settle", ctx.body(payload));
      assert(res.status === 200, `HTTP ${res.status}: ${JSON.stringify(res.json).slice(0, 300)}`);
      const parsed = settleResponseSchema.safeParse(res.json);
      assert(parsed.success, "response is not a SettleResponse");
      assert(parsed.data.success, `settlement failed: ${parsed.data.errorReason} ${parsed.data.errorMessage ?? ""}`);
      assert(parsed.data.network === ctx.opts.network, `network is "${parsed.data.network}"`);
      assert(parsed.data.payer === ctx.opts.payer.publicKey(), "payer must be the client's address, not the facilitator's");
      const observation = await assertSettledOnChain(ctx, payload, parsed.data.transaction);
      ctx.state.settledPayload = payload;
      if (observation) throw new Note(observation);
    },
  },
  {
    id: "settle.rejects-replay",
    title: "POST /settle refuses a payment that has already settled",
    requirement: "x402 v2 10.1 replay prevention: one authorization buys one settlement.",
    profile: "x402",
    movesFunds: true,
    async run(ctx) {
      const payload = ctx.state.settledPayload;
      if (!payload) throw new Skip("depends on settle.settles-valid");
      const res = await ctx.call("POST", "/settle", ctx.body(payload));
      assert(res.status < 500, `server error ${res.status}`);
      const parsed = settleResponseSchema.safeParse(res.json);
      assert(parsed.success, "response is not a SettleResponse");
      assert(parsed.data.success === false, "facilitator reported success for a replayed payment");
    },
  },
  {
    id: "verify.rejects-settled",
    title: "POST /verify refuses a payment that has already settled",
    requirement: `${SPEC} rule 5: the facilitator MUST re-simulate against current ledger state.`,
    profile: "x402",
    movesFunds: true,
    async run(ctx) {
      const payload = ctx.state.settledPayload;
      if (!payload) throw new Skip("depends on settle.settles-valid");
      await expectRejected(ctx, payload, ctx.requirements, [Reason.simulationFailed]);
    },
  },
  // ----------------------------------------------------------- mesh profile
  {
    id: "mesh.health.shape",
    title: "GET /x402/v1/health reports status, version and last settlement time",
    requirement: "Relay Mesh 8.1: { status: ok|degraded|down, version, last_settlement_ts }.",
    profile: "mesh",
    async run(ctx) {
      const res = await ctx.call("GET", "/x402/v1/health");
      assert(res.status === 200 || res.status === 503, `HTTP ${res.status}`);
      const parsed = meshHealthResponseSchema.safeParse(res.json);
      assert(parsed.success, `not a health response: ${parsed.error?.issues[0]?.path.join(".")} ${parsed.error?.issues[0]?.message}`);
      assert(parsed.data.status !== "down", "node reports status down");
    },
  },
  {
    id: "mesh.verify.issues-ref",
    title: "POST /x402/v1/verify returns verified and a settlement_ref",
    requirement: "Relay Mesh 8.1: { verified, reason?, settlement_ref }.",
    profile: "mesh",
    async run(ctx) {
      const res = await ctx.call("POST", "/x402/v1/verify", ctx.body(await ctx.base()));
      assert(res.status === 200, `HTTP ${res.status}`);
      const parsed = meshVerifyResponseSchema.safeParse(res.json);
      assert(parsed.success, "not a mesh verify response");
      assert(parsed.data.verified, `valid payment rejected: ${parsed.data.reason}`);
      assert(parsed.data.settlement_ref.length > 0, "settlement_ref is empty");
    },
  },
  {
    id: "mesh.verify.rejects-invalid",
    title: "POST /x402/v1/verify rejects an invalid payment with a reason and no ref",
    requirement: "Relay Mesh 8.1: a rejected proof has verified=false, a reason, and no usable settlement_ref.",
    profile: "mesh",
    async run(ctx) {
      const base = await ctx.base();
      const req = { ...ctx.requirements, payTo: Keypair.random().publicKey() };
      const res = await ctx.call("POST", "/x402/v1/verify", ctx.body({ ...base, accepted: req }, req));
      assert(res.status < 500, `server error ${res.status}`);
      const parsed = meshVerifyResponseSchema.safeParse(res.json);
      assert(parsed.success, "not a mesh verify response");
      assert(parsed.data.verified === false, "accepted a payment to the wrong recipient");
      assert(parsed.data.settlement_ref === "", "issued a settlement_ref for a rejected payment");
      assert(typeof parsed.data.reason === "string" && parsed.data.reason.length > 0, "no reason given");
    },
  },
  {
    id: "mesh.settle.unknown-ref",
    title: "POST /x402/v1/settle fails for an unknown settlement_ref",
    requirement: "Relay Mesh 8.1: settle acts only on a ref issued by this node's verify.",
    profile: "mesh",
    async run(ctx) {
      const res = await ctx.call("POST", "/x402/v1/settle", { settlement_ref: "sr_does_not_exist" });
      assert(res.status < 500, `server error ${res.status}`);
      const parsed = meshSettleResponseSchema.safeParse(res.json);
      assert(parsed.success, "not a mesh settle response");
      assert(parsed.data.status === "failed", `status is ${parsed.data.status}`);
      assert(parsed.data.soroban_tx_hash === "", "hash must be empty when nothing was submitted");
    },
  },
  {
    id: "mesh.settle.confirms",
    title: "POST /x402/v1/settle settles the referenced payment on-chain",
    requirement: "Relay Mesh 8.1: { soroban_tx_hash, status: submitted|confirmed|failed }.",
    profile: "mesh",
    movesFunds: true,
    async run(ctx) {
      const payload = await ctx.build();
      const verify = meshVerifyResponseSchema.parse((await ctx.call("POST", "/x402/v1/verify", ctx.body(payload))).json);
      assert(verify.verified, `verify failed: ${verify.reason}`);
      const before = Date.now();
      const res = await ctx.call("POST", "/x402/v1/settle", { settlement_ref: verify.settlement_ref });
      assert(res.status === 200, `HTTP ${res.status}: ${JSON.stringify(res.json).slice(0, 300)}`);
      const parsed = meshSettleResponseSchema.safeParse(res.json);
      assert(parsed.success, "not a mesh settle response");
      assert(parsed.data.status === "confirmed", `status is ${parsed.data.status} (${parsed.data.reason ?? "no reason"})`);
      const observation = await assertSettledOnChain(ctx, payload, parsed.data.soroban_tx_hash);
      ctx.state.meshSettledAt = before;
      ctx.state.meshUsedRef = verify.settlement_ref;
      if (observation) throw new Note(observation);
    },
  },
  {
    id: "mesh.settle.ref-single-use",
    title: "A settlement_ref cannot produce a second confirmed settlement",
    requirement: "Relay Mesh 8.1 with x402 v2 10.1: one proof, one settlement.",
    profile: "mesh",
    movesFunds: true,
    async run(ctx) {
      if (!ctx.state.meshUsedRef) throw new Skip("depends on mesh.settle.confirms");
      const res = await ctx.call("POST", "/x402/v1/settle", { settlement_ref: ctx.state.meshUsedRef });
      assert(res.status < 500, `server error ${res.status}`);
      const parsed = meshSettleResponseSchema.safeParse(res.json);
      assert(parsed.success, "not a mesh settle response");
      assert(parsed.data.status !== "confirmed", "a used settlement_ref was confirmed again");
    },
  },
  {
    id: "mesh.health.last-settlement",
    title: "Health reports the time of the latest settlement",
    requirement: "Relay Mesh 8.1: last_settlement_ts reflects the node's most recent confirmed settlement.",
    profile: "mesh",
    movesFunds: true,
    async run(ctx) {
      if (!ctx.state.meshSettledAt) throw new Skip("depends on mesh.settle.confirms");
      const parsed = meshHealthResponseSchema.parse((await ctx.call("GET", "/x402/v1/health")).json);
      assert(parsed.last_settlement_ts !== null, "last_settlement_ts is null after a settlement");
      assert(
        Date.parse(parsed.last_settlement_ts) >= ctx.state.meshSettledAt - 2_000,
        `last_settlement_ts ${parsed.last_settlement_ts} predates the settlement just made`,
      );
    },
  },
];

/** A report row for a case or record that is listed but never run (SPEC 1.8). */
function unscoredRow(id: string, title: string, requirement: string, reason: string): CaseResult {
  return { id, title, requirement, status: "skip", detail: `unscored: ${reason}`, durationMs: 0 };
}

/**
 * Which records a run sends to the target, and the unscored report rows (SPEC 1.4, 1.8). The coded cases
 * the selection includes (`x402`: x402-coded; `mesh`: all) each get exactly one row: run when their record
 * is valid, active and of a matching profile, unscored with the reason otherwise. A record with no coded
 * case is an unscored row in reports whose selection includes its profile (every report if unreadable).
 */
export function planCases(profile: Profile, loaded: LoadedRecords): { run: CaseRecord[]; unscored: CaseResult[] } {
  const run: CaseRecord[] = [];
  const unscored: CaseResult[] = [];
  const unscoredId = (u: LoadedRecords["unscored"][number]) => u.id ?? u.file.replace(/\.yaml$/, "");
  for (const c of CASES) {
    if (profile !== "mesh" && c.profile !== "x402") continue;
    const rec = loaded.records.find((r) => r.id === c.id);
    const bad = loaded.unscored.filter((u) => unscoredId(u) === c.id);
    const recordProfileMatches = rec !== undefined && (c.profile === "mesh") === (rec.profile === "mesh");
    let reason: string | undefined;
    const errors = bad.flatMap((u) => u.errors);
    if (errors.length > 0) reason = errors.every((e) => e.startsWith("status: tentative")) ? "record tentative" : `record invalid: ${errors[0]}`;
    else if (!rec) reason = "no record";
    else if (rec.status === "deprecated") reason = "record deprecated";
    else if (!recordProfileMatches) reason = `record profile ${rec.profile} does not match the suite profile ${c.profile}`;
    if (reason === undefined) run.push(rec!);
    else unscored.push(unscoredRow(c.id, c.title, c.requirement, reason));
  }
  const selects = (p: string | undefined) => p === undefined || profile === "mesh" || p !== "mesh";
  const uncoded = [
    ...loaded.records.map((r) => ({ id: r.id, profile: r.profile as string | undefined })),
    ...loaded.unscored.map((u) => ({ id: unscoredId(u), profile: u.profile })),
  ];
  const listed = new Set<string>();
  for (const r of uncoded) {
    if (CASES.some((c) => c.id === r.id) || listed.has(r.id) || !selects(r.profile)) continue;
    listed.add(r.id);
    unscored.push(unscoredRow(r.id, r.id, "Case record is unscored (docs/scoreboard/SPEC.md 1.8).", "no code for this record"));
  }
  return { run, unscored };
}

/** The cases a run sends, in suite order, each with its implementation (planCases runs only coded cases). */
function plannedCases(run: CaseRecord[]): Array<{ record: CaseRecord; impl: Case }> {
  return CASES.flatMap((impl) => {
    const record = run.find((r) => r.id === impl.id);
    return record ? [{ record, impl }] : [];
  });
}

/** Freezes `value` and everything reachable from it, in place. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

let defaultRecords: LoadedRecords | undefined;
/** The records in `CASES_DIR`, read once per process, deeply frozen and shared by every caller (REVIEW-sec F9, B1-5). */
function defaultRecordSet(): LoadedRecords {
  defaultRecords ??= deepFreeze(loadRecords(CASES_DIR));
  return defaultRecords;
}

export function listCases(profile: Profile): Array<Pick<Case, "id" | "title" | "requirement" | "profile">> {
  return plannedCases(planCases(profile, defaultRecordSet()).run).map(({ record, impl }) => ({
    id: record.id,
    title: impl.title,
    requirement: impl.requirement,
    profile: impl.profile,
  }));
}

/** Runs the suite against one facilitator and returns a full report. `deps`: see `ConformanceDeps`. */
export async function runConformance(opts: ConformanceOptions, deps?: ConformanceDeps): Promise<ConformanceReport> {
  if (opts.payTo === opts.payer.publicKey()) throw new Error("payTo must differ from the payer");
  if (deps && !deps.build) throw new Error("deps.build is required when deps are given");
  const target = trimTrailingSlash(opts.target);
  const network = networkConfig(opts.network, { rpcUrl: opts.rpcUrl, horizonUrl: opts.horizonUrl });
  const server = deps?.rpc ?? rpcServer(network);
  const buildPayment = deps?.build ?? buildExactPayment;
  // Three samples; the slowest is the planning figure. The first opens a new
  // connection, and on a lossy link that is the slow one, so it must count.
  let rpcRoundTripMs = 0;
  for (let i = 0; i < 3; i++) {
    const asked = Date.now();
    await server.getLatestLedger();
    rpcRoundTripMs = Math.max(rpcRoundTripMs, Date.now() - asked);
  }
  const maxTimeoutSeconds = opts.maxTimeoutSeconds ?? paymentLifetime(rpcRoundTripMs);
  const requirements: PaymentRequirements = {
    scheme: "exact",
    network: opts.network,
    amount: opts.amount,
    asset: opts.asset,
    payTo: opts.payTo,
    maxTimeoutSeconds,
    extra: { areFeesSponsored: true },
  };
  const timeout = opts.requestTimeoutMs ?? Math.max(90_000, maxTimeoutSeconds * 1_000 + 30_000);
  let baseCache: { payload: PaymentPayload; expirationLedger: number } | undefined;
  /** Longest case so far. A reused payment must outlive at least two more of those. */
  let slowestCaseMs = 0;

  const ctx: Ctx = {
    opts,
    network,
    server,
    requirements,
    signers: [],
    transactions: [],
    state: {},
    async call(method, path, body) {
      // Read-only calls are retried when the request fails in transit. A settle
      // is sent once: its outcome must be judged from the single attempt.
      const readOnly = method === "GET" || path.endsWith("/verify");
      const send = deps?.fetch ?? fetch;
      for (let attempt = 0; ; attempt++) {
        try {
          const res = await send(`${target}${path}`, {
            method,
            headers: {
              accept: "application/json",
              ...(body !== undefined ? { "content-type": "application/json" } : {}),
              ...opts.headers,
            },
            body: body !== undefined ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(timeout),
          });
          const text = await res.text();
          try {
            return { status: res.status, json: JSON.parse(text) };
          } catch {
            return { status: res.status, json: { raw: text.slice(0, 200) } };
          }
        } catch (err) {
          if (!readOnly || attempt >= 2) throw err;
          await new Promise((r) => setTimeout(r, 1_000 * (attempt + 1)));
        }
      }
    },
    async build(overrides, req = requirements) {
      // Building a probe only reads from the RPC; a transient RPC failure here
      // says nothing about the facilitator under test, so try again.
      for (let attempt = 0; ; attempt++) {
        try {
          const built = await buildPayment({
            requirements: req,
            payer: opts.payer,
            network,
            server,
            resource: { url: "https://conformance.relay-mesh.invalid/probe", description: "Relay Mesh conformance probe" },
            overrides,
          });
          return built.paymentPayload;
        } catch (err) {
          if (attempt >= 2) throw err;
          await new Promise((r) => setTimeout(r, 1_500));
        }
      }
    },
    async base() {
      const latest = (await server.getLatestLedger()).sequence;
      let cached = baseCache;
      const margin = Math.max(5, Math.ceil((2 * slowestCaseMs) / 5_000) + 2);
      if (!cached || cached.expirationLedger - latest < margin) {
        const built = await buildPayment({ requirements, payer: opts.payer, network, server });
        cached = { payload: built.paymentPayload, expirationLedger: built.expirationLedger };
        baseCache = cached;
      }
      return structuredClone(cached.payload);
    },
    body(payload, req = requirements) {
      return { x402Version: payload.x402Version, paymentPayload: payload, paymentRequirements: req };
    },
  };

  const startedAt = new Date();
  const results: CaseResult[] = [];
  const plan = planCases(opts.profile, deps?.records ?? defaultRecordSet());
  const selected = plannedCases(plan.run);
  for (const [index, { impl: c }] of selected.entries()) {
    opts.onCaseStart?.({ id: c.id, title: c.title, index, total: selected.length });
    const started = Date.now();
    const result: CaseResult = { id: c.id, title: c.title, requirement: c.requirement, status: "pass", durationMs: 0 };
    if (c.movesFunds && opts.settle === false) {
      result.status = "skip";
      result.detail = "settlement cases disabled";
    } else {
      try {
        await c.run(ctx);
      } catch (err) {
        if (err instanceof Skip) {
          result.status = "skip";
          result.detail = err.message;
        } else if (err instanceof Note) {
          result.note = err.message;
        } else {
          result.status = "fail";
          result.detail = (err as Error).message.split("\n")[0];
        }
      }
    }
    result.durationMs = Date.now() - started;
    slowestCaseMs = Math.max(slowestCaseMs, result.durationMs);
    results.push(result);
    opts.onCase?.(result);
  }
  // Unscored records are listed with their reason and never yield a verdict (SPEC 1.8).
  for (const row of plan.unscored) {
    results.push(row);
    opts.onCase?.(row);
  }

  const counts = { pass: 0, fail: 0, skip: 0 };
  for (const r of results) counts[r.status] += 1;
  return {
    specVersion: SPEC_VERSION,
    target,
    profile: opts.profile,
    network: opts.network,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    // A run passes only if nothing failed and nothing was skipped.
    passed: counts.fail === 0 && counts.skip === 0,
    counts,
    cases: results,
    transactions: ctx.transactions,
    conditions: { rpcRoundTripMs, maxTimeoutSeconds },
  };
}

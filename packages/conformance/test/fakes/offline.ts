// SPDX-License-Identifier: Apache-2.0
// Offline fakes for the conformance runner (XST-007b1). Everything here runs in-process:
// a fake chain behind an RpcLike-shaped object (pattern: packages/facilitator/test/verify.test.ts:52-77),
// an offline payment builder modelled on packages/stellar/test/fixtures.ts, and an honest fake
// facilitator that answers GET /supported, POST /verify and POST /settle with the x402 v2 shapes of
// docs/scoreboard/spec-snapshot/x402-specification-v2.md (5.3.2, 5.4.2, 7.1, 7.2, 7.3).
// Keys are throwaway Keypair.random() values made per run; nothing here holds a secret.
import { randomBytes, randomInt } from "node:crypto";
import {
  Account,
  Address,
  authorizeEntry,
  BASE_FEE,
  Keypair,
  nativeToScVal,
  Operation,
  type rpc,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { type ExactStellarPayload, type PaymentPayload, type PaymentRequirements, Reason, X402_VERSION } from "@relay-mesh/protocol";
import {
  type BuildExactPaymentOptions,
  type BuiltExactPayment,
  checkPayerSignature,
  type DecodedAuthEntry,
  decodeExactTransaction,
  networkConfig,
  nonceLedgerKey,
  NULL_ACCOUNT,
  scValsEqual,
} from "@relay-mesh/stellar";

export const NETWORK = "stellar:testnet";
export const PASSPHRASE = networkConfig(NETWORK).passphrase;
/** scheme_exact_stellar.md:28,132: "fallback to `5` seconds" for estimatedLedgerSeconds. */
export const LEDGER_SECONDS_FALLBACK = 5;

/** Hosts a fake may be asked for. Anything else is an off-machine request and fails the test. */
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
export const isLoopback = (url: string): boolean => {
  try {
    return LOOPBACK.has(new URL(url).hostname);
  } catch {
    return false;
  }
};

/** Per-run throwaway parties and randomised inputs (amount 1000-1999 stroops, contract answer 9). */
export interface RunParties {
  payer: Keypair;
  payTo: string;
  facilitator: Keypair;
  asset: string;
  amount: string;
}

export function freshParties(): RunParties {
  return {
    payer: Keypair.random(),
    payTo: Keypair.random().publicKey(),
    facilitator: Keypair.random(),
    asset: Address.contract(randomBytes(32)).toString(),
    amount: String(randomInt(1000, 2000)),
  };
}

const nonceKey = (address: string, nonce: bigint) => nonceLedgerKey(address, nonce).toXdr("base64");

/** A fake Stellar testnet: a fixed latest ledger, consumed nonces and settled transactions. */
export class FakeChain {
  readonly latest = randomInt(100_000, 900_000);
  readonly calls: string[] = [];
  /** Hashes of the transactions settled on this chain, in order. */
  readonly settledHashes: string[] = [];
  private readonly consumed = new Map<string, number>();
  private readonly txs = new Map<string, xdr.TransactionEnvelope>();

  isConsumed(entry: DecodedAuthEntry): boolean {
    if (!entry.address || entry.nonce === undefined) return false;
    return this.consumed.has(nonceKey(entry.address, entry.nonce));
  }

  /** Records a settlement: the nonce is consumed and the envelope is findable by hash. */
  commit(entry: DecodedAuthEntry, hash: string, envelope: xdr.TransactionEnvelope): void {
    this.consumed.set(nonceKey(entry.address!, entry.nonce!), entry.signatureExpirationLedger ?? this.latest);
    this.txs.set(hash, envelope);
    this.settledHashes.push(hash);
  }

  /** The RPC surface the runner reads (getLatestLedger, getLedgerEntries, getTransaction). */
  rpc(): rpc.Server {
    const chain = this;
    const server = {
      async getLatestLedger() {
        chain.calls.push("getLatestLedger");
        return { id: "fake", sequence: chain.latest, protocolVersion: 23 };
      },
      async getLedgerEntries(...keys: xdr.LedgerKey[]) {
        chain.calls.push("getLedgerEntries");
        const entries = keys
          .map((k) => ({ k, live: chain.consumed.get(k.toXdr("base64")) }))
          .filter((e) => e.live !== undefined)
          .map((e) => ({ key: e.k, liveUntilLedgerSeq: e.live }));
        return { latestLedger: chain.latest, entries };
      },
      async getTransaction(hash: string) {
        chain.calls.push("getTransaction");
        const envelopeXdr = chain.txs.get(hash);
        if (!envelopeXdr) return { status: "NOT_FOUND", latestLedger: chain.latest };
        return { status: "SUCCESS", txHash: hash, latestLedger: chain.latest, ledger: chain.latest, envelopeXdr };
      },
    };
    return server as unknown as rpc.Server;
  }
}

/**
 * Offline stand-in for buildExactPayment: a `transfer(from, to, amount)` call with one auth entry,
 * signed by the payer with expiration latest + ceil(maxTimeoutSeconds / 5) (scheme_exact_stellar.md:28),
 * honouring the overrides the suite uses for its probes. A fresh random nonce per build.
 */
export function fakeBuilder(chain: FakeChain): {
  build: (o: BuildExactPaymentOptions) => Promise<BuiltExactPayment>;
  calls: number;
  nonces: Set<bigint>;
} {
  const state = {
    calls: 0,
    nonces: new Set<bigint>(),
    async build(o: BuildExactPaymentOptions): Promise<BuiltExactPayment> {
      state.calls += 1;
      const req = o.requirements;
      const ov = o.overrides ?? {};
      const payer = o.payer as Keypair;
      const passphrase = o.network.passphrase;
      const token = ov.asset ?? req.asset;
      const to = ov.to ?? req.payTo;
      const amount = ov.amount ?? BigInt(req.amount);
      const expirationLedger = ov.expirationLedger ?? chain.latest + Math.ceil(req.maxTimeoutSeconds / LEDGER_SECONDS_FALLBACK);
      const nonce = BigInt(`0x${randomBytes(8).toString("hex")}`) & 0x7fff_ffff_ffff_ffffn;
      state.nonces.add(nonce);
      const args = [
        Address.fromString(payer.publicKey()).toScVal(),
        Address.fromString(to).toScVal(),
        nativeToScVal(amount, { type: "i128" }),
      ];
      const call = () =>
        new xdr.InvokeContractArgs({ contractAddress: Address.fromString(token).toScAddress(), functionName: "transfer", args });
      let entries = [
        new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
            new xdr.SorobanAddressCredentials({
              address: Address.fromString(payer.publicKey()).toScAddress(),
              nonce: xdr.Int64.fromString(nonce.toString()),
              signatureExpirationLedger: 0,
              signature: xdr.ScVal.scvVoid(),
            }),
          ),
          rootInvocation: new xdr.SorobanAuthorizedInvocation({
            function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call()),
            subInvocations: [],
          }),
        }),
      ];
      if (ov.mutateBeforeSigning) entries = ov.mutateBeforeSigning(entries);
      if (!ov.skipSigning) {
        entries = await Promise.all(entries.map((e) => authorizeEntry(e, ov.signWith ?? payer, expirationLedger, passphrase)));
      }
      if (ov.mutateAuth) entries = ov.mutateAuth(entries);
      const transaction = new TransactionBuilder(new Account(ov.txSource ?? NULL_ACCOUNT, "0"), {
        fee: BASE_FEE,
        networkPassphrase: passphrase,
      })
        .addOperation(Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(call()), auth: entries }))
        .setTimeout(60)
        .build()
        .toXdr();
      const paymentPayload: PaymentPayload<ExactStellarPayload> = {
        x402Version: X402_VERSION,
        ...(o.resource ? { resource: o.resource } : {}),
        accepted: req,
        payload: { transaction },
      };
      return { paymentPayload, expirationLedger, nonces: [nonce] };
    },
  };
  return state;
}

type Check = { ok: true; payer: string; entry: DecodedAuthEntry; transaction: string } | { ok: false; reason: string };

export interface FakeRequest {
  method: string;
  url: string;
  path: string;
  body?: unknown;
}

/**
 * Honest fake facilitator. Applies the scheme_exact_stellar.md verification rules offline (version,
 * scheme, network, one invokeHostFunction transfer, asset/recipient/amount, sources, signed auth for
 * the call, no sub-invocations, expiration bound, nonce not consumed), and settles on the fake chain
 * with its own source account (fees sponsored). Reason codes come from `Reason` in @relay-mesh/protocol.
 */
export function honestFacilitator(chain: FakeChain, parties: RunParties) {
  const facilitator = parties.facilitator.publicKey();
  const reasons: string[] = [];

  function check(body: unknown): Check {
    const b = body as { x402Version?: unknown; paymentPayload?: PaymentPayload; paymentRequirements?: PaymentRequirements };
    const pp = b?.paymentPayload;
    const req = b?.paymentRequirements;
    if (!pp || !req) return { ok: false, reason: Reason.invalidPayload };
    if (b.x402Version !== X402_VERSION || pp.x402Version !== X402_VERSION) return { ok: false, reason: Reason.invalidX402Version };
    if (pp.accepted?.scheme !== "exact" || req.scheme !== "exact") return { ok: false, reason: Reason.unsupportedScheme };
    if (req.network !== NETWORK || pp.accepted.network !== req.network) return { ok: false, reason: Reason.networkMismatch };
    const txXdr = (pp.payload as { transaction?: unknown })?.transaction;
    if (typeof txXdr !== "string") return { ok: false, reason: Reason.invalidPayload };
    let d: ReturnType<typeof decodeExactTransaction>;
    try {
      d = decodeExactTransaction(txXdr, PASSPHRASE);
    } catch {
      return { ok: false, reason: Reason.malformed };
    }
    if (d.operationCount !== 1 || d.operationType !== "invokeHostFunction") return { ok: false, reason: Reason.wrongOperation };
    if (!d.call || !d.transfer) return { ok: false, reason: Reason.wrongFunctionName };
    if (d.call.contract !== req.asset) return { ok: false, reason: Reason.wrongAsset };
    if (d.transfer.to !== req.payTo) return { ok: false, reason: Reason.wrongRecipient };
    if (d.transfer.amount !== BigInt(req.amount)) return { ok: false, reason: Reason.wrongAmount };
    if (d.txSource === facilitator || d.opSource === facilitator) return { ok: false, reason: Reason.unsafeSource };
    const entry = d.auth[0];
    if (d.auth.length !== 1 || !entry) return { ok: false, reason: Reason.noAuthEntries };
    if (entry.address !== d.transfer.from) return { ok: false, reason: Reason.missingPayerSignature };
    if (!entry.signed) return { ok: false, reason: Reason.missingPayerSignature };
    if (checkPayerSignature(entry, PASSPHRASE) !== "valid") return { ok: false, reason: Reason.invalidPayerSignature };
    if (entry.subInvocationCount > 0) return { ok: false, reason: Reason.hasSubInvocations };
    const inv = entry.invocation;
    if (!inv || inv.contract !== d.call.contract || inv.functionName !== d.call.functionName || !scValsEqual(inv.args, d.call.args)) {
      return { ok: false, reason: Reason.authInvocationMismatch };
    }
    const bound = chain.latest + Math.ceil(req.maxTimeoutSeconds / LEDGER_SECONDS_FALLBACK);
    if ((entry.signatureExpirationLedger ?? 0) > bound) return { ok: false, reason: Reason.expirationTooFar };
    if (chain.isConsumed(entry)) return { ok: false, reason: Reason.simulationFailed };
    return { ok: true, payer: d.transfer.from, entry, transaction: txXdr };
  }

  function settle(c: Extract<Check, { ok: true }>): string {
    const inner = decodeExactTransaction(c.transaction, PASSPHRASE);
    const rebuilt = new TransactionBuilder(new Account(facilitator, "1"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
      .addOperation(Operation.invokeHostFunction({ func: inner.hostFunction!, auth: inner.auth.map((a) => a.raw) }))
      .setTimeout(60)
      .build();
    rebuilt.sign(parties.facilitator);
    const hash = Buffer.from(rebuilt.hash()).toString("hex");
    chain.commit(c.entry, hash, rebuilt.toEnvelope());
    return hash;
  }

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  async function handle(req: FakeRequest): Promise<Response> {
    if (req.method === "GET" && req.path === "/supported") {
      return json(200, {
        kinds: [{ x402Version: X402_VERSION, scheme: "exact", network: NETWORK, extra: { areFeesSponsored: true } }],
        extensions: [],
        signers: { "stellar:*": [facilitator] },
      });
    }
    if (req.method === "POST" && req.path === "/verify") {
      const c = check(req.body);
      if (!c.ok) {
        reasons.push(c.reason);
        return json(200, { isValid: false, invalidReason: c.reason });
      }
      return json(200, { isValid: true, payer: c.payer });
    }
    if (req.method === "POST" && req.path === "/settle") {
      const c = check(req.body);
      if (!c.ok) {
        reasons.push(c.reason);
        return json(200, { success: false, errorReason: c.reason, transaction: "", network: NETWORK });
      }
      return json(200, { success: true, payer: c.payer, transaction: settle(c), network: NETWORK });
    }
    return json(404, { error: "not found" });
  }

  return { handle, reasons };
}

/**
 * An injected `fetch` that serves `handle` for loopback URLs only. A request to any other host is
 * recorded in `offLoopback` and rejected, so a test can assert the list is empty.
 */
export function loopbackFetch(handle: (req: FakeRequest) => Promise<Response>) {
  const requests: FakeRequest[] = [];
  const offLoopback: string[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (!isLoopback(url)) {
      offLoopback.push(url);
      throw new TypeError(`fake fetch: refused non-loopback request to ${url}`);
    }
    let raw: string | undefined;
    if (typeof init?.body === "string") raw = init.body;
    else if (input instanceof Request) raw = await input.text();
    const body = raw ? (JSON.parse(raw) as unknown) : undefined;
    const req: FakeRequest = { method, url, path: new URL(url).pathname, body };
    requests.push(req);
    return handle(req);
  };
  return { fetch: fetchFn as typeof fetch, requests, offLoopback };
}

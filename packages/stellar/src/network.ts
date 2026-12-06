// SPDX-License-Identifier: Apache-2.0
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { Account, Asset, Keypair, Networks, rpc, xdr } from "@stellar/stellar-sdk";
import { STELLAR_PUBNET, STELLAR_TESTNET } from "@relay-mesh/protocol";

/**
 * Node races IPv6 against IPv4 and gives each connection attempt 250 ms. A
 * link whose round trip to the RPC is longer than that (measured here: 250 to
 * 450 ms) can then never connect: every new connection fails with ETIMEDOUT,
 * which `fetch` reports as "fetch failed". Every process that talks to the
 * chain imports this module, so the budget is raised here rather than through
 * a launcher flag that some entry points would not get.
 */
export const CONNECT_ATTEMPT_MS = Number(process.env.RELAYMESH_CONNECT_ATTEMPT_MS ?? 3_000);
setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_MS);

export interface NetworkConfig {
  /** CAIP-2 id. */
  network: string;
  passphrase: string;
  rpcUrl: string;
  horizonUrl: string;
}

const DEFAULTS: Record<string, Omit<NetworkConfig, "network">> = {
  [STELLAR_TESTNET]: {
    passphrase: Networks.TESTNET,
    rpcUrl: "https://soroban-testnet.stellar.org",
    horizonUrl: "https://horizon-testnet.stellar.org",
  },
  [STELLAR_PUBNET]: {
    passphrase: Networks.PUBLIC,
    // Mainnet has no SDF-operated public RPC; operators must configure one.
    rpcUrl: "",
    horizonUrl: "https://horizon.stellar.org",
  },
};

export function isStellarNetwork(network: string): boolean {
  return network in DEFAULTS;
}

export function networkConfig(
  network: string,
  overrides: { rpcUrl?: string; horizonUrl?: string } = {},
): NetworkConfig {
  const base = DEFAULTS[network];
  if (!base) throw new Error(`Unknown Stellar network: ${network}`);
  const cfg = {
    network,
    passphrase: base.passphrase,
    rpcUrl: overrides.rpcUrl || base.rpcUrl,
    horizonUrl: overrides.horizonUrl || base.horizonUrl,
  };
  if (!cfg.rpcUrl) throw new Error(`${network} requires an explicit RPC URL`);
  return cfg;
}

const RETRIED_METHODS = new Set([
  "getLatestLedger",
  "simulateTransaction",
  "getLedgerEntries",
  "getEvents",
  "getTransaction",
  // Safe to repeat: the network deduplicates by transaction hash.
  "sendTransaction",
]);

const RETRY_STATUSES = new Set([429, 502, 503, 504]);

/** A failure to get a usable answer, as opposed to an answer from the RPC server. */
export function isTransportError(err: unknown): boolean {
  // The SDK throws a TypeError when the RPC returns a body without a result
  // (seen under rate limiting). The call itself was never answered.
  if (err instanceof TypeError) return true;
  const e = err as { message?: string; code?: string; response?: { status?: number }; cause?: { code?: string } };
  // An overloaded or restarting RPC answers 429, 502, 503 or 504. That is a
  // gateway saying "not now", not the RPC's verdict on the request.
  if (e.response !== undefined) return RETRY_STATUSES.has(Number(e.response?.status));
  const text = `${e.message ?? ""} ${e.code ?? ""} ${e.cause?.code ?? ""}`;
  return /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|socket hang up|network|timeout|UND_ERR/i.test(text);
}

/** The RPC answered, and the account is not on the ledger. */
export class AccountNotFoundError extends Error {
  constructor(readonly address: string) {
    super(`Account not found: ${address}`);
    this.name = "AccountNotFoundError";
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Reads an account entry, telling "not on the ledger" apart from "no answer".
 *
 * The SDK's own `getAccountEntry` turns every failure, a dropped connection
 * included, into `Account not found`, so a network blip reads as a missing
 * account. Here a transport failure propagates as itself (and is retried by
 * the caller's wrapper), and "not found" is reported only when the RPC
 * answered with no entry. Public RPC endpoints are load balanced and a node
 * that is a ledger behind can miss a just-created account, so an empty answer
 * is confirmed with a second query before it is believed.
 */
export async function readAccountEntry(
  server: Pick<rpc.Server, "getLedgerEntries">,
  address: string,
  confirmDelayMs = 1_200,
): Promise<xdr.AccountEntry> {
  const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrPublicKey() }));
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(confirmDelayMs);
    const found = (await server.getLedgerEntries(key)).entries[0];
    if (found) return xdr.expectUnionVariant(found.val, "account").account;
  }
  throw new AccountNotFoundError(address);
}

/**
 * Wraps an RPC client so that calls which fail in transit are retried with a
 * short backoff. Answers from the server, including errors, are never retried.
 * `getAccount` and `getAccountEntry` are rebuilt on the retried
 * `getLedgerEntries` (see `readAccountEntry`).
 */
export function withRetries(server: rpc.Server, attempts = 5, baseDelayMs = 500): rpc.Server {
  const proxy: rpc.Server = new Proxy(server, {
    get(target, prop, receiver) {
      if (prop === "getAccountEntry") return (address: string) => readAccountEntry(proxy, address, baseDelayMs * 3);
      if (prop === "getAccount") {
        return async (address: string) => new Account(address, (await readAccountEntry(proxy, address, baseDelayMs * 3)).seqNum.toString());
      }
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== "function" || typeof prop !== "string" || !RETRIED_METHODS.has(prop)) return value;
      return async (...args: unknown[]) => {
        let last: unknown;
        for (let i = 0; i < attempts; i++) {
          try {
            return await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          } catch (err) {
            last = err;
            if (!isTransportError(err) || i === attempts - 1) throw err;
            await sleep(baseDelayMs * 2 ** i);
          }
        }
        throw last;
      };
    },
  });
  return proxy;
}

export function rpcServer(cfg: NetworkConfig): rpc.Server {
  return withRetries(new rpc.Server(cfg.rpcUrl, { allowHttp: cfg.rpcUrl.startsWith("http://") }));
}

/** Contract address of the Stellar Asset Contract wrapping native XLM. */
export function nativeAssetContract(network: string): string {
  return Asset.native().contractId(networkConfig(network, { rpcUrl: "unused" }).passphrase);
}

const STELLAR_ADDRESS = /^(?:[GC][A-Z2-7]{55}|M[A-Z2-7]{68})$/;
const CONTRACT_ADDRESS = /^C[A-Z2-7]{55}$/;

export const isStellarAddress = (s: string) => STELLAR_ADDRESS.test(s);
export const isContractAddress = (s: string) => CONTRACT_ADDRESS.test(s);

const DEFAULT_LEDGER_SECONDS = 5;
const LEDGER_SAMPLE = 20;
const ESTIMATE_TTL_MS = 60_000;
const HORIZON_TIMEOUT_MS = 4_000;
const estimateCache = new Map<string, { at: number; seconds: number }>();

/**
 * Estimated seconds per ledger, used to turn `maxTimeoutSeconds` into a ledger
 * count. The spec says to use the current network estimate when available and
 * fall back to 5 seconds. This uses the same method as the reference client
 * (average close time over the last 20 ledgers from Horizon, rounded up) so a
 * facilitator and a client that both follow the reference agree on the bound.
 */
export async function estimateLedgerSeconds(
  cfg: NetworkConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  // A stale estimate is still a good estimate (ledger time moves by fractions
  // of a second), so it is served at once and refreshed in the background:
  // verification never waits on Horizon once a value is known.
  const cached = estimateCache.get(cfg.horizonUrl);
  if (cached && Date.now() - cached.at < ESTIMATE_TTL_MS) return cached.seconds;
  const pending = estimatePending.get(cfg.horizonUrl) ?? fetchLedgerSeconds(cfg, fetchImpl);
  estimatePending.set(cfg.horizonUrl, pending);
  void pending.finally(() => estimatePending.delete(cfg.horizonUrl));
  return cached ? cached.seconds : pending;
}

const estimatePending = new Map<string, Promise<number>>();

async function fetchLedgerSeconds(cfg: NetworkConfig, fetchImpl: typeof fetch): Promise<number> {
  let seconds = estimateCache.get(cfg.horizonUrl)?.seconds ?? DEFAULT_LEDGER_SECONDS;
  try {
    const res = await fetchImpl(`${cfg.horizonUrl}/ledgers?order=desc&limit=${LEDGER_SAMPLE}`, {
      signal: AbortSignal.timeout(HORIZON_TIMEOUT_MS),
      headers: { accept: "application/json" },
    });
    if (res.ok) {
      const body = (await res.json()) as {
        _embedded?: { records?: Array<{ closed_at: string }> };
      };
      const records = body._embedded?.records ?? [];
      const newest = records[0];
      const oldest = records[records.length - 1];
      if (newest && oldest && records.length >= 2) {
        const span = (Date.parse(newest.closed_at) - Date.parse(oldest.closed_at)) / 1000;
        const estimate = Math.ceil(span / (records.length - 1));
        if (Number.isFinite(estimate) && estimate > 0) seconds = estimate;
      }
    }
  } catch {
    // Keep the last estimate, or the spec default.
  }
  estimateCache.set(cfg.horizonUrl, { at: Date.now(), seconds });
  return seconds;
}

/** Test hook: forget cached ledger-time estimates. */
export function resetLedgerEstimates(): void {
  estimateCache.clear();
  estimatePending.clear();
}

export function ledgersForTimeout(maxTimeoutSeconds: number, ledgerSeconds: number): number {
  return Math.ceil(maxTimeoutSeconds / ledgerSeconds);
}

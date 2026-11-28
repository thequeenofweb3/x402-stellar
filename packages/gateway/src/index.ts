// SPDX-License-Identifier: Apache-2.0
import { readFile, writeFile } from "node:fs/promises";
import {
  FAILED_OVER_FROM_HEADER,
  MESH_EXTENSION,
  type MeshSettleExtension,
  type NodeTimings,
  type PaymentPayload,
  type PaymentRequirements,
  type SettleResponse,
  type SupportedResponse,
  settleResponseSchema,
  supportedResponseSchema,
  trimTrailingSlash,
  type VerifyResponse,
  verifyResponseSchema,
} from "@relay-mesh/protocol";

export interface GatewayNode {
  /** Facilitator base URL; `/verify`, `/settle`, `/supported` are appended. */
  url: string;
  id?: string;
  /** Extra headers for this node, e.g. `{ Authorization: "Bearer ..." }`. */
  headers?: Record<string, string>;
  /** Reputation score 0-100 from the mesh service, when known. */
  score?: number | null;
  /** Bonded stake (Phase 3), in the bond asset's atomic units. */
  stake?: string | null;
  membershipStatus?: string;
  /** Health as last reported by the mesh service prober. */
  meshHealth?: "ok" | "degraded" | "down" | "unknown";
}

export interface RelayGatewayOptions {
  /**
   * Known facilitators, in preference order. This list is also the hardcoded
   * last-known-good fallback: it is always routable, whether or not the mesh
   * service can be reached.
   */
  nodes: Array<string | GatewayNode>;
  /** Mesh service base URL. When set, node list, health and reputation are refreshed from it. */
  meshUrl?: string;
  /** How long a discovery result is used before refreshing. Default 30 s. */
  discoveryTtlMs?: number;
  /** Timeout for a discovery call. Default 1500 ms. */
  discoveryTimeoutMs?: number;
  /** File used to persist the last successful discovery across restarts. */
  cacheFile?: string;
  /**
   * `reputation` (default) orders by health then mesh reputation score.
   * `stake-reputation` additionally weights by bonded stake (Phase 3).
   * `configured` keeps the order given in `nodes`.
   */
  ordering?: "reputation" | "stake-reputation" | "configured";
  healthTimeoutMs?: number;
  verifyTimeoutMs?: number;
  settleTimeoutMs?: number;
  supportedTimeoutMs?: number;
  /** A node health result is trusted for this long before it is probed again. Default 3 s. */
  healthTtlMs?: number;
  /** After a failure a node is tried last for this long. Default 15 s. */
  cooldownMs?: number;
  /**
   * When a node says a payment is invalid, ask one other node before
   * believing it. Protects against a node that wrongly or deliberately
   * rejects valid payments. Default true.
   */
  secondOpinion?: boolean;
  /** Called when two nodes disagree about the same payment: evidence of incorrect verification. */
  onDisagreement?: (event: DisagreementEvent) => void;
  onAttempt?: (attempt: Attempt) => void;
  fetch?: typeof fetch;
}

export interface Attempt {
  node: string;
  operation: "health" | "verify" | "settle";
  ok: boolean;
  durationMs: number;
  /** `unreachable`: nothing was delivered. `ambiguous`: the request may have been processed. */
  failure?: "unreachable" | "ambiguous" | "http_error" | "rejected" | "unhealthy";
  detail?: string;
  /** Where the node says it spent the time, when it reports that (Relay Mesh nodes do). */
  nodeTimings?: NodeTimings;
}

export interface DisagreementEvent {
  operation: "verify" | "settle";
  rejectedBy: string;
  rejectionReason?: string;
  acceptedBy: string;
}

export interface RouteInfo {
  /** Node that produced the final answer. */
  node: string | null;
  attempts: Attempt[];
  /** True when a node other than the first one tried produced the answer. */
  failedOver: boolean;
  /** Time from the first failed attempt starting to the final answer, in ms. */
  failoverMs: number | null;
  /** Success was established from chain state after an earlier node went silent. */
  reconciled: boolean;
  /** Where the node list came from for this call. */
  nodeSource: "mesh" | "last-known-good" | "configured";
}

export interface PayResult extends SettleResponse {
  route: RouteInfo;
}

export interface X402PaymentProof {
  paymentPayload: PaymentPayload;
  paymentRequirements: PaymentRequirements;
}

interface NodeState {
  healthyUntil: number;
  coolUntil: number;
  consecutiveFailures: number;
}

class TransportError extends Error {
  constructor(
    readonly kind: "unreachable" | "ambiguous" | "http_error",
    message: string,
  ) {
    super(message);
  }
}

const CONNECT_ERRORS = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "ECONNABORTED"]);

/** Did the request provably never reach the server? */
function neverDelivered(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; i < 4 && e; i++) {
    const code = (e as { code?: string }).code;
    if (code && CONNECT_ERRORS.has(code)) return true;
    if (code === "UND_ERR_CONNECT_TIMEOUT") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/** Reasons that mean "this node could not do it", as opposed to "this payment is bad". */
const NODE_SIDE_FAILURES = new Set([
  "settle_exact_stellar_transaction_submission_failed",
  "settle_exact_stellar_transaction_signing_failed",
  "settle_exact_stellar_signer_selection_failed",
  "settle_exact_stellar_transaction_failed",
  "settle_exact_stellar_fee_bump_signing_failed",
  "settlement_pending",
  "unexpected_settle_error",
  "unexpected_verify_error",
  "invalid_exact_stellar_payload_fee_exceeds_maximum",
]);

function meshExt(res: { extensions?: Record<string, unknown> }): MeshSettleExtension | undefined {
  return res.extensions?.[MESH_EXTENSION] as MeshSettleExtension | undefined;
}

/**
 * Client-side router across x402 facilitators.
 *
 * It speaks the standard x402 facilitator API, so every node in the list can
 * be a Relay Mesh node, OpenZeppelin's relayer plugin, or any other conformant
 * facilitator. It has the same three methods as an x402 `FacilitatorClient`
 * (`verify`, `settle`, `getSupported`) and can be passed wherever one is
 * expected, plus `pay()` for callers holding a proof.
 *
 * Retrying a settlement on another node is safe on Stellar: the payer's
 * authorization carries a nonce the network consumes exactly once, so however
 * many facilitators submit the same proof, at most one transfer happens.
 */
export class RelayGateway {
  private readonly configured: GatewayNode[];
  private discovered: GatewayNode[] | undefined;
  private discoveredAt = 0;
  private nodeSource: RouteInfo["nodeSource"] = "configured";
  private readonly state = new Map<string, NodeState>();
  private readonly opts: Required<
    Pick<
      RelayGatewayOptions,
      | "discoveryTtlMs"
      | "discoveryTimeoutMs"
      | "ordering"
      | "healthTimeoutMs"
      | "verifyTimeoutMs"
      | "settleTimeoutMs"
      | "supportedTimeoutMs"
      | "healthTtlMs"
      | "cooldownMs"
      | "secondOpinion"
    >
  > &
    RelayGatewayOptions;
  private readonly fetchImpl: typeof fetch;
  private cacheLoaded = false;
  /** Route taken by the most recent verify/settle/pay call. */
  lastRoute: RouteInfo | undefined;

  constructor(options: RelayGatewayOptions) {
    this.configured = options.nodes.map((n) =>
      typeof n === "string" ? { url: trimTrailingSlash(n) } : { ...n, url: trimTrailingSlash(n.url) },
    );
    if (this.configured.length === 0 && !options.meshUrl) {
      throw new Error("RelayGateway needs at least one node or a meshUrl");
    }
    this.opts = {
      discoveryTtlMs: 30_000,
      discoveryTimeoutMs: 1_500,
      ordering: "reputation",
      healthTimeoutMs: 1_000,
      verifyTimeoutMs: 15_000,
      settleTimeoutMs: 75_000,
      supportedTimeoutMs: 4_000,
      healthTtlMs: 3_000,
      cooldownMs: 15_000,
      secondOpinion: true,
      ...options,
    };
    this.fetchImpl = options.fetch ?? fetch;
  }

  // ---------------------------------------------------------------- routing

  /**
   * Refreshes the node list from the mesh service. Never throws: if the mesh
   * is unreachable the gateway keeps routing over the last list it saw, or the
   * persisted cache, or the configured nodes.
   */
  async refresh(force = false): Promise<RouteInfo["nodeSource"]> {
    const { meshUrl } = this.opts;
    if (!meshUrl) return (this.nodeSource = "configured");
    if (!force && this.discovered && Date.now() - this.discoveredAt < this.opts.discoveryTtlMs) {
      return this.nodeSource;
    }
    try {
      const res = await this.fetchImpl(`${trimTrailingSlash(meshUrl)}/v1/nodes`, {
        signal: AbortSignal.timeout(this.opts.discoveryTimeoutMs),
        headers: { accept: "application/json" },
      });
      if (!res.ok) throw new Error(`mesh responded ${res.status}`);
      const body = (await res.json()) as { nodes?: MeshNodeRecord[] };
      this.discovered = (body.nodes ?? []).map(fromMeshRecord);
      this.discoveredAt = Date.now();
      this.nodeSource = "mesh";
      if (this.opts.cacheFile) {
        writeFile(this.opts.cacheFile, JSON.stringify({ savedAt: new Date().toISOString(), nodes: this.discovered }))
          .catch(() => undefined);
      }
    } catch {
      // Mesh is down. Do not fail closed.
      if (!this.discovered && this.opts.cacheFile && !this.cacheLoaded) {
        this.cacheLoaded = true;
        try {
          const cached = JSON.parse(await readFile(this.opts.cacheFile, "utf8")) as { nodes?: GatewayNode[] };
          if (Array.isArray(cached.nodes)) this.discovered = cached.nodes;
        } catch {
          // No usable cache.
        }
      }
      // Retry discovery after a short pause rather than on every call.
      this.discoveredAt = Date.now() - this.opts.discoveryTtlMs + 5_000;
      this.nodeSource = "last-known-good";
    }
    return this.nodeSource;
  }

  /** Nodes in the order they would be tried right now. */
  rankedNodes(): GatewayNode[] {
    const byUrl = new Map<string, GatewayNode & { position: number }>();
    this.configured.forEach((n, i) => byUrl.set(n.url, { ...n, position: i }));
    for (const d of this.discovered ?? []) {
      const known = byUrl.get(d.url);
      if (known) {
        byUrl.set(d.url, { ...d, ...known, score: d.score, stake: d.stake, meshHealth: d.meshHealth, membershipStatus: d.membershipStatus, id: known.id ?? d.id });
      } else if (d.membershipStatus !== "removed") {
        byUrl.set(d.url, { ...d, position: this.configured.length + byUrl.size });
      }
    }
    const now = Date.now();
    const nodes = [...byUrl.values()].filter((n) => n.membershipStatus !== "removed");
    const tier = (n: GatewayNode) => {
      const s = this.state.get(n.url);
      if (s && s.coolUntil > now) return 2; // recently failed for us: last resort
      if (n.meshHealth === "down") return 1;
      return 0;
    };
    const weight = (n: GatewayNode) => {
      if (this.opts.ordering === "configured") return 0;
      const score = n.score ?? null;
      if (score === null) return -1; // unknown reputation sorts after known, by position
      if (this.opts.ordering === "stake-reputation") return score * stakeFactor(n.stake);
      return score;
    };
    return nodes
      .sort((a, b) => tier(a) - tier(b) || bucket(weight(b)) - bucket(weight(a)) || a.position - b.position)
      .map(({ position: _position, ...n }) => n);
  }

  // ------------------------------------------------------- facilitator API

  async getSupported(): Promise<SupportedResponse> {
    await this.refresh();
    const merged: SupportedResponse = { kinds: [], extensions: [], signers: {} };
    const seen = new Set<string>();
    let answered = 0;
    await Promise.all(
      this.rankedNodes().map(async (node) => {
        try {
          const res = await this.request(node, "GET", "/supported", undefined, this.opts.supportedTimeoutMs);
          const parsed = supportedResponseSchema.parse(res);
          answered += 1;
          for (const kind of parsed.kinds) {
            const key = `${kind.x402Version}|${kind.scheme}|${kind.network}`;
            if (!seen.has(key)) {
              seen.add(key);
              merged.kinds.push(kind);
            }
          }
          for (const ext of parsed.extensions) if (!merged.extensions.includes(ext)) merged.extensions.push(ext);
          for (const [net, addrs] of Object.entries(parsed.signers)) {
            merged.signers[net] = [...new Set([...(merged.signers[net] ?? []), ...addrs])];
          }
        } catch {
          // A node that cannot answer /supported simply contributes nothing.
        }
      }),
    );
    if (answered === 0) throw new Error("no facilitator answered /supported");
    return merged;
  }

  async verify(paymentPayload: PaymentPayload, paymentRequirements: PaymentRequirements): Promise<VerifyResponse> {
    const { result } = await this.route<VerifyResponse>("verify", paymentPayload, paymentRequirements);
    return result;
  }

  async settle(paymentPayload: PaymentPayload, paymentRequirements: PaymentRequirements): Promise<SettleResponse> {
    const { result } = await this.route<SettleResponse>("settle", paymentPayload, paymentRequirements);
    return result;
  }

  /**
   * Settles a payment proof through the federation: tries nodes in health and
   * reputation order and fails over automatically. Each node verifies the
   * proof itself before settling, as the spec requires of `/settle`.
   */
  async pay(proof: X402PaymentProof): Promise<PayResult> {
    const { result, route } = await this.route<SettleResponse>(
      "settle",
      proof.paymentPayload,
      proof.paymentRequirements,
    );
    return { ...result, route };
  }

  // ---------------------------------------------------------------- internals

  private async route<T extends VerifyResponse | SettleResponse>(
    operation: "verify" | "settle",
    payload: PaymentPayload,
    requirements: PaymentRequirements,
  ): Promise<{ result: T; route: RouteInfo }> {
    const nodeSource = await this.refresh();
    const nodes = this.rankedNodes();
    const attempts: Attempt[] = [];
    const record = (a: Attempt) => {
      attempts.push(a);
      this.opts.onAttempt?.(a);
    };
    const body = { x402Version: payload.x402Version, paymentPayload: payload, paymentRequirements: requirements };
    const network = payload.accepted?.network ?? requirements.network;

    let firstFailureAt: number | null = null;
    // A node this gateway is currently steering around (it failed moments ago,
    // or the mesh reports it down) counts as failed-over-from for whoever
    // serves the request instead, even though it is not asked again.
    const now = Date.now();
    const avoided = nodes.find((n) => (this.state.get(n.url)?.coolUntil ?? 0) > now || n.meshHealth === "down");
    let failedNode: string | undefined = avoided && avoided !== nodes[0] ? (avoided.id ?? avoided.url) : undefined;
    let ambiguous = false;
    let rejection: { node: string; result: T } | undefined;
    let nodeFailure: { node: string; result: T } | undefined;
    let secondOpinionsLeft = this.opts.secondOpinion ? 1 : 0;

    const finish = (node: string | null, result: T, reconciled = false) => {
      const route: RouteInfo = {
        node,
        attempts,
        failedOver: node !== null && attempts.some((a) => !a.ok && a.node !== node),
        failoverMs: firstFailureAt !== null && node !== null ? Date.now() - firstFailureAt : null,
        reconciled,
        nodeSource,
      };
      this.lastRoute = route;
      return { result, route };
    };

    // Pass 0 skips nodes that fail a quick liveness probe. If that leaves no
    // node that was actually asked, pass 1 probes again with five times the
    // budget (a distant facilitator is slow, not dead), and pass 2 asks every
    // node directly: a probe must never be the reason a payment has nowhere to go.
    //
    // Every candidate is probed at once rather than one after another, so by
    // the time a dead primary has been ruled out its replacement is already
    // known to be alive. Probes are read-only and cached for `healthTtlMs`.
    let asked = 0;
    for (const pass of [0, 1, 2]) {
      if (pass > 0 && asked > 0) break;
      const liveness = new Map(pass < 2 ? nodes.map((n) => [n.url, this.alive(n, pass === 1 ? 5 : 1)] as const) : []);
    for (const node of nodes) {
      const label = node.id ?? node.url;
      const started = Date.now();
      const failed = (failure: NonNullable<Attempt["failure"]>, op: Attempt["operation"], detail?: string) => {
        firstFailureAt ??= started;
        failedNode ??= label;
        record({ node: label, operation: op, ok: false, durationMs: Date.now() - started, failure, detail });
        this.markFailure(node.url);
      };

      // Cheap liveness check, so a hung node costs ~1 s instead of a full settle timeout.
      if (pass < 2 && !(await liveness.get(node.url))) {
        failed("unhealthy", "health", "health probe failed");
        continue;
      }
      asked += 1;

      let result: T;
      try {
        const raw = await this.request(
          node,
          "POST",
          `/${operation}`,
          body,
          operation === "verify" ? this.opts.verifyTimeoutMs : this.opts.settleTimeoutMs,
          failedNode && failedNode !== label ? { [FAILED_OVER_FROM_HEADER]: failedNode } : undefined,
        );
        result = (operation === "verify" ? verifyResponseSchema.parse(raw) : settleResponseSchema.parse(raw)) as unknown as T;
      } catch (err) {
        const kind = err instanceof TransportError ? err.kind : "ambiguous";
        // A settle request that may have been delivered leaves the outcome unknown.
        if (operation === "settle" && kind === "ambiguous") ambiguous = true;
        failed(kind, operation, (err as Error).message);
        continue;
      }

      const ok = "isValid" in result ? result.isValid : (result as SettleResponse).success;
      const reason = "isValid" in result ? result.invalidReason : (result as SettleResponse).errorReason;
      const duration = Date.now() - started;
      const nodeTimings = meshExt(result)?.timings;

      if (ok) {
        this.markSuccess(node.url);
        record({ node: label, operation, ok: true, durationMs: duration, nodeTimings });
        if (rejection) {
          this.opts.onDisagreement?.({
            operation,
            rejectedBy: rejection.node,
            rejectionReason:
              "isValid" in rejection.result
                ? rejection.result.invalidReason
                : (rejection.result as SettleResponse).errorReason,
            acceptedBy: label,
          });
        }
        return finish(label, result);
      }

      // The authorization is already consumed on-chain. If one of our own
      // earlier attempts went silent, that attempt is what consumed it: the
      // payment did settle. Without such an attempt this is a replay.
      const ext = meshExt(result);
      if (operation === "settle" && ext?.authorizationConsumed) {
        this.markSuccess(node.url);
        if (ambiguous && ext.priorSettlement) {
          record({ node: label, operation, ok: true, durationMs: duration, detail: "reconciled from chain state", nodeTimings });
          const reconciled: SettleResponse = {
            success: true,
            transaction: ext.priorSettlement.transaction,
            network,
            payer: (result as SettleResponse).payer,
            amount: requirements.amount,
            extensions: { [MESH_EXTENSION]: { ...ext, reconciled: true, node: label } },
          };
          return finish(label, reconciled as T, true);
        }
        record({ node: label, operation, ok: false, durationMs: duration, failure: "rejected", detail: "authorization already consumed" });
        return finish(label, result);
      }

      if (reason && NODE_SIDE_FAILURES.has(reason)) {
        // The node could not complete it; the payment itself may be fine.
        if (reason === "settlement_pending" || reason === "settle_exact_stellar_transaction_failed") ambiguous = true;
        nodeFailure = { node: label, result };
        failed("rejected", operation, reason);
        continue;
      }

      // A verdict on the payment itself.
      this.markSuccess(node.url);
      record({ node: label, operation, ok: false, durationMs: duration, failure: "rejected", detail: reason });
      if (!rejection) rejection = { node: label, result };
      if (secondOpinionsLeft > 0) {
        secondOpinionsLeft -= 1;
        continue;
      }
      return finish(rejection.node, rejection.result);
    }
    }

    if (rejection) return finish(rejection.node, rejection.result);
    if (nodeFailure) return finish(nodeFailure.node, nodeFailure.result);

    // Every node was unreachable.
    const detail = attempts.map((a) => `${a.node}: ${a.failure}${a.detail ? ` (${a.detail})` : ""}`).join("; ");
    const result =
      operation === "verify"
        ? ({ isValid: false, invalidReason: "no_facilitator_available", invalidMessage: detail } as VerifyResponse)
        : ({
            success: false,
            errorReason: ambiguous ? "settlement_outcome_unknown" : "no_facilitator_available",
            errorMessage: detail,
            transaction: "",
            network,
          } as SettleResponse);
    return finish(null, result as T);
  }

  private async alive(node: GatewayNode, patience = 1): Promise<boolean> {
    const s = this.state.get(node.url);
    if (s && s.healthyUntil > Date.now()) return true;
    const started = Date.now();
    try {
      // /supported is part of the standard API, so this works for any facilitator.
      await this.request(node, "GET", "/supported", undefined, this.opts.healthTimeoutMs * patience);
      this.touch(node.url).healthyUntil = Date.now() + this.opts.healthTtlMs;
      this.opts.onAttempt?.({ node: node.id ?? node.url, operation: "health", ok: true, durationMs: Date.now() - started });
      return true;
    } catch {
      return false;
    }
  }

  private async request(
    node: GatewayNode,
    method: "GET" | "POST",
    path: string,
    body: unknown,
    timeoutMs: number,
    extraHeaders?: Record<string, string>,
  ): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${node.url}${path}`, {
        method,
        headers: {
          accept: "application/json",
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...node.headers,
          ...extraHeaders,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "follow",
      });
    } catch (err) {
      throw new TransportError(
        neverDelivered(err) ? "unreachable" : "ambiguous",
        (err as Error).name === "TimeoutError" ? `timed out after ${timeoutMs} ms` : describe(err),
      );
    }
    const text = await res.text().catch(() => {
      throw new TransportError("ambiguous", "connection closed while reading the response");
    });
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new TransportError(res.ok ? "ambiguous" : "http_error", `HTTP ${res.status} with a non-JSON body`);
    }
    // Facilitators may answer a rejected payment with a 4xx and a normal body.
    const isVerdict = typeof json === "object" && json !== null && ("isValid" in json || "success" in json);
    if (!res.ok && !(isVerdict && res.status < 500)) {
      throw new TransportError(res.status >= 500 ? "ambiguous" : "http_error", `HTTP ${res.status}`);
    }
    return json;
  }

  private touch(url: string): NodeState {
    let s = this.state.get(url);
    if (!s) {
      s = { healthyUntil: 0, coolUntil: 0, consecutiveFailures: 0 };
      this.state.set(url, s);
    }
    return s;
  }

  private markFailure(url: string): void {
    const s = this.touch(url);
    s.consecutiveFailures += 1;
    s.healthyUntil = 0;
    s.coolUntil = Date.now() + this.opts.cooldownMs;
  }

  private markSuccess(url: string): void {
    const s = this.touch(url);
    s.consecutiveFailures = 0;
    s.coolUntil = 0;
    s.healthyUntil = Date.now() + this.opts.healthTtlMs;
  }
}

function describe(err: unknown): string {
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  return cause?.code ?? cause?.message ?? (err as Error).message;
}

/** Scores within 5 points are treated as equal so the configured order breaks the tie. */
function bucket(weight: number): number {
  return weight < 0 ? -1 : Math.round(weight / 5);
}

/**
 * Stake weighting is sub-linear and capped: doubling a bond does not double a
 * node's share, and nobody can buy the whole route. Reputation still gates it.
 */
export function stakeFactor(stake: string | null | undefined, unit = 10_000_000n): number {
  if (!stake) return 1;
  let atomic: bigint;
  try {
    atomic = BigInt(stake);
  } catch {
    return 1;
  }
  if (atomic <= 0n) return 1;
  const units = Number(atomic / unit);
  return Math.min(1.5, 1 + Math.log10(1 + units) / 10);
}

interface MeshNodeRecord {
  id: string;
  endpoint_url: string;
  membership_status?: string;
  health?: { status?: string };
  reputation?: { score?: number | string | null } | null;
  stake?: { staked_amount?: string | null } | null;
}

function fromMeshRecord(n: MeshNodeRecord): GatewayNode {
  const score = n.reputation?.score;
  const status = n.health?.status;
  return {
    id: n.id,
    url: trimTrailingSlash(n.endpoint_url),
    membershipStatus: n.membership_status,
    score: score === undefined || score === null ? null : Number(score),
    stake: n.stake?.staked_amount ?? null,
    meshHealth: status === "ok" || status === "degraded" || status === "down" ? status : "unknown",
  };
}

/**
 * Facilitators known to exist independently of any Relay Mesh deployment.
 * OpenZeppelin's hosted facilitator requires an API key per network, passed as
 * `headers: { Authorization: "Bearer <key>" }`.
 */
export const KNOWN_PUBLIC_FACILITATORS = {
  "stellar:testnet": "https://channels.openzeppelin.com/x402/testnet",
  "stellar:pubnet": "https://channels.openzeppelin.com/x402",
} as const;

#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
/**
 * Demo resource server: one endpoint gated behind HTTP 402.
 *
 * It follows the x402 v2 HTTP transport: a request without payment gets 402
 * and a PAYMENT-REQUIRED header; a request with PAYMENT-SIGNATURE is verified,
 * served, settled, and answered with PAYMENT-RESPONSE.
 *
 * The facilitator client is a RelayGateway, so verification and settlement
 * fail over across the configured nodes. Swapping in a single facilitator URL
 * is the only change needed to see what an outage does without it.
 */
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { RelayGateway, type RouteInfo } from "@relay-mesh/gateway";
import {
  decodePaymentPayload,
  encodePaymentRequired,
  encodeSettleResponse,
  HEADER_PAYMENT_REQUIRED,
  HEADER_PAYMENT_RESPONSE,
  HEADER_PAYMENT_SIGNATURE,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirements,
  paymentPayloadSchema,
  STELLAR_TESTNET,
  X402_VERSION,
} from "@relay-mesh/protocol";
import { nativeAssetContract } from "@relay-mesh/stellar";

const env = process.env;
const port = Number(env.PORT ?? 4110);
const host = env.HOST ?? "127.0.0.1";
const network = env.NETWORK ?? STELLAR_TESTNET;
const payTo = env.PAY_TO;
if (!payTo) {
  console.error("PAY_TO (merchant Stellar address) is required");
  process.exit(1);
}
const facilitators = (env.FACILITATOR_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (facilitators.length === 0 && !env.MESH_URL) {
  console.error("FACILITATOR_URLS (comma-separated) or MESH_URL is required");
  process.exit(1);
}

// Optional per-facilitator headers, e.g. an API key for a hosted facilitator:
//   FACILITATOR_HEADERS='{"https://facilitator.example":{"Authorization":"Bearer ..."}}'
const facilitatorHeaders = JSON.parse(env.FACILITATOR_HEADERS || "{}") as Record<string, Record<string, string>>;

const gateway = new RelayGateway({
  nodes: facilitators.map((url) => ({ url, headers: facilitatorHeaders[url] })),
  meshUrl: env.MESH_URL || undefined,
  ordering: (env.GATEWAY_ORDERING as "reputation" | "configured" | "stake-reputation" | undefined) ?? "configured",
  discoveryTtlMs: Number(env.DISCOVERY_TTL_MS ?? 5_000),
  cooldownMs: Number(env.GATEWAY_COOLDOWN_MS ?? 15_000),
  healthTimeoutMs: Number(env.GATEWAY_HEALTH_TIMEOUT_MS ?? 1_000),
  verifyTimeoutMs: Number(env.GATEWAY_VERIFY_TIMEOUT_MS ?? 15_000),
  settleTimeoutMs: Number(env.GATEWAY_SETTLE_TIMEOUT_MS ?? 75_000),
  onDisagreement: (d) =>
    console.warn(`[resource] facilitators disagree on ${d.operation}: ${d.rejectedBy} rejected (${d.rejectionReason}), ${d.acceptedBy} accepted`),
});

const requirements: PaymentRequirements = {
  scheme: "exact",
  network,
  amount: env.PRICE_ATOMIC ?? "10000", // 0.001 XLM with the native asset contract
  asset: env.ASSET || nativeAssetContract(network),
  payTo,
  // How long the payer's authorization stays valid. Raise it on slow links.
  maxTimeoutSeconds: Number(env.MAX_TIMEOUT_SECONDS ?? 60),
  extra: { areFeesSponsored: true },
};

const sameRequirements = (a: PaymentRequirements, b: PaymentRequirements) =>
  a.scheme === b.scheme && a.network === b.network && a.amount === b.amount && a.asset === b.asset && a.payTo === b.payTo;

const app = new Hono();

app.get("/", (c) => c.json({ service: "relay-mesh demo resource server", paid: ["GET /weather"], facilitators }));

app.get("/weather", async (c) => {
  const resource = { url: c.req.url, description: "Weather report", mimeType: "application/json" };
  const paymentRequired = (error: string): Response => {
    const body: PaymentRequired = { x402Version: X402_VERSION, error, resource, accepts: [requirements] };
    return c.json({}, 402, { [HEADER_PAYMENT_REQUIRED]: encodePaymentRequired(body) });
  };

  const header = c.req.header(HEADER_PAYMENT_SIGNATURE);
  if (!header) return paymentRequired(`${HEADER_PAYMENT_SIGNATURE} header is required`);

  let payload: PaymentPayload;
  try {
    payload = paymentPayloadSchema.parse(decodePaymentPayload(header)) as PaymentPayload;
  } catch {
    return c.json({ error: "malformed payment payload" }, 400);
  }
  if (!sameRequirements(payload.accepted, requirements)) return paymentRequired("payment does not match the price of this resource");

  const verified = await gateway.verify(payload, requirements);
  const verifyRoute = gateway.lastRoute;
  if (!verified.isValid) return paymentRequired(`payment rejected: ${verified.invalidReason}`);

  // The work the client is paying for.
  const report = { location: c.req.query("city") ?? "Lagos", weather: "sunny", temperatureC: 31, at: new Date().toISOString() };

  const settled = await gateway.settle(payload, requirements);
  const route = gateway.lastRoute;
  const describe = (r: RouteInfo | undefined) => ({
    node: r?.node,
    failedOver: r?.failedOver,
    failoverMs: r?.failoverMs,
    reconciled: r?.reconciled,
    nodeSource: r?.nodeSource,
    attempts: r?.attempts.map((a) => ({ node: a.node, op: a.operation, ok: a.ok, ms: a.durationMs, failure: a.failure, timings: a.nodeTimings })),
  });
  const routeHeader = JSON.stringify({ verify: describe(verifyRoute), settle: describe(route) });
  if (!settled.success) {
    return c.json({ error: `settlement failed: ${settled.errorReason}` }, 402, {
      [HEADER_PAYMENT_RESPONSE]: encodeSettleResponse(settled),
      "x-relay-route": routeHeader,
    });
  }
  console.log(`[resource] paid ${requirements.amount} by ${settled.payer} tx=${settled.transaction} via ${route?.node}${verifyRoute?.failedOver || route?.failedOver ? " after failover" : ""}${route?.reconciled ? " (reconciled)" : ""}`);
  return c.json(report, 200, {
    [HEADER_PAYMENT_RESPONSE]: encodeSettleResponse(settled),
    "x-relay-route": routeHeader,
  });
});

serve({ fetch: app.fetch, hostname: host, port }, (info) => {
  console.log(`[resource] demo resource server on http://${info.address}:${info.port} payTo=${payTo} price=${requirements.amount} facilitators=${facilitators.join(",")}`);
});

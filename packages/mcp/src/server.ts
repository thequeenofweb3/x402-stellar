// SPDX-License-Identifier: Apache-2.0
import { Keypair } from "@stellar/stellar-sdk";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { RelayGateway } from "@relay-mesh/gateway";
import {
  decodePaymentRequired,
  decodeSettleResponse,
  encodePaymentPayload,
  HEADER_PAYMENT_REQUIRED,
  HEADER_PAYMENT_RESPONSE,
  HEADER_PAYMENT_SIGNATURE,
  paymentPayloadSchema,
  type PaymentPayload,
  type PaymentRequirements,
  paymentRequirementsSchema,
} from "@relay-mesh/protocol";
import { buildExactPayment, isStellarNetwork, networkConfig } from "@relay-mesh/stellar";

export interface MeshMcpOptions {
  /** Facilitator URLs, in preference order. */
  nodes: string[];
  meshUrl?: string;
  /** Secret key of the wallet the agent pays from. Needed only for `url` mode. */
  payerSecret?: string;
  /** Hard ceiling per payment, in atomic units. */
  maxAmount: bigint;
  rpcUrl?: string;
}

const text = (value: unknown, isError = false) => ({
  content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

const PAY_DESCRIPTION = `Pay for an x402-protected resource on Stellar with facilitator failover.

Two ways to call it:
1. url: fetch the resource; if it answers 402, sign the payment from the configured wallet, retry, and return the resource body with the settlement receipt. Before signing, the federation is checked for at least one facilitator able to settle, so a payment is not signed into an outage.
2. payment_payload + payment_requirements: you already hold a signed proof (for example you operate the resource server). It is settled through the federation, trying facilitators in health and reputation order and failing over automatically.

Spending is capped by the server's configured limit and by max_amount if given.`;

/**
 * MCP server exposing `x402.pay_via_mesh` (PRD Phase 4): the one-line way for
 * an agent framework to get federation routing instead of a single hardcoded
 * facilitator URL.
 */
export function createMeshMcpServer(opts: MeshMcpOptions): McpServer {
  const gateway = new RelayGateway({ nodes: opts.nodes, meshUrl: opts.meshUrl });
  const server = new McpServer({ name: "relay-mesh", version: "0.1.0" });

  const paySchema = {
    url: z.string().url().optional().describe("Resource URL to fetch and pay for"),
    method: z.enum(["GET", "POST", "PUT", "DELETE"]).optional().describe("HTTP method, default GET"),
    body: z.string().optional().describe("Request body for POST/PUT"),
    max_amount: z.string().regex(/^\d+$/).optional().describe("Refuse to pay more than this many atomic token units"),
    payment_payload: z.record(z.unknown()).optional().describe("A signed x402 PaymentPayload to settle directly"),
    payment_requirements: z.record(z.unknown()).optional().describe("The PaymentRequirements the payload answers"),
  };

  const pay = async (args: {
    url?: string;
    method?: "GET" | "POST" | "PUT" | "DELETE";
    body?: string;
    max_amount?: string;
    payment_payload?: Record<string, unknown>;
    payment_requirements?: Record<string, unknown>;
  }) => {
    try {
      // Mode 2: settle a proof the caller already holds.
      if (args.payment_payload || args.payment_requirements) {
        const payload = paymentPayloadSchema.parse(args.payment_payload) as PaymentPayload;
        const requirements = paymentRequirementsSchema.parse(args.payment_requirements) as PaymentRequirements;
        const result = await gateway.pay({ paymentPayload: payload, paymentRequirements: requirements });
        return text(result, !result.success);
      }

      // Mode 1: fetch, pay if asked, return the resource.
      if (!args.url) return text("Provide either url, or payment_payload with payment_requirements.", true);
      const init = { method: args.method ?? "GET", body: args.body };
      const first = await fetch(args.url, init);
      if (first.status !== 402) {
        return text({ status: first.status, paid: false, body: await first.text() });
      }
      const header = first.headers.get(HEADER_PAYMENT_REQUIRED);
      if (!header) return text("The server answered 402 without a PAYMENT-REQUIRED header; it is not an x402 v2 resource.", true);
      const required = decodePaymentRequired(header);
      const requirements = required.accepts.find(
        (a) => a.scheme === "exact" && isStellarNetwork(a.network) && a.extra?.areFeesSponsored === true,
      );
      if (!requirements) return text("The resource does not accept exact payments on Stellar.", true);

      const limit = args.max_amount !== undefined && BigInt(args.max_amount) < opts.maxAmount ? BigInt(args.max_amount) : opts.maxAmount;
      if (BigInt(requirements.amount) > limit) {
        return text(`Price is ${requirements.amount} atomic units of ${requirements.asset}, above the limit of ${limit}. Not paid.`, true);
      }
      if (!opts.payerSecret) return text("No wallet is configured on this MCP server (RELAY_MESH_PAYER_SECRET); cannot sign a payment.", true);

      const supported = await gateway.getSupported().catch(() => undefined);
      const settleable = supported?.kinds.some((k) => k.scheme === "exact" && k.network === requirements.network);
      if (!settleable) {
        return text(`No facilitator in the federation is currently able to settle exact payments on ${requirements.network}. Not signed, not paid.`, true);
      }

      const built = await buildExactPayment({
        requirements,
        payer: Keypair.fromSecret(opts.payerSecret),
        network: networkConfig(requirements.network, { rpcUrl: opts.rpcUrl }),
        resource: required.resource,
      });
      const second = await fetch(args.url, {
        ...init,
        headers: { [HEADER_PAYMENT_SIGNATURE]: encodePaymentPayload(built.paymentPayload) },
      });
      const receipt = second.headers.get(HEADER_PAYMENT_RESPONSE);
      const route = second.headers.get("x-relay-route");
      return text(
        {
          status: second.status,
          paid: second.status === 200,
          price: { amount: requirements.amount, asset: requirements.asset, payTo: requirements.payTo, network: requirements.network },
          settlement: receipt ? decodeSettleResponse(receipt) : null,
          route: route ? JSON.parse(route) : null,
          body: await second.text(),
        },
        second.status !== 200,
      );
    } catch (err) {
      // "fetch failed" on its own says nothing; the cause code says which hop and why.
      const cause = (err as { cause?: { code?: string; message?: string } }).cause;
      const why = cause ? ` (${cause.code ?? cause.message})` : "";
      return text(`pay_via_mesh failed: ${(err as Error).message}${why}`, true);
    }
  };

  server.tool("x402.pay_via_mesh", PAY_DESCRIPTION, paySchema, pay);
  // Same tool under a name without a dot, for clients that restrict tool names to [A-Za-z0-9_-].
  server.tool("x402_pay_via_mesh", PAY_DESCRIPTION, paySchema, pay);

  server.tool(
    "x402.mesh_status",
    "List the facilitators this server routes x402 payments through, in the order they would be tried, with health and reputation where known.",
    {},
    async () => {
      const source = await gateway.refresh(true);
      return text({ node_source: source, nodes: gateway.rankedNodes() });
    },
  );

  return server;
}

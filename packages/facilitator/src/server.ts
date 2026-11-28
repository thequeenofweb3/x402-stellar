// SPDX-License-Identifier: Apache-2.0
import { Hono, type Context } from "hono";
import {
  FAILED_OVER_FROM_HEADER,
  facilitatorRequestSchema,
  type PaymentPayload,
  type PaymentRequirements,
  Reason,
} from "@relay-mesh/protocol";
import { NODE_VERSION } from "./config.ts";
import type { FacilitatorNode, RequestMeta } from "./node.ts";

type Parsed =
  | { ok: true; payload: PaymentPayload; requirements: PaymentRequirements }
  | { ok: false; message: string };

async function parseBody(c: Context): Promise<Parsed> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    return { ok: false, message: "request body is not JSON" };
  }
  const parsed = facilitatorRequestSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, message: `${issue?.path.join(".") ?? "body"}: ${issue?.message ?? "invalid"}` };
  }
  return {
    ok: true,
    payload: parsed.data.paymentPayload as PaymentPayload,
    requirements: parsed.data.paymentRequirements as PaymentRequirements,
  };
}

const meta = (c: Context): RequestMeta => ({
  failedOverFrom: c.req.header(FAILED_OVER_FROM_HEADER) || undefined,
});

/**
 * HTTP surface of a facilitator node.
 *
 *   Standard x402 facilitator API (drop-in for any x402 v2 client):
 *     POST /verify   POST /settle   GET /supported
 *
 *   Relay Mesh conformance surface (PRD 8.1):
 *     POST /x402/v1/verify   POST /x402/v1/settle   GET /x402/v1/health
 */
export function createApp(node: FacilitatorNode): Hono {
  const app = new Hono();
  const { apiKeys, fault } = node.config;

  const requireKey = async (c: Context, next: () => Promise<void>) => {
    if (apiKeys.length === 0) return next();
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!apiKeys.includes(token)) return c.json({ error: "unauthorized" }, 401);
    return next();
  };

  app.get("/", (c) =>
    c.json({
      name: "relay-mesh-facilitator",
      version: NODE_VERSION,
      node_id: node.config.nodeId,
      operator: node.config.operatorName,
      endpoints: ["/verify", "/settle", "/supported", "/x402/v1/verify", "/x402/v1/settle", "/x402/v1/health"],
    }),
  );

  // ------------------------------------------------------ standard x402 API
  app.get("/supported", (c) => c.json(node.supported()));

  app.post("/verify", requireKey, async (c) => {
    const body = await parseBody(c);
    if (!body.ok) {
      return c.json({ isValid: false, invalidReason: Reason.invalidPayload, invalidMessage: body.message }, 400);
    }
    return c.json(await node.verify(body.payload, body.requirements, meta(c)));
  });

  app.post("/settle", requireKey, async (c) => {
    const body = await parseBody(c);
    if (!body.ok) {
      return c.json(
        { success: false, errorReason: Reason.invalidPayload, errorMessage: body.message, transaction: "", network: "" },
        400,
      );
    }
    const result = await node.settle(body.payload, body.requirements, meta(c));
    if (fault === "drop_settle_response" && result.success) {
      // Drill: the payment is on-chain but the caller never hears about it.
      (c.env as { outgoing?: { destroy(): void } }).outgoing?.destroy();
      return new Response(null);
    }
    return c.json(result);
  });

  // -------------------------------------------------- Relay Mesh v1 surface
  const v1 = new Hono();

  v1.get("/health", (c) => {
    const health = node.health();
    return c.json(health, health.status === "down" ? 503 : 200);
  });

  v1.post("/verify", requireKey, async (c) => {
    const body = await parseBody(c);
    if (!body.ok) return c.json({ verified: false, reason: Reason.invalidPayload, settlement_ref: "" }, 400);
    return c.json(await node.meshVerify(body.payload, body.requirements, meta(c)));
  });

  v1.post("/settle", requireKey, async (c) => {
    let ref: unknown;
    try {
      ref = ((await c.req.json()) as { settlement_ref?: unknown }).settlement_ref;
    } catch {
      ref = undefined;
    }
    if (typeof ref !== "string" || ref.length === 0) {
      return c.json({ soroban_tx_hash: "", status: "failed", reason: Reason.invalidPayload }, 400);
    }
    const result = await node.meshSettle(ref, meta(c));
    if (!result) {
      return c.json({ soroban_tx_hash: "", status: "failed", reason: Reason.unknownSettlementRef }, 404);
    }
    if (fault === "drop_settle_response" && result.status === "confirmed") {
      (c.env as { outgoing?: { destroy(): void } }).outgoing?.destroy();
      return new Response(null);
    }
    return c.json(result);
  });

  v1.get("/settlements/:ref", requireKey, (c) => {
    const status = node.settlementStatus(c.req.param("ref") ?? "");
    if (!status) return c.json({ soroban_tx_hash: "", status: "failed", reason: Reason.unknownSettlementRef }, 404);
    return c.json(status);
  });

  v1.get("/stats", (c) => c.json({ node_id: node.config.nodeId, ...node.stats }));

  app.route("/x402/v1", v1);
  return app;
}

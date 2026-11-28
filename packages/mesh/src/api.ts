// SPDX-License-Identifier: Apache-2.0
import { type Context, Hono } from "hono";
import { stream } from "hono/streaming";
import { serveStatic } from "@hono/node-server/serve-static";
import { SPEC_VERSION, listCases } from "@relay-mesh/conformance";
import type { MembershipStatus } from "@relay-mesh/store";
import { MESH_VERSION } from "./config.ts";
import { HttpError, type JobView, type MeshService } from "./service.ts";

const STATUSES: MembershipStatus[] = ["founding", "vetted", "probationary", "removed"];

/**
 * Mesh-wide discovery and reputation API (PRD 8.2) plus the health board.
 *
 *   GET  /v1/nodes
 *   GET  /v1/nodes/{id}/health
 *   GET  /v1/nodes/{id}/history?window=24h|7d|30d
 *   POST /v1/conformance/self-test
 *
 * The conformance suite settles real payments and can run for minutes. Both
 * endpoints that run it can be started as a job (`"async": true` in the body,
 * `?async=true`, or `Prefer: respond-async`): the answer is 202 with a job to
 * poll. Without that, the self-test keeps the PRD contract (one request, the
 * report as the response body) and stays alive on a slow link by sending the
 * response headers at once and whitespace until the report is ready.
 */

const HEARTBEAT_MS = 10_000;

function wantsJob(c: Context, body: { async?: unknown }): boolean {
  const q = c.req.query("async");
  return body.async === true || q === "true" || q === "1" || /respond-async/i.test(c.req.header("prefer") ?? "");
}

function accepted(c: Context, job: JobView, path: string): Response {
  const status_url = `${path}/${job.job_id}`;
  return c.json({ ...job, status_url }, 202, { location: status_url });
}

export function createMeshApp(service: MeshService, publicDir?: string): Hono {
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message, ...err.body }, err.status);
    console.error(`[mesh] ${c.req.method} ${c.req.path}: ${err.message}`);
    return c.json({ error: "internal error" }, 500);
  });

  // Read endpoints are public data: allow any origin so third-party dashboards can use them.
  app.use("/v1/*", async (c, next) => {
    await next();
    c.header("access-control-allow-origin", "*");
  });

  const v1 = new Hono();

  v1.get("/status", async (c) =>
    c.json({
      service: "relay-mesh",
      version: MESH_VERSION,
      conformance_spec_version: SPEC_VERSION,
      network: service.config.network,
      started_at: service.startedAt.toISOString(),
      last_probe_cycle_at: service.lastProbeCycleAt?.toISOString() ?? null,
      probe_interval_ms: service.config.probeIntervalMs,
      registry_contract: service.config.registryContract ?? null,
      registry_sync: service.lastRegistrySync,
      self_test_available: Boolean(service.config.payer && service.config.payTo),
      ...(await service.summary()),
    }),
  );

  v1.get("/nodes", async (c) =>
    c.json({
      generated_at: new Date().toISOString(),
      conformance_spec_version: SPEC_VERSION,
      nodes: await service.listNodes(c.req.query("include_removed") === "true"),
    }),
  );

  v1.get("/nodes/:id/health", async (c) => c.json(await service.nodeHealth(c.req.param("id"))));

  v1.get("/nodes/:id/history", async (c) =>
    c.json(await service.nodeHistory(c.req.param("id"), c.req.query("window") ?? "24h")),
  );

  v1.get("/nodes/:id/liveness-evidence", async (c) => c.json(await service.livenessEvidence(c.req.param("id"))));

  v1.get("/slashes", async (c) => c.json({ slashes: await service.slashes() }));

  v1.get("/conformance/cases", (c) => c.json({ spec_version: SPEC_VERSION, cases: listCases("mesh") }));

  v1.post("/conformance/self-test", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { endpoint_url?: unknown; profile?: unknown; api_key?: unknown; async?: unknown };
    if (typeof body.endpoint_url !== "string") throw new HttpError(400, "endpoint_url is required");
    const profile = body.profile === "x402" ? "x402" : "mesh";
    const apiKey = typeof body.api_key === "string" ? body.api_key : undefined;
    if (wantsJob(c, body)) return accepted(c, service.startSelfTest(body.endpoint_url, profile, apiKey), "/v1/conformance/self-test");

    // Refusals (bad URL, busy, not configured) are decided here and keep their status codes.
    const url = service.admitSelfTest(body.endpoint_url);
    c.header("content-type", "application/json; charset=utf-8");
    c.header("cache-control", "no-store");
    return stream(c, async (out) => {
      // JSON allows leading whitespace, so the body is still one JSON document.
      await out.write("\n");
      const beat = setInterval(() => void out.write(" ").catch(() => undefined), HEARTBEAT_MS);
      try {
        await out.write(JSON.stringify(await service.runSelfTest(url, profile, apiKey)));
      } catch (err) {
        console.error(`[mesh] self-test of ${url}: ${(err as Error).message}`);
        await out.write(JSON.stringify({ error: `self-test could not complete: ${(err as Error).message.split("\n")[0]}` }));
      } finally {
        clearInterval(beat);
      }
    });
  });

  const jobOf = (kind: JobView["kind"]) => (c: Context) => {
    const job = service.job(c.req.param("job") ?? "");
    if (!job || job.kind !== kind) throw new HttpError(404, "unknown job");
    return c.json(job);
  };
  v1.get("/conformance/self-test/:job", jobOf("self-test"));
  v1.get("/membership/applications/:job", jobOf("application"));

  v1.post("/membership/applications", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (typeof body.endpoint_url !== "string" || typeof body.operator_name !== "string") {
      throw new HttpError(400, "operator_name and endpoint_url are required");
    }
    const input = {
      operator_name: body.operator_name,
      endpoint_url: body.endpoint_url,
      pubkey: typeof body.pubkey === "string" ? body.pubkey : undefined,
      uptime_commitment_pct: typeof body.uptime_commitment_pct === "number" ? body.uptime_commitment_pct : undefined,
      contact: typeof body.contact === "string" ? body.contact : undefined,
    };
    if (wantsJob(c, body)) return accepted(c, await service.startApplication(input), "/v1/membership/applications");
    return c.json(await service.apply(input), 201);
  });

  v1.post("/telemetry/requests", async (c) => {
    const raw = await c.req.text();
    const stored = await service.ingestTelemetry(raw, c.req.header("x-relay-signature"));
    return c.json({ stored });
  });

  v1.post("/admin/nodes/:id/membership", async (c) => {
    const token = service.config.adminToken;
    const given = (c.req.header("authorization") ?? "").replace(/^Bearer /, "");
    if (!token || given !== token) throw new HttpError(401, "admin token required");
    const body = (await c.req.json().catch(() => ({}))) as { status?: unknown; reason?: unknown };
    if (typeof body.status !== "string" || !STATUSES.includes(body.status as MembershipStatus)) {
      throw new HttpError(400, `status must be one of ${STATUSES.join(", ")}`);
    }
    if (typeof body.reason !== "string" || body.reason.trim().length < 3) throw new HttpError(400, "a reason is required");
    const node = await service.adminSetMembership(c.req.param("id"), body.status as MembershipStatus, body.reason.trim());
    return c.json({ id: node.id, membership_status: node.membership_status });
  });

  app.route("/v1", v1);

  if (publicDir) {
    app.use("/*", serveStatic({ root: publicDir }));
  }
  return app;
}

// SPDX-License-Identifier: Apache-2.0
// x402 v2 HTTP transport pieces for the draft binding (XBS-019): the three
// headers (PAYMENT-REQUIRED, PAYMENT-SIGNATURE, PAYMENT-RESPONSE, each base64
// JSON as in x402 specs/transports-v2/http.md), a facilitator served over HTTP
// (/verify, /settle, /supported) and a client for it. Not yet checked against
// @x402/core's own transport code (XBS-011).
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { StellarBatchSettlementFacilitator } from './facilitator.ts';
import type { ClientPayload, PaymentPayload, PaymentRequirements, SettlePayload, SettleResponse, VerifyResponse } from './types.ts';

export const HEADER = {
  required: 'PAYMENT-REQUIRED',
  signature: 'PAYMENT-SIGNATURE',
  response: 'PAYMENT-RESPONSE',
} as const;

/** Body of PAYMENT-REQUIRED (and of the 402 JSON body). */
export interface PaymentRequired {
  x402Version: 2;
  error?: string;
  resource: { url: string; description?: string; mimeType?: string };
  accepts: PaymentRequirements[];
}

export function encodeHeader(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
}

/** Decodes a base64 JSON header. Throws on anything that is not base64 of a JSON object. */
export function decodeHeader<T>(raw: string | null | undefined): T {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 64 * 1024) throw new Error('missing or oversized header');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) throw new Error('header is not base64');
  const v: unknown = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('header is not a JSON object');
  return v as T;
}

/** What a resource server needs from a facilitator. */
export interface FacilitatorApi {
  verify(p: PaymentPayload<ClientPayload>, req: PaymentRequirements): Promise<VerifyResponse>;
  settle(p: PaymentPayload<SettlePayload>, req: PaymentRequirements): Promise<SettleResponse>;
}

const MAX_BODY = 256 * 1024;

export async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    const b = c as Buffer;
    size += b.length;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(b);
  }
  if (size === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(text);
}

interface FacilitatorRequest {
  x402Version?: number;
  paymentPayload?: unknown;
  paymentRequirements?: unknown;
}

/**
 * Serves a facilitator under `prefix` (default `/facilitator`): POST /verify,
 * POST /settle, GET /supported. Returns false when the path is not its own.
 */
export function facilitatorHandler(fac: StellarBatchSettlementFacilitator, prefix = '/facilitator') {
  return async (req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> => {
    if (!path.startsWith(`${prefix}/`)) return false;
    const op = path.slice(prefix.length + 1);
    if (op === 'supported' && req.method === 'GET') {
      sendJson(res, 200, { kinds: [fac.supported()] });
      return true;
    }
    if ((op === 'verify' || op === 'settle') && req.method === 'POST') {
      let body: FacilitatorRequest;
      try {
        body = (await readJson(req)) as FacilitatorRequest;
      } catch (e) {
        sendJson(res, 400, { error: `bad request body: ${(e as Error).message}` });
        return true;
      }
      if (body.x402Version !== 2 || typeof body.paymentPayload !== 'object' || typeof body.paymentRequirements !== 'object' || body.paymentPayload === null || body.paymentRequirements === null) {
        sendJson(res, 400, { error: 'expected { x402Version: 2, paymentPayload, paymentRequirements }' });
        return true;
      }
      const req2 = body.paymentRequirements as PaymentRequirements;
      const out =
        op === 'verify'
          ? await fac.verify(body.paymentPayload as PaymentPayload<ClientPayload>, req2)
          : await fac.settle(body.paymentPayload as PaymentPayload<SettlePayload>, req2);
      sendJson(res, 200, out);
      return true;
    }
    sendJson(res, 404, { error: 'unknown facilitator route' });
    return true;
  };
}

/** Facilitator reached over HTTP (the resource server's view of it). */
export class HttpFacilitatorClient implements FacilitatorApi {
  readonly baseUrl: string;
  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private async post<T>(op: 'verify' | 'settle', p: unknown, req: PaymentRequirements): Promise<T> {
    const r = await fetch(`${this.baseUrl}/${op}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ x402Version: 2, paymentPayload: p, paymentRequirements: req }),
    });
    if (!r.ok) throw new Error(`facilitator /${op} HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return (await r.json()) as T;
  }

  verify(p: PaymentPayload<ClientPayload>, req: PaymentRequirements): Promise<VerifyResponse> {
    return this.post<VerifyResponse>('verify', p, req);
  }

  settle(p: PaymentPayload<SettlePayload>, req: PaymentRequirements): Promise<SettleResponse> {
    return this.post<SettleResponse>('settle', p, req);
  }

  async supported(): Promise<unknown> {
    const r = await fetch(`${this.baseUrl}/supported`);
    if (!r.ok) throw new Error(`facilitator /supported HTTP ${r.status}`);
    return r.json();
  }
}

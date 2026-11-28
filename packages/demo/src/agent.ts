// SPDX-License-Identifier: Apache-2.0
/**
 * Demo paying agent: the client half of the x402 loop.
 *
 *   request -> 402 + PAYMENT-REQUIRED -> sign authorization -> retry with
 *   PAYMENT-SIGNATURE -> 200 + PAYMENT-RESPONSE
 *
 * Signing uses the official `@x402/stellar` client by default, so the proof the
 * Relay Mesh node verifies is produced by the reference implementation. Pass
 * `signer: "relay-mesh"` to use this repository's own builder instead.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import {
  decodePaymentRequired,
  decodeSettleResponse,
  encodePaymentPayload,
  HEADER_PAYMENT_REQUIRED,
  HEADER_PAYMENT_RESPONSE,
  HEADER_PAYMENT_SIGNATURE,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirements,
  type SettleResponse,
  X402_VERSION,
} from "@relay-mesh/protocol";
import { buildExactPayment, isStellarNetwork, networkConfig } from "@relay-mesh/stellar";

export interface PaidFetchOptions {
  url: string;
  payerSecret: string;
  method?: string;
  body?: string;
  headers?: Record<string, string>;
  /** Refuse to pay more than this many atomic units. */
  maxAmount?: bigint;
  signer?: "official" | "relay-mesh";
  rpcUrl?: string;
  /** Called with the signed payload before it is sent. */
  onPayload?: (payload: PaymentPayload) => void;
  /** Awaited after signing and before the paid request is sent (used by outage drills). */
  beforePaidRequest?: () => Promise<void>;
}

export interface PaidFetchResult {
  status: number;
  body: string;
  paid: boolean;
  requirements?: PaymentRequirements;
  settlement?: SettleResponse;
  /** The server's explanation when the paid request was answered with 402 again. */
  serverError?: string;
  /** Routing detail reported by the demo resource server, when present. */
  route?: unknown;
  timings: { signMs: number; paidRequestMs: number; totalMs: number };
}

export async function signPayment(
  required: PaymentRequired,
  requirements: PaymentRequirements,
  payerSecret: string,
  signer: "official" | "relay-mesh" = "official",
  rpcUrl?: string,
): Promise<PaymentPayload> {
  if (signer === "relay-mesh") {
    const built = await buildExactPayment({
      requirements,
      payer: Keypair.fromSecret(payerSecret),
      network: networkConfig(requirements.network, { rpcUrl }),
      resource: required.resource,
    });
    return built.paymentPayload;
  }
  const scheme = new ExactStellarScheme(
    createEd25519Signer(payerSecret, requirements.network as `${string}:${string}`),
    rpcUrl ? { url: rpcUrl } : undefined,
  );
  const partial = await scheme.createPaymentPayload(X402_VERSION, requirements as never);
  return {
    x402Version: partial.x402Version,
    resource: required.resource,
    accepted: requirements,
    payload: partial.payload,
  };
}

/** Fetches a URL, paying for it over x402 if the server asks. */
export async function paidFetch(opts: PaidFetchOptions): Promise<PaidFetchResult> {
  const started = Date.now();
  const init = { method: opts.method ?? "GET", body: opts.body, headers: opts.headers };
  const first = await fetch(opts.url, init);
  if (first.status !== 402) {
    return { status: first.status, body: await first.text(), paid: false, timings: { signMs: 0, paidRequestMs: 0, totalMs: Date.now() - started } };
  }
  const header = first.headers.get(HEADER_PAYMENT_REQUIRED);
  if (!header) throw new Error("402 response without a PAYMENT-REQUIRED header");
  const required = decodePaymentRequired(header);
  const requirements = required.accepts.find(
    (a) => a.scheme === "exact" && isStellarNetwork(a.network) && a.extra?.areFeesSponsored === true,
  );
  if (!requirements) throw new Error("server offers no exact/Stellar payment option with sponsored fees");
  if (opts.maxAmount !== undefined && BigInt(requirements.amount) > opts.maxAmount) {
    throw new Error(`price ${requirements.amount} exceeds the spending limit ${opts.maxAmount}`);
  }

  const signStarted = Date.now();
  const payload = await signPayment(required, requirements, opts.payerSecret, opts.signer, opts.rpcUrl);
  const signMs = Date.now() - signStarted;
  opts.onPayload?.(payload);
  await opts.beforePaidRequest?.();

  const paidStarted = Date.now();
  const second = await fetch(opts.url, {
    ...init,
    headers: { ...opts.headers, [HEADER_PAYMENT_SIGNATURE]: encodePaymentPayload(payload) },
  });
  const response = second.headers.get(HEADER_PAYMENT_RESPONSE);
  const route = second.headers.get("x-relay-route");
  const again = second.headers.get(HEADER_PAYMENT_REQUIRED);
  return {
    serverError: again ? decodePaymentRequired(again).error : undefined,
    status: second.status,
    body: await second.text(),
    paid: second.status === 200,
    requirements,
    settlement: response ? decodeSettleResponse(response) : undefined,
    route: route ? JSON.parse(route) : undefined,
    timings: { signMs, paidRequestMs: Date.now() - paidStarted, totalMs: Date.now() - started },
  };
}

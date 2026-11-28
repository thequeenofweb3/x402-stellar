// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import type { PaymentPayload, PaymentRequired, SettleResponse } from "./types.ts";

/** HTTP transport header names (specs/transports-v2/http.md). */
export const HEADER_PAYMENT_REQUIRED = "PAYMENT-REQUIRED";
export const HEADER_PAYMENT_SIGNATURE = "PAYMENT-SIGNATURE";
export const HEADER_PAYMENT_RESPONSE = "PAYMENT-RESPONSE";

export function encodeHeader(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

export function decodeHeader<T>(value: string): T {
  return JSON.parse(Buffer.from(value, "base64").toString("utf8")) as T;
}

export const encodePaymentRequired = (v: PaymentRequired) => encodeHeader(v);
export const decodePaymentRequired = (v: string) => decodeHeader<PaymentRequired>(v);
export const encodePaymentPayload = (v: PaymentPayload) => encodeHeader(v);
export const decodePaymentPayload = (v: string) => decodeHeader<PaymentPayload>(v);
export const encodeSettleResponse = (v: SettleResponse) => encodeHeader(v);
export const decodeSettleResponse = (v: string) => decodeHeader<SettleResponse>(v);

/**
 * Stable identifier for a payment proof: the SHA-256 of the signed
 * transaction XDR for `exact` on Stellar, or of the canonical payload JSON for
 * anything else. Two requests carry the same proof iff the fingerprints match.
 */
export function paymentFingerprint(payload: PaymentPayload): string {
  const tx = (payload.payload as { transaction?: unknown } | undefined)?.transaction;
  const material = typeof tx === "string" ? tx : JSON.stringify(payload.payload);
  return createHash("sha256").update(material).digest("hex");
}

export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Host part of a resource URL, used as `resource_server_domain` in request logs. */
export function resourceDomain(payload: PaymentPayload): string | null {
  const url = payload.resource?.url;
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

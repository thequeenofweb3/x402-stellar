// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import {
  decodePaymentPayload,
  decodePaymentRequired,
  encodePaymentPayload,
  encodePaymentRequired,
  facilitatorRequestSchema,
  type PaymentPayload,
  paymentFingerprint,
  paymentRequirementsSchema,
  resourceDomain,
} from "../src/index.ts";

const requirements = {
  scheme: "exact",
  network: "stellar:testnet",
  amount: "10000000",
  asset: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  payTo: "GBHEGW3KWOY2OFH767EDALFGCUTBOEVBDQMCKU4APMDLQNBW5QV3W3KO",
  maxTimeoutSeconds: 60,
  extra: { areFeesSponsored: true },
};
const payload: PaymentPayload = {
  x402Version: 2,
  resource: { url: "https://api.example.com/weather" },
  accepted: requirements,
  payload: { transaction: "AAAAAgAAAAA=" },
};

describe("HTTP transport codecs", () => {
  it("round-trips headers as base64 JSON", () => {
    expect(decodePaymentPayload(encodePaymentPayload(payload))).toEqual(payload);
    const required = { x402Version: 2, resource: { url: "https://x.test/a" }, accepts: [requirements] };
    expect(decodePaymentRequired(encodePaymentRequired(required))).toEqual(required);
  });

  it("decodes the example header from the spec", () => {
    const header = Buffer.from(JSON.stringify({ x402Version: 2, error: "PAYMENT-SIGNATURE header is required", resource: { url: "u" }, accepts: [] })).toString("base64");
    expect(decodePaymentRequired(header).error).toBe("PAYMENT-SIGNATURE header is required");
  });
});

describe("paymentFingerprint", () => {
  it("depends only on the signed transaction", () => {
    const sameProof = { ...payload, resource: { url: "https://other.example/x" } };
    expect(paymentFingerprint(sameProof)).toBe(paymentFingerprint(payload));
    const otherProof = { ...payload, payload: { transaction: "AAAAAgAAAAB=" } };
    expect(paymentFingerprint(otherProof)).not.toBe(paymentFingerprint(payload));
  });
});

describe("schemas", () => {
  it("accept the request shape the official client sends", () => {
    const body = { x402Version: 2, paymentPayload: payload, paymentRequirements: requirements };
    expect(facilitatorRequestSchema.safeParse(body).success).toBe(true);
  });

  it("reject non-integer amounts", () => {
    expect(paymentRequirementsSchema.safeParse({ ...requirements, amount: "1.5" }).success).toBe(false);
    expect(paymentRequirementsSchema.safeParse({ ...requirements, amount: "-1" }).success).toBe(false);
  });

  it("extracts the resource host", () => {
    expect(resourceDomain(payload)).toBe("api.example.com");
    expect(resourceDomain({ ...payload, resource: undefined })).toBeNull();
  });
});

// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";

export const resourceInfoSchema = z
  .object({
    url: z.string(),
    description: z.string().optional(),
    mimeType: z.string().optional(),
    serviceName: z.string().optional(),
    tags: z.array(z.string()).optional(),
    iconUrl: z.string().optional(),
  })
  .passthrough();

export const paymentRequirementsSchema = z
  .object({
    scheme: z.string().min(1),
    network: z.string().min(1),
    amount: z.string().regex(/^\d+$/, "amount must be a non-negative integer string"),
    asset: z.string().min(1),
    payTo: z.string().min(1),
    maxTimeoutSeconds: z.number().int().positive(),
    extra: z.record(z.unknown()).optional(),
  })
  .passthrough();

export const paymentPayloadSchema = z
  .object({
    x402Version: z.number().int(),
    resource: resourceInfoSchema.optional(),
    accepted: paymentRequirementsSchema,
    payload: z.record(z.unknown()),
    extensions: z.record(z.unknown()).optional(),
  })
  .passthrough();

export const facilitatorRequestSchema = z
  .object({
    x402Version: z.number().int().optional(),
    paymentPayload: paymentPayloadSchema,
    paymentRequirements: paymentRequirementsSchema,
  })
  .passthrough();

export const paymentRequiredSchema = z
  .object({
    x402Version: z.number().int(),
    error: z.string().optional(),
    resource: resourceInfoSchema,
    accepts: z.array(paymentRequirementsSchema).min(1),
    extensions: z.record(z.unknown()).optional(),
  })
  .passthrough();

export const verifyResponseSchema = z
  .object({
    isValid: z.boolean(),
    invalidReason: z.string().optional(),
    invalidMessage: z.string().optional(),
    payer: z.string().optional(),
    extensions: z.record(z.unknown()).optional(),
    extra: z.record(z.unknown()).optional(),
  })
  .passthrough();

export const settleResponseSchema = z
  .object({
    success: z.boolean(),
    errorReason: z.string().optional(),
    errorMessage: z.string().optional(),
    payer: z.string().optional(),
    transaction: z.string(),
    network: z.string(),
    amount: z.string().optional(),
    extensions: z.record(z.unknown()).optional(),
  })
  .passthrough();

export const supportedResponseSchema = z
  .object({
    kinds: z.array(
      z
        .object({
          x402Version: z.number(),
          scheme: z.string(),
          network: z.string(),
          extra: z.record(z.unknown()).optional(),
        })
        .passthrough(),
    ),
    // Required by the spec (7.3.1). Deployed facilitators have been seen to omit
    // it, so readers default it; the conformance suite reports the omission.
    extensions: z.array(z.string()).default([]),
    signers: z.record(z.array(z.string())),
  })
  .passthrough();

export const meshVerifyResponseSchema = z
  .object({
    verified: z.boolean(),
    reason: z.string().optional(),
    settlement_ref: z.string(),
    payer: z.string().optional(),
  })
  .passthrough();

export const meshSettleResponseSchema = z
  .object({
    soroban_tx_hash: z.string(),
    status: z.enum(["submitted", "confirmed", "failed"]),
    reason: z.string().optional(),
  })
  .passthrough();

export const meshHealthResponseSchema = z
  .object({
    status: z.enum(["ok", "degraded", "down"]),
    version: z.string().min(1),
    last_settlement_ts: z.string().datetime({ offset: true }).nullable(),
  })
  .passthrough();

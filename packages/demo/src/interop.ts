// SPDX-License-Identifier: Apache-2.0
/**
 * Drop-in check against the reference stack: the official `@x402/core`
 * HTTPFacilitatorClient talks to a facilitator URL, using a payment created by
 * the official `@x402/stellar` client. If a Relay Mesh node is a drop-in
 * alternative, this works with no code written for it, and the responses pass
 * the official client's own schema validation.
 */
import { HTTPFacilitatorClient } from "@x402/core/server";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import type { PaymentRequirements } from "@relay-mesh/protocol";

export interface InteropResult {
  supportedKinds: number;
  verify: { isValid: boolean; invalidReason?: string; payer?: string };
  settle?: { success: boolean; transaction: string; errorReason?: string };
}

export async function officialClientRoundTrip(
  facilitatorUrl: string,
  payerSecret: string,
  requirements: PaymentRequirements,
  settle: boolean,
): Promise<InteropResult> {
  const client = new HTTPFacilitatorClient({ url: facilitatorUrl });
  const supported = await client.getSupported();
  const scheme = new ExactStellarScheme(createEd25519Signer(payerSecret, requirements.network as `${string}:${string}`));
  // The reference client calls the RPC with no retry of its own. Building is
  // safe to repeat: a proof that was built but never handed over just expires.
  let partial: Awaited<ReturnType<typeof scheme.createPaymentPayload>> | undefined;
  for (let attempt = 1; !partial; attempt++) {
    try {
      partial = await scheme.createPaymentPayload(2, requirements as never);
    } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise((r) => setTimeout(r, 3_000 * attempt));
    }
  }
  const payload = { x402Version: partial.x402Version, accepted: requirements, payload: partial.payload } as never;
  const verify = await client.verify(payload, requirements as never);
  const result: InteropResult = {
    supportedKinds: supported.kinds.length,
    verify: { isValid: verify.isValid, invalidReason: verify.invalidReason, payer: verify.payer },
  };
  if (settle && verify.isValid) {
    const settled = await client.settle(payload, requirements as never);
    result.settle = { success: settled.success, transaction: settled.transaction, errorReason: settled.errorReason };
  }
  return result;
}

// SPDX-License-Identifier: Apache-2.0
/**
 * XST-005 evidence driver (testnet only, throwaway keys from .cache/relay-mesh).
 *
 * Runs the part of `pnpm e2e` step "payer shapes" that e2e did not reach on
 * 2026-12-05 (the batching step before it failed on an archived router
 * contract): a 2-of-3 multisig payer built with relay-mesh's own
 * `buildExactPayment` + `multisigPayer` under stellar-sdk 17, verified and
 * settled with the facilitator's own `verifyExactPayment` and `submitSingle`,
 * then an under-authorized proof that must be refused.
 *
 *   npx tsx work/XST-005/multisig-payer-check.ts
 */
import { submitSingle, verifyExactPayment, type VerifyContext } from "@relay-mesh/facilitator";
import { type PaymentRequirements, STELLAR_TESTNET } from "@relay-mesh/protocol";
import { buildExactPayment, estimateLedgerSeconds, multisigPayer, nativeAssetContract } from "@relay-mesh/stellar";
import { ensureMultisig } from "../../scripts/relay-mesh/multisig.ts";
import { keypair, loadKeys, NETWORK, server } from "../../scripts/relay-mesh/lib.ts";

const keys = loadKeys();
const facilitator = keypair(keys, "nodeA");
const requirements: PaymentRequirements = {
  scheme: "exact",
  network: STELLAR_TESTNET,
  amount: "3000",
  asset: nativeAssetContract(STELLAR_TESTNET),
  payTo: keys.conformanceSink.public,
  maxTimeoutSeconds: 180,
  extra: { areFeesSponsored: true },
};
const ctx: VerifyContext = {
  network: NETWORK,
  server,
  facilitatorAddresses: new Set([facilitator.publicKey()]),
  maxTransactionFeeStroops: 50_000,
  inclusionFeeStroops: 100,
  expirationLedgerTolerance: 2,
  ledgerSeconds: () => estimateLedgerSeconds(NETWORK),
};

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function main(): Promise<void> {
  const msig = keypair(keys, "multisigPayer");
  const b = keypair(keys, "payerSignerB");
  const c = keypair(keys, "payerSignerC");
  const setup = await ensureMultisig(msig, [b.publicKey(), c.publicKey()], 2);
  console.log(`multisig payer ${msig.publicKey()} is 2-of-3${setup ? `, set up in tx ${setup}` : " (already set up)"}`);

  // Under-authorized: the account's own key alone, weight 1 of 2. Must be refused.
  const bad = await buildExactPayment({ requirements, payer: multisigPayer(msig.publicKey(), [msig]), network: NETWORK, overrides: { skipFinalSimulation: true } });
  const no = await verifyExactPayment(ctx, bad.paymentPayload, requirements);
  check(no.response.isValid === false, "an under-authorized multisig payment was accepted");
  console.log(`under-authorized proof refused: ${no.response.invalidReason}`);

  // Valid: the two added signers, without the account's own key. buildExactPayment's
  // enforcing-mode simulation already proves the network accepts the signatures.
  const good = await buildExactPayment({ requirements, payer: multisigPayer(msig.publicKey(), [b, c]), network: NETWORK });
  const yes = await verifyExactPayment(ctx, good.paymentPayload, requirements);
  check(yes.response.isValid && yes.verified, `valid multisig payment rejected: ${yes.response.invalidReason} ${yes.response.invalidMessage ?? ""}`);
  check(yes.response.payer === msig.publicKey(), "verify named the wrong payer");
  console.log(`valid proof verified, credential ${yes.payerEntry?.credentialKind}, expiration ledger ${yes.payerEntry?.signatureExpirationLedger}`);

  const settled = await submitSingle({ server, networkPassphrase: NETWORK.passphrase, inclusionFeeStroops: 100, maxTransactionFeeStroops: 50_000, pollIntervalMs: 1_000 }, { keypair: facilitator }, yes.verified, requirements);
  check(settled.status === "confirmed", `settle ended ${settled.status}`);
  const onChain = await server.getTransaction(settled.hash);
  check(onChain.status === "SUCCESS", `tx ${settled.hash} is ${onChain.status} on chain`);
  console.log(`settled and confirmed on chain: tx ${settled.hash}, ledger ${onChain.ledger}`);
}

main().then(
  () => console.log("multisig payer check passed"),
  (err: unknown) => {
    console.error(`multisig payer check FAILED: ${(err as Error).message}`);
    process.exit(1);
  },
);

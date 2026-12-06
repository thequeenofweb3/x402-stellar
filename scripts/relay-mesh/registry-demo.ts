// SPDX-License-Identifier: Apache-2.0
/**
 * Exercises the deployed staking and slashing registry on testnet, end to end:
 *
 *   0. the registry's admin account is a 2-of-3 multisig (set up on first run)
 *   1. two operators register permissionlessly by bonding stake
 *   2. the admin slashes one for a liveness breach: with one of three
 *      signatures the network refuses it, with two it goes through; the
 *      operator disputes; two signers reverse it
 *   3. a third party opens a censorship challenge; it goes unanswered; anyone
 *      converts it into a slash; the dispute window passes; anyone finalizes
 *      it and the bond moves to the treasury
 *   4. an operator starts unbonding, is refused an early withdrawal, and
 *      withdraws once the delay has passed
 *
 * Every step is a real testnet transaction. Run after `pnpm contracts:deploy`.
 */
import { createHash } from "node:crypto";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { readContract } from "@relay-mesh/mesh";
import { expectRefused, expectRefusedUntil, invoke, keypair, loadContracts, loadKeys, NETWORK, server, sleep, TESTNET_REGISTRY, xlmBalance } from "./lib.ts";
import { accountSigners, check, describeProposal, ensureMultisig, type Proposal, propose, sign, submit } from "./multisig.ts";

/** A proposal travels between signers as JSON; pass it through that form here too. */
const handOver = (p: Proposal): Proposal => JSON.parse(JSON.stringify(p)) as Proposal;

const addr = (a: string) => Address.fromString(a).toScVal();
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const str = (s: string) => nativeToScVal(s, { type: "string" });
const bytes32 = (b: Uint8Array) => xdr.ScVal.scvBytes(b);
const xlm = (stroops: bigint) => `${(Number(stroops) / 1e7).toFixed(2)} XLM`;
/** `#[contracttype]` enums with explicit discriminants are encoded as u32. */
const REASON = { incorrectVerification: 0, censorshipProven: 1, livenessBreach: 2 };

async function waitForLedger(target: number, why: string): Promise<void> {
  for (;;) {
    const now = (await server.getLatestLedger()).sequence;
    if (now > target) return;
    process.stdout.write(`\r      waiting for ledger ${target + 1} (${why}), now ${now}   `);
    await sleep(2_500);
  }
}

async function main(): Promise<void> {
  const keys = loadKeys();
  const { registry } = loadContracts();
  if (!registry) throw new Error("registry not deployed. Run: pnpm contracts:deploy");
  const read = (method: string, args: xdr.ScVal[] = []) => readContract(server, NETWORK, registry, method, args);
  const admin = keypair(keys, "admin");
  const signerB = keypair(keys, "adminSignerB");
  const signerC = keypair(keys, "adminSignerC");
  // Pays the fee for admin calls. It has no authority over the registry.
  const relayer = keypair(keys, "deployer");
  const opA = keypair(keys, "operatorA");
  const opB = keypair(keys, "operatorB");
  const challenger = keypair(keys, "challenger");
  const hashes: Record<string, string> = {};
  const step = (n: number, title: string) => console.log(`\n[${n}] ${title}`);

  console.log(`registry ${registry}`);

  step(0, "the admin is a 2-of-3 multisig account");
  const setup = await ensureMultisig(admin, [signerB.publicKey(), signerC.publicKey()], 2);
  if (setup) hashes["admin becomes 2-of-3"] = setup;
  const acct = await accountSigners(admin.publicKey());
  console.log(`      admin ${admin.publicKey()}${setup ? `  set up in tx ${setup}` : "  (already set up)"}`);
  for (const s of acct.signers) console.log(`        signer ${s.key}  weight ${s.weight}`);
  console.log(`        threshold for contract authorization: ${acct.thresholds.medium}`);
  if (acct.thresholds.medium !== 2 || acct.signers.filter((s) => s.weight === 1).length !== 3) throw new Error("admin is not a 2-of-3 multisig");

  // A run cut short can leave a slash whose dispute window has since closed.
  // Anyone may finalize those; an open one would block the withdrawal in step 4.
  const latest = (await server.getLatestLedger()).sequence;
  for (let id = 1; id <= Number(await read("slash_count")); id++) {
    const rec = (await read("get_slash", [u32(id)])) as { status: number; dispute_deadline_ledger: number } | null;
    if (rec && rec.status === 0 && latest > rec.dispute_deadline_ledger) {
      const done = await invoke(registry, "finalize_slash", [u32(id)], challenger);
      console.log(`      housekeeping: slash #${id} left pending by an earlier run finalized  tx ${done.hash}`);
    }
  }

  step(1, "permissionless registration with bonded stake");
  for (const [op, url, nodeKey] of [
    [opA, "http://127.0.0.1:4101", keys.nodeA.public],
    [opB, "http://127.0.0.1:4102", keys.nodeB.public],
  ] as const) {
    const existing = (await read("get_node", [addr(op.publicKey())])) as { status: number } | null;
    if (existing && existing.status !== 2) {
      console.log(`      ${op.publicKey().slice(0, 8)}... already registered`);
      continue;
    }
    const r = await invoke(
      registry,
      "register",
      [addr(op.publicKey()), str(url), bytes32(Address.fromString(nodeKey).toBuffer()), i128(TESTNET_REGISTRY.minStake * 2n)],
      op,
    );
    hashes[`register ${url}`] = r.hash;
    console.log(`      ${op.publicKey().slice(0, 8)}... bonded ${xlm(TESTNET_REGISTRY.minStake * 2n)} for ${url}  tx ${r.hash}`);
  }
  console.log(`      total staked: ${xlm((await read("total_staked")) as bigint)}`);

  step(2, "liveness slash, disputed by the operator, reversed by the admin");
  const evidence = `mesh:liveness:${createHash("sha256").update(`demo ${Date.now()}`).digest("hex")}`;
  const proposed = await propose({
    contract: registry,
    method: "slash",
    args: [addr(opB.publicKey()), u32(REASON.livenessBreach), str(evidence), i128(30_0000000n)],
    account: admin.publicKey(),
  });
  console.log(`      proposed ${describeProposal(proposed).call.slice(0, 90)}...`);
  console.log(`      hash to sign ${proposed.payloadHash}`);
  // Signer 1 signs. One signature carries weight 1 against a threshold of 2.
  const once = sign(handOver(proposed), admin);
  const alone = await check(once);
  if (alone.ok) throw new Error("a single signature was enough: the admin is not behaving as a multisig");
  console.log(`      one signature of three: simulation refuses it (${alone.reason})`);
  // Signer 2 signs the same proposal on their side.
  const twice = sign(handOver(once), signerB);
  const both = await check(twice);
  if (!both.ok) throw new Error(`two signatures were refused: ${both.reason}`);
  // Put the under-signed call on-chain anyway, so the refusal is the network's own.
  const before = Number(await read("slash_count"));
  const refused = await submit(once, relayer, both.simulation);
  if (refused.status !== "FAILED") throw new Error(`an admin slash with one signature was accepted on-chain (${refused.hash})`);
  hashes["slash, 1 of 3 signatures (FAILED)"] = refused.hash;
  if (Number(await read("slash_count")) !== before) throw new Error("the refused slash left a record");
  console.log(`      one signature of three, submitted anyway: FAILED on-chain, no slash recorded  tx ${refused.hash}`);
  const slash1 = await submit(twice, relayer);
  if (slash1.status !== "SUCCESS") throw new Error(`an admin slash with two signatures failed on-chain (${slash1.hash})`);
  const id1 = Number(slash1.value);
  hashes["slash, 2 of 3 signatures"] = slash1.hash;
  console.log(`      two signatures of three: slash #${id1} of 30 XLM held in escrow, evidence ${evidence.slice(0, 30)}...  tx ${slash1.hash}`);
  const dispute = await invoke(registry, "dispute", [addr(opB.publicKey()), u32(id1)], opB);
  hashes.dispute = dispute.hash;
  console.log(`      operator disputed  tx ${dispute.hash}`);
  const refusal = await expectRefused(registry, "finalize_slash", [u32(id1)], challenger);
  console.log(`      finalizing a disputed slash is refused: ${refusal}`);
  // A different pair this time: any two of the three will do.
  const reversal = await propose({ contract: registry, method: "resolve_dispute", args: [u32(id1), nativeToScVal(false)], account: admin.publicKey() });
  const resolve = await submit(sign(handOver(sign(handOver(reversal), signerC)), signerB), relayer);
  if (resolve.status !== "SUCCESS") throw new Error(`resolve_dispute failed on-chain (${resolve.hash})`);
  hashes["resolve_dispute, 2 of 3 (reversed)"] = resolve.hash;
  const afterReverse = (await read("get_node", [addr(opB.publicKey())])) as { staked: bigint };
  console.log(`      signers B and C reversed it; stake back to ${xlm(afterReverse.staked)}  tx ${resolve.hash}`);

  step(3, "censorship challenge left unanswered, slashed and finalized without the admin");
  const payloadHash = createHash("sha256").update(`censored payment ${Date.now()}`).digest();
  const opened = await invoke(registry, "open_challenge", [addr(challenger.publicKey()), addr(opA.publicKey()), bytes32(payloadHash)], challenger);
  const challengeId = Number(opened.value);
  hashes.open_challenge = opened.hash;
  const challenge = (await read("get_challenge", [u32(challengeId)])) as { deadline_ledger: number };
  console.log(`      challenge #${challengeId} opened with a ${xlm(TESTNET_REGISTRY.challengeBond)} bond, deadline ledger ${challenge.deadline_ledger}  tx ${opened.hash}`);
  console.log(`      converting it before the deadline: ${await expectRefusedUntil(registry, "slash_unanswered", [u32(challengeId)], challenger, challenge.deadline_ledger)}`);
  await waitForLedger(challenge.deadline_ledger, "challenge deadline");
  const treasuryBefore = await xlmBalance(keys.treasury.public);
  const slash2 = await invoke(registry, "slash_unanswered", [u32(challengeId)], challenger);
  const id2 = Number(slash2.value);
  hashes["slash_unanswered (censorship)"] = slash2.hash;
  const rec2 = (await read("get_slash", [u32(id2)])) as { dispute_deadline_ledger: number; amount: bigint };
  console.log(`\n      slash #${id2} of ${xlm(rec2.amount)} raised by the challenger  tx ${slash2.hash}`);
  await waitForLedger(rec2.dispute_deadline_ledger, "dispute window");
  const fin = await invoke(registry, "finalize_slash", [u32(id2)], challenger);
  hashes.finalize_slash = fin.hash;
  const treasuryAfter = await xlmBalance(keys.treasury.public);
  console.log(`\n      finalized; treasury received ${xlm(treasuryAfter - treasuryBefore)}  tx ${fin.hash}`);
  if (treasuryAfter - treasuryBefore !== rec2.amount) throw new Error("treasury did not receive the slashed amount");

  step(4, "unbonding delay");
  const nodeA = (await read("get_node", [addr(opA.publicKey())])) as { staked: bigint; status: number };
  console.log(`      operator A has ${xlm(nodeA.staked)} bonded after the slash, status ${["active", "jailed", "exited"][nodeA.status]}`);
  const unbond = await invoke(registry, "begin_unbond", [addr(opA.publicKey()), i128(nodeA.staked)], opA);
  hashes.begin_unbond = unbond.hash;
  const unbonding = (await read("get_node", [addr(opA.publicKey())])) as { unbonding_unlock_ledger: number; unbonding: bigint };
  console.log(`      unbonding ${xlm(unbonding.unbonding)}, unlocks at ledger ${unbonding.unbonding_unlock_ledger}  tx ${unbond.hash}`);
  console.log(`      withdrawing before the unlock: ${await expectRefusedUntil(registry, "withdraw", [addr(opA.publicKey())], opA, unbonding.unbonding_unlock_ledger - 1)}`);
  await waitForLedger(unbonding.unbonding_unlock_ledger, "unbonding delay");
  const withdraw = await invoke(registry, "withdraw", [addr(opA.publicKey())], opA);
  hashes.withdraw = withdraw.hash;
  console.log(`\n      withdrew ${xlm(BigInt(withdraw.value as bigint))}  tx ${withdraw.hash}`);

  console.log("\nregistry state");
  console.log(`  nodes:        ${await read("node_count")}`);
  console.log(`  total staked: ${xlm((await read("total_staked")) as bigint)}`);
  console.log(`  slashes:      ${await read("slash_count")}`);
  console.log("\ntransactions");
  for (const [k, v] of Object.entries(hashes)) console.log(`  ${k.padEnd(36)} ${v}`);
  console.log("\nREGISTRY DEMO PASSED");
}

main().catch((err) => {
  console.error(`\nregistry-demo: ${(err as Error).message}`);
  process.exit(1);
});

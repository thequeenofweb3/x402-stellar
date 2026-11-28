// SPDX-License-Identifier: Apache-2.0
// The app's figures must be exactly what the fixtures say (no invented numbers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { xlm, int } from '../src/lib/format.ts';

const demo = JSON.parse(readFileSync(new URL('../src/data/demo.json', import.meta.url), 'utf8'));
const e2e = JSON.parse(readFileSync(new URL('../../fixtures/batch-settlement/testnet/e2e-run.json', import.meta.url), 'utf8'));

test('xlm formatting is exact', () => {
  assert.equal(xlm('5350000'), '0.535');
  assert.equal(xlm('303509316'), '30.3509316');
  assert.equal(xlm(50_000_000n), '5');
  assert.equal(xlm('-10000'), '-0.001');
  assert.equal(xlm('123456789012345678901'), '12,345,678,901,234.5678901');
  assert.equal(int('3110399'), '3,110,399');
});

test('headline figures match the e2e fixture', () => {
  const steps = e2e.steps as Array<Record<string, unknown>>;
  const claimAt = steps.findIndex((s) => s.step === 'claim');
  const claim = steps[claimAt]!;
  assert.equal(demo.e2e.figures.paidRequestsBeforeClaim, steps.slice(0, claimAt).filter((s) => String(s.step).startsWith('paid:')).length);
  assert.equal(demo.e2e.figures.claimPaid, claim.paid);
  assert.equal(BigInt(demo.e2e.figures.claimSignedTotal), (claim.signedCeilings as string[]).reduce((a, b) => a + BigInt(b), 0n));
  assert.equal(demo.e2e.figures.claimTx, claim.tx);
  assert.equal(demo.e2e.claimBatch.length, e2e.claimBatchSimulation.length);
});

test('session summary is consistent with the final on-chain reads', () => {
  if (!demo.session) return;
  const s = demo.session.summary;
  // Everything the paid API charged ended up claimed on chain (batches plus the claim inside the refund).
  assert.equal(s.finalClaimedOnchain, s.charged);
  assert.equal(s.paidRequests, s.depositTransactions + s.voucherOnlyRequests);
});

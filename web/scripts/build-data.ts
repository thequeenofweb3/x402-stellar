// SPDX-License-Identifier: Apache-2.0
// `pnpm demo:data`: builds web/src/data/demo.json from the project's checked-in
// testnet fixtures. Every figure the app shows is computed here from a
// capture, and carries the capture's provenance. No network, no invented
// numbers. Estimates are computed from captured values and labelled [E].
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = <T>(rel: string): T => JSON.parse(readFileSync(new URL(rel, root), 'utf8')) as T;

interface Step {
  step: string;
  at: string;
  [k: string]: unknown;
}
interface Cost {
  instructions: number;
  diskReadBytes: number;
  writeBytes: number;
  readOnlyEntries: number;
  readWriteEntries: number;
  minResourceFee: string;
}
interface E2E {
  provenance: { script: string; rpc: string; network: string; capturedAt: string; protocolVersion: number; note: string; withdrawDelaySeconds: number };
  contract: { contractId: string; wasmHash: string; uploadTx: string; createTx: string };
  token: string;
  channels: { A: string; B: string };
  steps: Step[];
  submittedCosts: Array<Cost & { fn: string }>;
  claimBatchSimulation: Array<Cost & { rows: number; ok: boolean }>;
}
interface Spike {
  provenance: { script: string; capturedAt: string; protocolVersion: number; latestLedgerAtStart: number };
  networkSettings: {
    maxEntryTtl: number;
    contractLedgerCostV0: { wire: { configSetting: { contractLedgerCost: { txMaxWriteBytes: number; txMaxWriteLedgerEntries: number } } } };
    contractComputeV0: { wire: { configSetting: { contractCompute: { txMaxInstructions: string } } } };
  };
}

const e2e = read<E2E>('fixtures/batch-settlement/testnet/e2e-run.json');
const spike = read<Spike>('fixtures/batch-settlement/testnet/spike-auth-expiry.json');
const sessionPath = new URL('fixtures/batch-settlement/testnet/demo-session.json', root);
interface SessionRaw {
  log: Array<{ kind: string; actor: string; tx?: string; event?: { kind: string; payloadType?: string; charged?: string; amount?: string } }>;
  final: Array<{ onchain: { totalClaimed: string } | null; onchainLedger: number | null }>;
  wire: Array<{ label: string }>;
  [k: string]: unknown;
}
const sessionRaw: SessionRaw | null = existsSync(sessionPath) ? (JSON.parse(readFileSync(sessionPath, 'utf8')) as SessionRaw) : null;
// Keep the first wire example per label (older captures recorded one set per agent).
const session = sessionRaw
  ? (() => {
      const seen = new Set<string>();
      const wire = sessionRaw.wire.filter((w) => (seen.has(w.label) ? false : (seen.add(w.label), true)));
      const api = sessionRaw.log.filter((l) => l.actor === 'paid API' && l.event);
      const paid = api.filter((l) => l.event!.kind === 'paid');
      const sum = (xs: Array<string | undefined>) => xs.reduce((a, b) => a + BigInt(b ?? '0'), 0n).toString();
      return {
        ...sessionRaw,
        wire,
        summary: {
          paidRequests: paid.length,
          depositTransactions: paid.filter((l) => l.event!.payloadType === 'deposit').length,
          voucherOnlyRequests: paid.filter((l) => l.event!.payloadType === 'voucher').length,
          charged: sum(paid.map((l) => l.event!.charged)),
          claimTransactions: api.filter((l) => l.event!.kind === 'claim').length,
          claimed: sum(api.filter((l) => l.event!.kind === 'claim').map((l) => l.event!.amount)),
          refunds: api.filter((l) => l.event!.kind === 'refund').length,
          refunded: sum(api.filter((l) => l.event!.kind === 'refund').map((l) => l.event!.amount)),
          finalClaimedOnchain: sum(sessionRaw.final.map((c) => c.onchain?.totalClaimed)),
          finalReadLedger: Math.max(0, ...sessionRaw.final.map((c) => c.onchainLedger ?? 0)),
        },
      };
    })()
  : null;

const steps = e2e.steps;
const find = (name: string): Step => {
  const s = steps.find((x) => x.step === name);
  if (!s) throw new Error(`e2e fixture has no step ${name}`);
  return s;
};
const claimIdx = steps.findIndex((s) => s.step === 'claim');
const paidBeforeClaim = steps.slice(0, claimIdx).filter((s) => s.step.startsWith('paid:'));
const deposits = paidBeforeClaim.filter((s) => s.step === 'paid:deposit');
const claim = find('claim');
const signedCeilings = (claim.signedCeilings as string[]).map(BigInt);
const signedTotal = signedCeilings.reduce((a, b) => a + b, 0n);

// Per-row claim cost: linear fit over the captured 1..K simulation (first and last point).
const sims = e2e.claimBatchSimulation.filter((r) => r.ok);
const first = sims[0]!;
const last = sims[sims.length - 1]!;
const span = last.rows - first.rows;
const perRowInstr = (last.instructions - first.instructions) / span;
const perRowWrite = (last.writeBytes - first.writeBytes) / span;
const perRowFee = (Number(last.minResourceFee) - Number(first.minResourceFee)) / span;
const lc = spike.networkSettings.contractLedgerCostV0.wire.configSetting.contractLedgerCost;
const txMaxInstr = Number(spike.networkSettings.contractComputeV0.wire.configSetting.contractCompute.txMaxInstructions);
const rowsByWrite = Math.floor((lc.txMaxWriteBytes - first.writeBytes) / perRowWrite) + 1;
const rowsByInstr = Math.floor((txMaxInstr - first.instructions) / perRowInstr) + 1;
const rowsByEntries = lc.txMaxWriteLedgerEntries - (first.readWriteEntries - 1);

const channelOf = (prefix: string): 'A' | 'B' => (e2e.channels.A.startsWith(prefix) ? 'A' : 'B');

const timeline = steps
  .filter((s) => !['funded', 'batch-sim'].includes(s.step))
  .map((s) => {
    const base = { step: s.step, at: s.at, tx: typeof s.tx === 'string' && s.tx ? s.tx : null };
    switch (s.step) {
      case 'deployed':
        return { ...base, tx: s.createTx as string, title: 'Channel contract deployed', detail: 'One instance holds many channels.' };
      case 'parity':
        return { ...base, title: 'Byte parity checked', detail: 'The deployed contract computed the same channel id and voucher message as the TypeScript encoder.' };
      case 'paid:deposit':
      case 'paid:voucher':
        return {
          ...base,
          title: s.step === 'paid:deposit' ? `Agent ${channelOf(s.channel as string)}: deposit + first request` : `Agent ${channelOf(s.channel as string)}: paid request (voucher only)`,
          channel: channelOf(s.channel as string),
          signedMax: s.max as string,
          charged: s.actual as string,
          chargedCumulative: s.chargedCumulative as string,
          onchain: s.step === 'paid:deposit',
        };
      case 'claim':
        return { ...base, title: 'One claim transaction settles both channels', paid: s.paid as string, rows: s.rows as number, signedCeilings: s.signedCeilings as string[] };
      case 'claim-replay':
        return { ...base, title: 'Same claim batch replayed', paid: s.paid as string, detail: 'Valid signatures, but at or below what was already claimed: pays nothing.' };
      case 'refund':
        return { ...base, title: 'Cooperative refund of channel B', paid: s.amount as string, detail: `Refund nonce now ${String(s.refundNonceAfter)}.` };
      case 'initiate-withdraw':
        return { ...base, title: 'Agent A starts a timed withdrawal', ledger: s.ledger as number, detail: `Withdraw delay on this deployment: ${e2e.provenance.withdrawDelaySeconds} s.` };
      case 'finalize-too-early':
        return { ...base, title: 'Finalize before the delay', refused: true, detail: `${String(s.errorReason)}. Likely cause [I: from the contract code, WithdrawDelayNotElapsed]: the delay had not elapsed. The capture holds only this generic error, not the contract error code.` };
      case 'claim-during-delay':
        return { ...base, title: 'Server claims inside the delay', paid: s.paid as string };
      case 'finalize-withdraw':
        return { ...base, title: 'Withdrawal finalized after the delay', paid: s.amount as string, detail: 'Unclaimed escrow returned to the payer.' };
      case 'claim-after-withdraw':
        return { ...base, title: 'Claim after withdrawal', refused: true, detail: `${String(s.errorReason)}. Likely cause [I: from the contract code, CumulativeExceedsBalance]: the escrow is drained, so a newer voucher cannot be paid. The capture holds only this generic error, not the contract error code.` };
      default:
        return { ...base, title: s.step };
    }
  });

const out = {
  generatedBy: 'web/scripts/build-data.ts',
  e2e: {
    provenance: { ...e2e.provenance, fixture: 'fixtures/batch-settlement/testnet/e2e-run.json' },
    contract: e2e.contract,
    token: e2e.token,
    channels: e2e.channels,
    actors: steps.find((s) => s.step === 'funded'),
    figures: {
      paidRequestsBeforeClaim: paidBeforeClaim.length,
      depositTransactions: deposits.length,
      claimTransactions: 1,
      claimRows: claim.rows as number,
      claimPaid: claim.paid as string,
      claimSignedTotal: signedTotal.toString(),
      claimTx: claim.tx as string,
      replayPaid: find('claim-replay').paid as string,
      refundAmount: find('refund').amount as string,
      withdrawAmount: find('finalize-withdraw').amount as string,
      firstDepositFee: e2e.submittedCosts.find((c) => c.fn === 'deposit')!.minResourceFee,
      laterDepositFee: e2e.submittedCosts.filter((c) => c.fn === 'deposit')[1]!.minResourceFee,
    },
    timeline,
    /** Channel A as the facilitator read it right after finalize_withdraw. */
    recordedEndStateA: find('finalize-withdraw').channelState as { balance: string; totalClaimed: string; refundNonce: string },
    claimBatch: sims.map((r) => ({ rows: r.rows, instructions: r.instructions, writeBytes: r.writeBytes, readWriteEntries: r.readWriteEntries, minResourceFee: r.minResourceFee })),
    submittedCosts: e2e.submittedCosts.slice(0, 7),
    perRow: {
      instructions: Math.round(perRowInstr),
      writeBytes: Math.round(perRowWrite),
      minResourceFee: Math.round(perRowFee),
      method: `linear fit between the captured ${first.rows}-row and ${last.rows}-row claim simulations`,
    },
    rowsPerTxEstimate: {
      rows: Math.min(rowsByWrite, rowsByInstr, rowsByEntries),
      byWriteBytes: rowsByWrite,
      byInstructions: rowsByInstr,
      byWriteEntries: rowsByEntries,
      limits: { txMaxWriteBytes: lc.txMaxWriteBytes, txMaxInstructions: txMaxInstr, txMaxWriteLedgerEntries: lc.txMaxWriteLedgerEntries },
      method: 'Extrapolated [E] from the per-row fit against the testnet per-transaction limits in the spike fixture; not submitted at that size.',
    },
  },
  spike: {
    provenance: { ...spike.provenance, fixture: 'fixtures/batch-settlement/testnet/spike-auth-expiry.json' },
    maxEntryTtl: spike.networkSettings.maxEntryTtl,
    ceilingOffset: spike.networkSettings.maxEntryTtl - 1,
  },
  session,
};

mkdirSync(new URL('../src/data/', import.meta.url), { recursive: true });
writeFileSync(new URL('../src/data/demo.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(`demo.json written: ${timeline.length} timeline rows, session ${session ? 'present' : 'absent'}`);

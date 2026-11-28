// SPDX-License-Identifier: Apache-2.0
// Typed view of src/data/demo.json (written by scripts/build-data.ts from the
// project's checked-in testnet fixtures).
import raw from '../data/demo.json';
import type { Provenance } from '../ui/kit';
import type { ChannelView, LogEntry, WireExample } from './live';

export interface TimelineRow {
  step: string;
  at: string;
  tx: string | null;
  title: string;
  detail?: string;
  channel?: 'A' | 'B';
  signedMax?: string;
  charged?: string;
  chargedCumulative?: string;
  onchain?: boolean;
  paid?: string;
  rows?: number;
  signedCeilings?: string[];
  ledger?: number;
  refused?: boolean;
}

export interface ClaimBatchRow {
  rows: number;
  instructions: number;
  writeBytes: number;
  readWriteEntries: number;
  minResourceFee: string;
}

export interface SessionFixture {
  provenance: { script: string; rpc: string; network: string; startedAt: string; capturedAt: string; protocolVersion: number; latestLedgerAtEnd: number; note: string };
  contractId: string;
  contractSource: string;
  token: string;
  keys: Record<string, string>;
  script: string[];
  log: LogEntry[];
  wire: WireExample[];
  final: ChannelView[];
  summary: { paidRequests: number; depositTransactions: number; voucherOnlyRequests: number; charged: string; claimTransactions: number; claimed: string; refunds: number; refunded: string; finalClaimedOnchain: string; finalReadLedger: number };
}

export interface DemoData {
  e2e: {
    provenance: { script: string; rpc: string; network: string; capturedAt: string; protocolVersion: number; note: string; withdrawDelaySeconds: number; fixture: string };
    contract: { contractId: string; wasmHash: string; uploadTx: string; createTx: string };
    token: string;
    channels: { A: string; B: string };
    figures: {
      paidRequestsBeforeClaim: number;
      depositTransactions: number;
      claimTransactions: number;
      claimRows: number;
      claimPaid: string;
      claimSignedTotal: string;
      claimTx: string;
      replayPaid: string;
      refundAmount: string;
      withdrawAmount: string;
      firstDepositFee: string;
      laterDepositFee: string;
    };
    timeline: TimelineRow[];
    recordedEndStateA: { balance: string; totalClaimed: string; refundNonce: string };
    claimBatch: ClaimBatchRow[];
    perRow: { instructions: number; writeBytes: number; minResourceFee: number; method: string };
    rowsPerTxEstimate: { rows: number; byWriteBytes: number; byInstructions: number; byWriteEntries: number; limits: Record<string, number>; method: string };
  };
  spike: { provenance: { script: string; capturedAt: string; protocolVersion: number; latestLedgerAtStart: number; fixture: string }; maxEntryTtl: number; ceilingOffset: number };
  session: SessionFixture | null;
}

export const data = raw as unknown as DemoData;

export const e2eProv = (extra: Partial<Provenance> = {}): Provenance => ({
  kind: 'testnet',
  date: data.e2e.provenance.capturedAt.slice(0, 10),
  source: 'e2e-run.json',
  note: `${data.e2e.provenance.fixture}, captured by ${data.e2e.provenance.script} via ${data.e2e.provenance.rpc}, protocol ${data.e2e.provenance.protocolVersion}`,
  ...extra,
});

export const sessionProv = (extra: Partial<Provenance> = {}): Provenance | null =>
  data.session
    ? {
        kind: 'testnet',
        date: data.session.provenance.capturedAt.slice(0, 10),
        source: 'demo-session.json',
        note: `fixtures/batch-settlement/testnet/demo-session.json, captured by ${data.session.provenance.script} via ${data.session.provenance.rpc}, protocol ${data.session.provenance.protocolVersion}`,
        ...extra,
      }
    : null;

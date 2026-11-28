// SPDX-License-Identifier: Apache-2.0
// Client for the local demo process (`pnpm demo:serve` in the project root,
// 127.0.0.1:8402 by default). The page only shows what that process reports;
// when it is not running, the page says so and shows nothing in its place.

export const DEFAULT_SERVER = 'http://127.0.0.1:8402';

export interface Exchange {
  status: number;
  sent?: { header: string; payloadType: string; signedMax: string; depositAmount?: string };
  paymentRequired?: { error?: string; amount: string; asset: string; payTo: string; channelContract: string; withdrawDelay: number };
  paymentResponse?: { chargedAmount?: string; chargedCumulative?: string; transaction: string };
}

export interface LogEntry {
  seq: number;
  at: string;
  actor: string;
  kind: string;
  text: string;
  tx?: string;
  ledger?: number;
  exchanges?: Exchange[];
}

export interface ChannelView {
  agent: 'A' | 'B';
  channelId: string;
  payer: string;
  serverCharged: string | null;
  signedMax: string | null;
  clientCharged: string | null;
  onchain: { balance: string; totalClaimed: string; refundNonce: string; withdrawRequestedAt: string } | null;
  onchainLedger: number | null;
  onchainReadAt: string | null;
}

export interface WireExample {
  label: string;
  direction: 'request' | 'response';
  header: string;
  status?: number;
  decoded: unknown;
}

export interface LiveState {
  mode: string;
  network: string;
  rpc: string;
  contractId: string;
  contractSource: string;
  token: string;
  pricing: { ceiling: string; perPrime: string; deposit: string };
  keys: Record<string, string>;
  latestLedger: number;
  busy: boolean;
  channels: ChannelView[];
  log: LogEntry[];
  wire: WireExample[];
}

export function serverFromLocation(): string {
  try {
    const q = new URLSearchParams(window.location.search).get('server');
    if (q && /^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(q)) return q;
  } catch {
    /* fall through */
  }
  return DEFAULT_SERVER;
}

export async function getState(base: string, signal?: AbortSignal): Promise<LiveState> {
  const r = await fetch(`${base}/demo/state`, signal ? { signal } : {});
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as LiveState;
}

export async function act(base: string, path: 'call' | 'claim' | 'refund' | 'refresh', body: Record<string, unknown> = {}): Promise<LiveState> {
  const r = await fetch(`${base}/demo/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = (await r.json()) as LiveState | { error: string };
  if (!r.ok || 'error' in j) throw new Error('error' in j ? j.error : `HTTP ${r.status}`);
  return j;
}

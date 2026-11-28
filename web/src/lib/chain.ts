// SPDX-License-Identifier: Apache-2.0
// Read-only testnet read from the browser: the channel entries of the
// recorded deployment, via the public Soroban RPC `getLedgerEntries`. One
// request per click. Nothing is signed or sent.
import { Address, scValToNative, xdr } from '@stellar/stellar-sdk';

export const TESTNET_RPC = 'https://soroban-testnet.stellar.org';

export interface LiveChannel {
  channelId: string;
  balance: bigint;
  totalClaimed: bigint;
  refundNonce: bigint;
  withdrawRequestedAt: bigint;
  lastModifiedLedger: number;
  liveUntilLedger: number | null;
}

export interface LiveRead {
  latestLedger: number;
  readAt: string;
  rpc: string;
  channels: Map<string, LiveChannel>;
}

function hexBytes(h: string): Uint8Array {
  if (!/^[0-9a-f]{64}$/.test(h)) throw new Error('channel id must be 64 lowercase hex chars');
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Ledger key of `DataKey::Channel(channel_id)` (persistent) in the channel contract. */
export function channelLedgerKey(contractId: string, channelId: string): string {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(contractId).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Channel'), xdr.ScVal.scvBytes(hexBytes(channelId) as never)]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  return key.toXDR('base64');
}

interface RpcEntry {
  xdr: string;
  lastModifiedLedgerSeq: number;
  liveUntilLedgerSeq?: number;
}

export async function readChannels(contractId: string, channelIds: string[], rpc = TESTNET_RPC): Promise<LiveRead> {
  const r = await fetch(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLedgerEntries', params: { keys: channelIds.map((c) => channelLedgerKey(contractId, c)) } }),
  });
  if (!r.ok) throw new Error(`RPC HTTP ${r.status}`);
  const j = (await r.json()) as { result?: { latestLedger: number; entries?: RpcEntry[] }; error?: { message: string } };
  if (!j.result) throw new Error(j.error?.message ?? 'RPC returned no result');
  const channels = new Map<string, LiveChannel>();
  for (const e of j.result.entries ?? []) {
    const data = xdr.LedgerEntryData.fromXDR(e.xdr, 'base64') as unknown as { contractData: { key: xdr.ScVal; val: xdr.ScVal } };
    const key = scValToNative(data.contractData.key) as [string, Uint8Array];
    const v = scValToNative(data.contractData.val) as { balance: bigint; total_claimed: bigint; refund_nonce: bigint; withdraw_requested_at: bigint };
    const id = toHex(key[1]);
    channels.set(id, {
      channelId: id,
      balance: BigInt(v.balance),
      totalClaimed: BigInt(v.total_claimed),
      refundNonce: BigInt(v.refund_nonce),
      withdrawRequestedAt: BigInt(v.withdraw_requested_at),
      lastModifiedLedger: e.lastModifiedLedgerSeq,
      liveUntilLedger: e.liveUntilLedgerSeq ?? null,
    });
  }
  return { latestLedger: j.result.latestLedger, readAt: new Date().toISOString(), rpc, channels };
}

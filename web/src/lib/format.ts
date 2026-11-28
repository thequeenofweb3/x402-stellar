// SPDX-License-Identifier: Apache-2.0
// Formatting helpers. Amounts are kept as decimal strings of stroops
// (1 XLM = 10,000,000 stroops) and converted exactly, with BigInt.

const STROOPS = 10_000_000n;

/** "5350000" -> "0.535". Exact: no floating point. */
export function xlm(stroops: string | bigint | number, minFrac = 0): string {
  const n = BigInt(stroops);
  const neg = n < 0n;
  const a = neg ? -n : n;
  const whole = (a / STROOPS).toLocaleString('en-US');
  let frac = (a % STROOPS).toString().padStart(7, '0').replace(/0+$/, '');
  if (frac.length < minFrac) frac = frac.padEnd(minFrac, '0');
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

export function int(n: number | bigint | string): string {
  return BigInt(n).toLocaleString('en-US');
}

export function utcTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.toISOString().slice(11, 19)} UTC`;
}

export function utcDate(iso: string): string {
  return iso.slice(0, 10);
}

export const EXPLORER = 'https://stellar.expert/explorer/testnet';
export const txUrl = (hash: string): string => `${EXPLORER}/tx/${hash}`;
export const contractUrl = (id: string): string => `${EXPLORER}/contract/${id}`;
export const accountUrl = (id: string): string => `${EXPLORER}/account/${id}`;

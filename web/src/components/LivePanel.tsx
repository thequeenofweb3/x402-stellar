// SPDX-License-Identifier: Apache-2.0
// Live session: drives the local demo process (`pnpm demo:serve`), which plays
// the paid API, the facilitator and two paying agents against Stellar testnet.
// Every value here is what that process reports; it reads the channel state
// from testnet after each action. With no process running, nothing is shown
// in place of data.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowSquareOut, CircleNotch, HandCoins, Plugs, Receipt, ArrowCounterClockwise, PaperPlaneTilt } from '@phosphor-icons/react';
import { act, getState, serverFromLocation, type ChannelView, type LiveState, type LogEntry } from '../lib/live';
import { int, txUrl, utcTime, xlm } from '../lib/format';
import { Button, EmptyState, GateBadge, Hash, ProvenanceChip, UnknownValue, cn } from '../ui/kit';

type Conn = { kind: 'connecting' } | { kind: 'down'; error: string } | { kind: 'up'; state: LiveState };

export function EscrowBar({ balance, claimed, owed }: { balance: bigint; claimed: bigint; owed: bigint }) {
  const free = balance - claimed - owed;
  const segs = [
    { key: 'claimed', label: 'Claimed on chain', v: claimed, color: 'var(--sik-viz-1)' },
    { key: 'owed', label: 'Earned, not yet claimed', v: owed > 0n ? owed : 0n, color: 'var(--sik-viz-2)' },
    { key: 'free', label: 'Unspent escrow', v: free > 0n ? free : 0n, color: 'var(--sik-viz-other)' },
  ];
  const total = balance > 0n ? balance : 1n;
  return (
    <div>
      <div className="flex h-3.5 w-full gap-[2px] overflow-hidden rounded-xs bg-sunken" role="img" aria-label={segs.map((s) => `${s.label} ${xlm(s.v)} XLM`).join(', ')}>
        {segs.map((s) =>
          s.v > 0n ? <span key={s.key} title={`${s.label}: ${xlm(s.v)} XLM`} style={{ width: `${Number((s.v * 10000n) / total) / 100}%`, background: s.color }} className="block h-full" /> : null,
        )}
      </div>
      <ul role="list" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
        {segs.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5 tabular">
            <span aria-hidden className="inline-block size-2.5 rounded-xs" style={{ background: s.color }} />
            {s.label} <span className="text-ink">{xlm(s.v)} XLM</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-3" title={hint}>
        {label}
      </dt>
      <dd className="mt-0.5 text-base font-medium text-ink tabular">{value}</dd>
    </div>
  );
}

function ChannelCard({ c }: { c: ChannelView }) {
  const oc = c.onchain;
  const charged = c.serverCharged ? BigInt(c.serverCharged) : null;
  const owed = oc && charged !== null ? charged - BigInt(oc.totalClaimed) : null;
  return (
    <article className="rounded-md border border-line bg-surface p-4 sm:p-5">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">Agent {c.agent} channel</h3>
        <Hash value={c.channelId} />
      </header>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Metric label="On-chain escrow" value={oc ? `${xlm(oc.balance)} XLM` : <UnknownValue reason="No channel entry on testnet yet." />} hint="balance in the channel contract" />
        <Metric label="Claimed on chain" value={oc ? `${xlm(oc.totalClaimed)} XLM` : <UnknownValue reason="No channel entry on testnet yet." />} hint="total_claimed in the channel contract" />
        <Metric label="Server watermark" value={charged !== null ? `${xlm(charged)} XLM` : <UnknownValue reason="The paid API has not accepted a payment on this channel in this session." />} hint="actual charges the paid API accepted (chargedCumulativeAmount)" />
        <Metric label="Latest signed ceiling" value={c.signedMax ? `${xlm(c.signedMax)} XLM` : <UnknownValue reason="No voucher held." />} hint="maxClaimableAmount of the newest voucher the agent signed" />
        <Metric label="Agent's own watermark" value={c.clientCharged ? `${xlm(c.clientCharged)} XLM` : <UnknownValue reason="The agent has not confirmed a payment yet." />} hint="what the agent accepted from PAYMENT-RESPONSE after its checks" />
        <Metric label="Refund nonce" value={oc ? int(oc.refundNonce) : <UnknownValue reason="No channel entry on testnet yet." />} />
      </dl>
      {oc && owed !== null && (
        <div className="mt-4">
          <EscrowBar balance={BigInt(oc.balance)} claimed={BigInt(oc.totalClaimed)} owed={owed} />
        </div>
      )}
      <div className="mt-4">
        {c.onchainLedger ? (
          <ProvenanceChip kind="live" ledger={c.onchainLedger} date={c.onchainReadAt ?? undefined} source="testnet RPC via the local demo process" note="Channel entry read by simulation of channel(id) after the last action" />
        ) : (
          <UnknownValue reason="Not read from testnet yet." />
        )}
      </div>
    </article>
  );
}

function LogRow({ e }: { e: LogEntry }) {
  return (
    <li className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-3 py-2 text-sm sm:grid-cols-[4.75rem_6rem_minmax(0,1fr)]">
      <span className="text-xs text-ink-3 tabular">{utcTime(e.at).replace(' UTC', '')}</span>
      <span className="hidden text-xs text-ink-3 sm:block">{e.actor}</span>
      <span className="min-w-0 text-ink-2">
        <span className="sm:hidden text-ink-3">{e.actor}: </span>
        {e.text}
        {e.tx && (
          <a href={txUrl(e.tx)} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-accent underline-offset-2 hover:underline">
            tx <span className="font-mono text-xs">{e.tx.slice(0, 8)}</span>
            <ArrowSquareOut aria-hidden className="text-xs" />
          </a>
        )}
      </span>
    </li>
  );
}

export function LivePanel() {
  const base = serverFromLocation();
  const [conn, setConn] = useState<Conn>({ kind: 'connecting' });
  const [agent, setAgent] = useState<'A' | 'B'>('A');
  const [count, setCount] = useState(25);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const poll = useCallback(async () => {
    const ctl = new AbortController();
    const t = window.setTimeout(() => ctl.abort(), 3000);
    try {
      const s = await getState(base, ctl.signal);
      setConn({ kind: 'up', state: s });
    } catch (e) {
      setConn({ kind: 'down', error: (e as Error).name === 'AbortError' ? 'no answer within 3 s' : (e as Error).message });
    } finally {
      window.clearTimeout(t);
    }
  }, [base]);

  useEffect(() => {
    void poll();
    timer.current = window.setInterval(() => void poll(), 4000);
    return () => window.clearInterval(timer.current);
  }, [poll]);

  async function run(label: string, path: 'call' | 'claim' | 'refund' | 'refresh', body: Record<string, unknown> = {}) {
    setPending(label);
    setError(null);
    try {
      setConn({ kind: 'up', state: await act(base, path, body) });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  }

  if (conn.kind === 'connecting') {
    return <p className="text-sm text-ink-3">Looking for the local demo process at {base}.</p>;
  }
  if (conn.kind === 'down') {
    return (
      <EmptyState
        tone="not-yet-available"
        icon={<Plugs weight="light" />}
        title="The local demo process is not running"
        action={
          <Button onClick={() => void poll()}>
            <ArrowCounterClockwise aria-hidden /> Retry
          </Button>
        }
      >
        <p>
          This tab drives a real paid API, facilitator and two agents on Stellar testnet. Start them from the project root with{' '}
          <code className="rounded-xs bg-sunken px-1 py-0.5 font-mono text-xs">pnpm demo:serve</code>, then retry. Nothing is shown here until it answers; the
          recorded run above is the offline record.
        </p>
        <p className="mt-2 font-mono text-xs text-ink-3">
          {base}: {conn.error}
        </p>
      </EmptyState>
    );
  }

  const s = conn.state;
  const busy = pending !== null || s.busy;
  const log = [...s.log].reverse().slice(0, 40);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
        <ProvenanceChip kind="live" ledger={s.latestLedger || undefined} source={`${base}, Stellar testnet`} note={`Contract ${s.contractId} (${s.contractSource})`} />
        <span>
          Contract <Hash value={s.contractId} href={`https://stellar.expert/explorer/testnet/contract/${s.contractId}`} />
        </span>
        <span>
          Price: up to {xlm(s.pricing.ceiling)} XLM per call, charged {xlm(s.pricing.perPrime)} XLM per prime. Deposit {xlm(s.pricing.deposit)} XLM.
        </span>
      </div>

      <div className="rounded-md border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-xs text-ink-2">Agent</legend>
            <div role="radiogroup" className="inline-flex rounded-sm border border-line bg-sunken p-0.5">
              {(['A', 'B'] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  role="radio"
                  aria-checked={agent === a}
                  onClick={() => setAgent(a)}
                  className={cn('h-7 rounded-[4px] px-3 text-sm transition-colors duration-[120ms] ease-settle', agent === a ? 'bg-surface text-ink shadow-1' : 'text-ink-3 hover:text-ink')}
                >
                  Agent {a}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="flex flex-col gap-1.5 text-xs text-ink-2">
            Primes to request (1 to 100)
            <input
              type="number"
              min={1}
              max={100}
              value={count}
              onChange={(e) => setCount(Math.max(1, Math.min(100, Math.trunc(Number(e.target.value) || 1))))}
              className="h-8 w-28 rounded-sm border border-line-strong bg-surface px-2 text-sm text-ink tabular focus-visible:outline-2 focus-visible:outline-accent"
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" disabled={busy} onClick={() => void run('call', 'call', { agent, count })}>
              {pending === 'call' ? <CircleNotch aria-hidden className="animate-spin" /> : <PaperPlaneTilt aria-hidden />} Call API
            </Button>
            <Button disabled={busy} onClick={() => void run('claim', 'claim')}>
              {pending === 'claim' ? <CircleNotch aria-hidden className="animate-spin" /> : <HandCoins aria-hidden />} Claim batch
            </Button>
            <Button disabled={busy} onClick={() => void run('refund', 'refund', { agent })}>
              {pending === 'refund' ? <CircleNotch aria-hidden className="animate-spin" /> : <Receipt aria-hidden />} Refund agent {agent}
            </Button>
            <GateBadge kind="testnet-only" description="Each action signs testnet transactions with throwaway keys created at runtime in the gitignored .cache/ folder." />
          </div>
        </div>
        <p className="mt-3 text-xs text-ink-3" aria-live="polite">
          {pending ? 'Working on testnet; a deposit or claim takes 10 to 30 seconds on a fast link and can take minutes on a slow network or loaded machine (the demo paces itself at no more than 2 RPC requests per second).' : 'First call on a channel deposits escrow; later calls send only a signed voucher. Claim batch settles every channel in one transaction.'}
        </p>
        {error && (
          <p role="alert" className="mt-2 font-mono text-xs text-critical-ink">
            {error}
          </p>
        )}
      </div>

      {s.channels.length === 0 ? (
        <EmptyState title="No channels yet">Press Call API: the agent will receive a 402, open a channel with a deposit and retry with a voucher.</EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {s.channels.map((c) => (
            <ChannelCard key={c.channelId} c={c} />
          ))}
        </div>
      )}

      <section aria-label="Session log" className="rounded-md border border-line bg-surface">
        <h3 className="border-b border-line px-4 py-3 text-sm font-semibold text-ink sm:px-5">Session log, newest first</h3>
        <ol className="divide-y divide-line px-4 sm:px-5">
          {log.map((e) => (
            <LogRow key={e.seq} e={e} />
          ))}
        </ol>
      </section>
    </div>
  );
}

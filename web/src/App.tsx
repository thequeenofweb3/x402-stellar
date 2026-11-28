// SPDX-License-Identifier: Apache-2.0
// XBS demo app. Every figure comes from src/data/demo.json (built by
// `pnpm demo:data` from the project's committed testnet fixtures), from one
// button-triggered read-only testnet RPC call ("Check on chain"), or from the
// local demo process (`pnpm demo:serve`, "Live session"). Each is labelled.
import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowSquareOut,
  BookOpenText,
  Broadcast,
  ChartBar,
  Checks,
  ClockCounterClockwise,
  Eye,
  Plug,
  Swap,
} from '@phosphor-icons/react';
import { data, e2eProv, sessionProv, type TimelineRow } from './lib/data';
import { readChannels, type LiveRead } from './lib/chain';
import { contractUrl, int, txUrl, utcTime, xlm } from './lib/format';
import { OrderedBars, PairedBars } from './components/Bars';
import { LivePanel, EscrowBar } from './components/LivePanel';
import {
  AppShell,
  Button,
  ChartFrame,
  DataTable,
  EmptyState,
  GateBadge,
  GateNotice,
  Hash,
  ProjectHero,
  ProvenanceChip,
  StatTile,
  StatusTable,
  UnknownValue,
  cn,
  formatLedger,
  type StatusRow,
} from './ui/kit';

const E = data.e2e;
const F = E.figures;
const S = data.session;

const NAV = [
  { label: 'Overview', href: '#overview', icon: <Eye /> },
  { label: 'On the wire', href: '#wire', icon: <Swap /> },
  { label: 'Recorded run', href: '#run', icon: <ClockCounterClockwise /> },
  { label: 'Cost of a claim', href: '#cost', icon: <ChartBar /> },
  { label: 'Check on chain', href: '#onchain', icon: <Broadcast /> },
  { label: 'Live session', href: '#live', icon: <Plug /> },
  { label: 'Status and limits', href: '#limits', icon: <Checks /> },
];

const gates = (
  <>
    <GateBadge kind="demo-only" />
    <GateBadge kind="testnet-only" description="Writes go to Stellar testnet only, signed with throwaway keys generated at runtime and kept in the gitignored .cache/ folder." />
    <GateBadge kind="unaudited" />
    <GateBadge kind="gate" gateId="G-VALUE" state="closed" />
  </>
);

function Section({ id, title, lede, icon, children }: { id: string; title: string; lede: ReactNode; icon: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="mt-10 border-t border-line pt-8">
      <div className="mb-5 max-w-prose">
        <h2 id={`${id}-h`} className="flex items-center gap-2 text-xl font-semibold tracking-tight text-ink">
          <span aria-hidden className="text-accent">
            {icon}
          </span>
          {title}
        </h2>
        <p className="mt-1.5 text-base text-ink-2">{lede}</p>
      </div>
      {children}
    </section>
  );
}

function TxLink({ hash, label = 'tx' }: { hash: string; label?: string }) {
  return (
    <a href={txUrl(hash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent underline-offset-2 hover:underline">
      {label} <span className="font-mono text-xs">{hash.slice(0, 8)}…</span>
      <ArrowSquareOut aria-hidden className="text-xs" />
    </a>
  );
}

function useHash(): string {
  const [h, setH] = useState(() => window.location.hash || '#overview');
  useEffect(() => {
    const on = () => setH(window.location.hash || '#overview');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return h;
}

/* ---------------------------------------------------------------- wire */

function JsonBlock({ value }: { value: unknown }) {
  return (
    <pre className="max-h-[26rem] overflow-auto rounded-sm border border-line bg-sunken p-3 font-mono text-xs leading-relaxed text-ink-2">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function Wire() {
  const [i, setI] = useState(0);
  if (!S || S.wire.length === 0) {
    return (
      <EmptyState tone="not-yet-available" title="No recorded HTTP session in this build" ticket="XBS-022">
        Run <code className="font-mono text-xs">pnpm demo:session</code> in the project root to record one on testnet, then <code className="font-mono text-xs">pnpm demo:data</code>.
      </EmptyState>
    );
  }
  const ex = S.wire[Math.min(i, S.wire.length - 1)]!;
  const prov = sessionProv()!;
  const m = S.summary;
  return (
    <div className="flex flex-col gap-5">
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
      <StatTile label="Paid HTTP requests" value={m.paidRequests} unit="requests" footnote={`${m.voucherOnlyRequests} paid by voucher alone, ${m.depositTransactions} carried a deposit`} provenance={prov} />
      <StatTile label="Charged by the paid API" value={xlm(m.charged)} unit="XLM" footnote="actual charges, each at most the 0.1 XLM ceiling" provenance={prov} />
      <StatTile label="Claimed on chain at the end" value={xlm(m.finalClaimedOnchain)} unit="XLM" footnote={`${m.claimTransactions} claim batches paid ${xlm(m.claimed)} XLM; the refund claimed the rest before refunding`} provenance={sessionProv({ ledger: m.finalReadLedger })!} />
      <StatTile label="Refunded to agent A" value={xlm(m.refunded)} unit="XLM" footnote="unspent escrow, then the next call topped the channel up with a new deposit" provenance={prov} />
    </div>
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <ol className="flex flex-col gap-3 text-sm text-ink-2">
        <li className="rounded-md border border-line bg-surface p-4">
          <p className="font-medium text-ink">The agent asks, the API answers 402</p>
          <p className="mt-1">
            <code className="font-mono text-xs">PAYMENT-REQUIRED</code> names the scheme, the per-request ceiling, the token, the receiver and the channel contract.
          </p>
        </li>
        <li className="rounded-md border border-line bg-surface p-4">
          <p className="font-medium text-ink">The agent pays with a voucher</p>
          <p className="mt-1">
            <code className="font-mono text-xs">PAYMENT-SIGNATURE</code> carries an ed25519 signature over a cumulative ceiling. The first call also carries a deposit transaction the facilitator submits and pays the fee for.
          </p>
        </li>
        <li className="rounded-md border border-line bg-surface p-4">
          <p className="font-medium text-ink">The API answers 200 with what it charged</p>
          <p className="mt-1">
            <code className="font-mono text-xs">PAYMENT-RESPONSE</code> reports the actual charge, at most the ceiling. The agent checks it before advancing its own watermark. Nothing touches the chain until a claim.
          </p>
        </li>
      </ol>
      <div className="min-w-0 rounded-md border border-line bg-surface">
        <div className="flex flex-wrap gap-1 border-b border-line p-2" role="tablist" aria-label="Recorded headers">
          {S.wire.map((w, k) => (
            <button
              key={`${w.header}-${w.label}`}
              type="button"
              role="tab"
              id={`wire-tab-${k}`}
              aria-controls="wire-panel"
              aria-selected={k === i}
              onClick={() => setI(k)}
              className={cn('h-7 rounded-sm px-2.5 text-xs transition-colors duration-[120ms] ease-settle', k === i ? 'bg-accent-wash font-medium text-accent' : 'text-ink-2 hover:bg-sunken hover:text-ink')}
            >
              {w.label}
            </button>
          ))}
        </div>
        <div className="p-3 sm:p-4" role="tabpanel" id="wire-panel" aria-labelledby={`wire-tab-${i}`}>
          <p className="mb-2 text-xs text-ink-3">
            {ex.direction === 'request' ? 'Request header' : `Response ${ex.status ?? ''} header`} <code className="font-mono">{ex.header}</code>, base64 JSON, decoded:
          </p>
          <JsonBlock value={ex.decoded} />
        </div>
        <div className="border-t border-line px-4 py-2.5">
          <ProvenanceChip {...prov} note={`${prov.note ?? ''}. First exchange of each kind in the recorded session; deposit transaction XDR shortened.`} />
        </div>
      </div>
    </div>
    </div>
  );
}

/* ---------------------------------------------------------------- run */

function RecordedRun() {
  const paid = E.timeline.filter((t) => t.step.startsWith('paid:'));
  const rows = paid.map((t, k) => ({
    key: `${t.at}-${k}`,
    label: (
      <span>
        #{k + 1} agent {t.channel} {t.onchain ? '(deposit)' : ''}
      </span>
    ),
    a: Number(t.signedMax),
    b: Number(t.chargedCumulative),
    aText: `${xlm(t.signedMax ?? '0')} XLM`,
    bText: `${xlm(t.chargedCumulative ?? '0')} XLM`,
  }));
  const table = (
    <DataTable
      dense
      rowKey={(r: TimelineRow) => `${r.at}${r.step}`}
      rows={paid}
      columns={[
        { key: 'n', header: 'Request', cell: (r) => `#${paid.indexOf(r) + 1}` },
        { key: 'agent', header: 'Agent', cell: (r) => r.channel ?? '' },
        { key: 'max', header: 'Signed ceiling (XLM)', numeric: true, cell: (r) => xlm(r.signedMax ?? '0') },
        { key: 'charged', header: 'Charged (XLM)', numeric: true, cell: (r) => xlm(r.charged ?? '0') },
        { key: 'cum', header: 'Charged so far (XLM)', numeric: true, cell: (r) => xlm(r.chargedCumulative ?? '0') },
        { key: 'tx', header: 'On chain', cell: (r) => (r.tx ? <TxLink hash={r.tx} label="deposit" /> : 'no, voucher only') },
      ]}
    />
  );
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Claim paid, 2 channels, 1 transaction"
          value={xlm(F.claimPaid)}
          unit="XLM"
          footnote={`against ${xlm(F.claimSignedTotal)} XLM in signed ceilings: the server claims what it charged`}
          provenance={e2eProv({ href: txUrl(F.claimTx) })}
        />
        <StatTile label="Same batch replayed" value={xlm(F.replayPaid)} unit="XLM paid" footnote="valid signatures, already claimed: a no-op" provenance={e2eProv()} />
        <StatTile label="Cooperative refund, channel B" value={xlm(F.refundAmount)} unit="XLM" footnote="unclaimed escrow back to the payer, with the receiver's signed consent" provenance={e2eProv()} />
        <StatTile
          label="Timed withdrawal, channel A"
          value={xlm(F.withdrawAmount)}
          unit="XLM"
          footnote={`after a ${E.provenance.withdrawDelaySeconds} s delay; finalizing early was refused and the server claimed inside the delay`}
          provenance={e2eProv()}
        />
      </div>

      <ChartFrame
        title="Signed ceiling and actual charge, per paid request"
        subtitle="XLM, cumulative per channel. The gap is dynamic pricing: the agent signs up to the ceiling, the server charges less."
        provenance={<ProvenanceChip {...e2eProv()} />}
        table={table}
      >
        <PairedBars rows={rows} aName="Signed ceiling (maxClaimableAmount)" bName="Charged so far (chargedCumulativeAmount)" />
      </ChartFrame>

      <DataTable
        caption="Every step of the run"
        meta={<ProvenanceChip {...e2eProv()} />}
        rowKey={(r: TimelineRow) => `${r.at}${r.step}`}
        rows={E.timeline}
        columns={[
          { key: 'at', header: 'Time (UTC)', cell: (r) => <span className="whitespace-nowrap tabular">{utcTime(r.at).replace(' UTC', '')}</span>, width: '6.5rem' },
          {
            key: 'what',
            header: 'Step',
            cell: (r) => (
              <span>
                <span className="text-ink">{r.title}</span>
                {r.detail && <span className="block text-xs text-ink-3">{r.detail}</span>}
              </span>
            ),
          },
          {
            key: 'amt',
            header: 'Amount (XLM)',
            numeric: true,
            cell: (r) => (r.paid !== undefined ? xlm(r.paid) : r.charged !== undefined ? `${xlm(r.charged)} charged` : ''),
          },
          {
            key: 'tx',
            header: 'Transaction',
            hideOnMobile: true,
            cell: (r) => (r.refused ? <span className="text-serious-ink">refused on chain</span> : r.tx ? <TxLink hash={r.tx} /> : <span className="text-ink-3">off chain</span>),
          },
        ]}
      />
    </div>
  );
}

/* ---------------------------------------------------------------- cost */

function Cost() {
  const est = E.rowsPerTxEstimate;
  const bars = E.claimBatch.map((r) => ({
    key: String(r.rows),
    label: `${r.rows} ${r.rows === 1 ? 'channel' : 'channels'}`,
    value: r.instructions,
    short: `${(r.instructions / 1e6).toFixed(2)}M`,
    text: `${int(r.instructions)} instructions, ${int(r.writeBytes)} write bytes, min resource fee ${int(r.minResourceFee)} stroops`,
  }));
  const table = (
    <DataTable
      dense
      rowKey={(r) => String(r.rows)}
      rows={E.claimBatch}
      columns={[
        { key: 'rows', header: 'Channels in the claim', numeric: true, cell: (r) => r.rows },
        { key: 'i', header: 'CPU instructions', numeric: true, cell: (r) => int(r.instructions) },
        { key: 'w', header: 'Write bytes', numeric: true, cell: (r) => int(r.writeBytes) },
        { key: 'e', header: 'Read-write entries', numeric: true, cell: (r) => r.readWriteEntries },
        { key: 'f', header: 'Min resource fee (stroops)', numeric: true, cell: (r) => int(r.minResourceFee) },
      ]}
    />
  );
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <StatTile label="CPU instructions added per extra channel" value={int(E.perRow.instructions)} footnote={E.perRow.method} provenance={e2eProv()} />
        <StatTile label="Write bytes added per extra channel" value={int(E.perRow.writeBytes)} unit="bytes" footnote={`plus about ${int(E.perRow.minResourceFee)} stroops of minimum resource fee`} provenance={e2eProv()} />
        <StatTile
          label="Channels per claim transaction"
          value={est.rows}
          unit="channels"
          footnote={`limited by write bytes (${int(est.limits.txMaxWriteBytes ?? 0)} per transaction). Instructions would allow ${est.byInstructions}, write entries ${est.byWriteEntries}.`}
          provenance={{ kind: 'estimate', source: 'per-row fit + spike fixture limits', note: est.method }}
        />
        <StatTile
          label="Resource fee to open a channel"
          value={xlm(F.laterDepositFee)}
          unit="XLM"
          footnote={`paid by the facilitator. The first deposit into a fresh contract cost ${xlm(F.firstDepositFee)} XLM, mostly rent for max TTL (XBS-017).`}
          provenance={e2eProv()}
        />
      </div>
      <ChartFrame
        title="Claim cost by number of channels settled"
        subtitle="CPU instructions per claim transaction, simulated on testnet with 1 to 6 funded channels"
        provenance={<ProvenanceChip {...e2eProv()} />}
        table={table}
      >
        <OrderedBars bars={bars} />
      </ChartFrame>
      <GateNotice tone="neutral" icon={<BookOpenText weight="bold" />} title="Why vouchers are ed25519 messages, not Soroban auth entries" reference={`fixtures/batch-settlement/testnet/spike-auth-expiry.json, ${data.spike.provenance.capturedAt.slice(0, 10)}, protocol ${data.spike.provenance.protocolVersion}`}>
        An auth entry cannot be signed to expire more than <span className="tabular">{formatLedger(data.spike.ceilingOffset)}</span> ledgers ahead (testnet{' '}
        <code className="font-mono text-xs">max_entry_ttl</code> {formatLedger(data.spike.maxEntryTtl)}, reproduced in simulation and on chain). A voucher has no ledger field, so it stays
        claimable as long as the channel has escrow. Mainnet&rsquo;s value was not read (XBS-009).
      </GateNotice>
    </div>
  );
}

/* ---------------------------------------------------------------- on chain */

function OnChain() {
  const [st, setSt] = useState<{ kind: 'idle' } | { kind: 'loading' } | { kind: 'error'; msg: string } | { kind: 'ok'; read: LiveRead }>({ kind: 'idle' });
  const ids = [
    { name: 'A', id: E.channels.A },
    { name: 'B', id: E.channels.B },
  ];
  const endA = E.recordedEndStateA;
  async function go() {
    setSt({ kind: 'loading' });
    try {
      setSt({ kind: 'ok', read: await readChannels(E.contract.contractId, ids.map((x) => x.id)) });
    } catch (e) {
      setSt({ kind: 'error', msg: (e as Error).message });
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => void go()} disabled={st.kind === 'loading'}>
          <Broadcast aria-hidden /> {st.kind === 'ok' ? 'Read again' : 'Read testnet now'}
        </Button>
        <span className="text-sm text-ink-2">
          One read-only <code className="font-mono text-xs">getLedgerEntries</code> call from your browser to soroban-testnet.stellar.org. Contract{' '}
          <Hash value={E.contract.contractId} href={contractUrl(E.contract.contractId)} />
        </span>
      </div>
      {st.kind === 'error' && (
        <EmptyState tone="error" title="The testnet read failed" detail={st.msg}>
          Nothing was updated. Testnet RPC may be down or reset; the recorded run above is unaffected.
        </EmptyState>
      )}
      {st.kind === 'ok' && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {ids.map(({ name, id }) => {
            const c = st.read.channels.get(id);
            return (
              <article key={id} className="rounded-md border border-line bg-surface p-4 sm:p-5">
                <header className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink">Channel {name} of the recorded run</h3>
                  <Hash value={id} />
                </header>
                {c ? (
                  <>
                    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                      <div>
                        <dt className="text-xs text-ink-3">Escrow</dt>
                        <dd className="font-medium text-ink tabular">{xlm(c.balance)} XLM</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-ink-3">Claimed</dt>
                        <dd className="font-medium text-ink tabular">{xlm(c.totalClaimed)} XLM</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-ink-3">Refund nonce</dt>
                        <dd className="font-medium text-ink tabular">{int(c.refundNonce)}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-ink-3">Entry live until</dt>
                        <dd className="font-medium text-ink tabular">{c.liveUntilLedger ? `ledger ${formatLedger(c.liveUntilLedger)}` : <UnknownValue reason="RPC did not return liveUntilLedgerSeq." />}</dd>
                      </div>
                    </dl>
                    <div className="mt-4">
                      <EscrowBar balance={c.balance} claimed={c.totalClaimed} owed={0n} />
                    </div>
                    {name === 'A' && (
                      <p className="mt-3 text-xs text-ink-2">
                        Recorded right after the withdrawal ({E.provenance.capturedAt.slice(0, 10)}): escrow {xlm(endA.balance)} XLM, claimed {xlm(endA.totalClaimed)} XLM.{' '}
                        {c.balance === BigInt(endA.balance) && c.totalClaimed === BigInt(endA.totalClaimed) ? 'The live entry matches.' : 'The live entry differs from the recorded end state.'}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-ink-3">Last modified at ledger {formatLedger(c.lastModifiedLedger)}.</p>
                  </>
                ) : (
                  <div className="mt-3">
                    <UnknownValue label="Not found" reason="No channel entry at this key: archived, or testnet was reset since the recorded run." />
                  </div>
                )}
              </article>
            );
          })}
          <div className="lg:col-span-2">
            <ProvenanceChip kind="live" ledger={st.read.latestLedger} date={st.read.readAt} source={st.read.rpc} note="Read by this page just now" />
          </div>
        </div>
      )}
      {st.kind === 'idle' && <p className="text-sm text-ink-3">Not read yet. Press the button to read the two channels the recorded run left behind.</p>}
    </div>
  );
}

/* ---------------------------------------------------------------- limits */

function Limits() {
  const rows: StatusRow[] = [
    { id: 'contract', name: 'Channel contract: deposit, voucher claim, batch claim, refund, timed withdrawal', status: 'pass', detail: '19 Rust unit tests; deployed and exercised on testnet', provenance: e2eProv() },
    { id: 'parity', name: 'TypeScript and contract agree byte for byte on channel id and voucher message', status: 'pass', detail: 'checked against the deployed contract and against Rust-generated vectors', provenance: e2eProv() },
    { id: 'http', name: 'x402 HTTP roles: paid API (402), facilitator (/verify, /settle, /supported), paying agent', status: S ? 'pass' : 'unknown', statusLabel: S ? undefined : 'Not recorded', detail: S ? 'recorded on testnet in one local process over HTTP' : 'offline tests pass; run pnpm demo:session to record a testnet session', ...(sessionProv() ? { provenance: sessionProv()! } : {}) },
    { id: 'spec', name: 'Binding spec, #3341 comment, PR text', status: 'warn', statusLabel: 'Draft', detail: 'drafted in drafts/, not posted upstream (G-OUTREACH: the user posts, XBS-018)' },
    { id: 'core', name: 'Wiring into @x402/core mechanism interfaces', status: 'skipped', statusLabel: 'Not built', detail: 'XBS-011, waits for maintainers to invite code' },
    { id: 'car', name: 'claim_and_refund in one call', status: 'skipped', statusLabel: 'Not built', detail: 'XBS-012; today refund is two transactions when a claim is outstanding' },
    { id: 'fm', name: 'Facilitator-managed voucher mode', status: 'skipped', statusLabel: 'Not built', detail: 'XBS-013' },
    { id: 'sw', name: 'Smart-wallet (C...) payer', status: 'unknown', detail: 'XBS-010, supported in principle, never run' },
    { id: 'restore', name: 'Claim against an archived channel entry', status: 'unknown', detail: 'XBS-016, not tested' },
    { id: 'vectors', name: 'Independent third implementation of the test vectors', status: 'skipped', statusLabel: 'Not built', detail: 'XBS-015, required by G-CRYPTO before any value' },
    { id: 'mainnet', name: 'Mainnet', status: 'fail', statusLabel: 'Closed', detail: 'G-VALUE: no mainnet deployment or write. Unaudited code.' },
  ];
  return <StatusTable caption="What works today, and what does not" rows={rows} />;
}

/* ---------------------------------------------------------------- app */

export function App() {
  const hash = useHash();
  return (
    <AppShell
      project={{ name: 'x402-batch-settlement', code: 'XBS', family: 'Contract tooling and payments', href: '#overview' }}
      gates={gates}
      nav={NAV.map((n) => ({ ...n, active: n.href === hash }))}
      honesty="Testnet only: writes use throwaway keys made at runtime. No mainnet reads or writes. Every figure shows where it came from."
    >
      <div id="overview">
        <ProjectHero
          code="XBS"
          name="x402 batch settlement"
          family="Contract tooling and payments"
          lede="Agents pay a Stellar API per request with signed vouchers; the server settles many requests in one claim."
          gates={gates}
          actions={
            <>
              <a href="#live" className="inline-flex h-8 items-center gap-1.5 rounded-sm bg-accent px-3 text-sm font-medium text-ink-inverse inset-shadow-highlight hover:brightness-110">
                <Plug aria-hidden /> Live session
              </a>
              <a href="#run" className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-line-strong bg-surface px-3 text-sm font-medium text-ink hover:bg-sunken">
                Recorded run
              </a>
            </>
          }
          figure={{
            label: 'Paid requests settled by one claim transaction',
            value: F.paidRequestsBeforeClaim,
            unit: 'requests',
            footnote: `${F.claimRows} channels. The claim paid ${xlm(F.claimPaid)} XLM against ${xlm(F.claimSignedTotal)} XLM signed. Opening the channels took ${F.depositTransactions} deposit transactions.`,
            provenance: <ProvenanceChip {...e2eProv({ href: txUrl(F.claimTx), note: 'Claim transaction on stellar.expert (testnet)' })} />,
          }}
        />
        <GateNotice className="mt-6" tone="serious" title="A draft binding with a demo-only reference implementation" reference="Gates G-VALUE, G-CRYPTO, G-OUTREACH: docs/GATES.md">
          The Stellar binding for the x402 <code className="font-mono text-xs">batch-settlement</code> scheme is a draft for x402-foundation/x402#3341 and has not been posted upstream. The contract and
          TypeScript are unaudited and run on testnet only. Related work exists (one-way-channel, Renn and others, see PRIOR-ART.md); this is not presented as the first.
        </GateNotice>
      </div>

      <Section id="wire" title="On the wire" lede="Three HTTP headers carry the whole payment. These are the decoded headers from a recorded testnet session." icon={<Swap />}>
        <Wire />
      </Section>

      <Section
        id="run"
        title="Recorded run"
        lede={
          <>
            The full channel lifecycle on testnet, {E.provenance.capturedAt.slice(0, 10)}, two agents and one server. Contract{' '}
            <Hash value={E.contract.contractId} href={contractUrl(E.contract.contractId)} />.
          </>
        }
        icon={<ClockCounterClockwise />}
      >
        <RecordedRun />
      </Section>

      <Section id="cost" title="Cost of a claim" lede="One claim pays every channel it lists; each extra channel adds a measured, roughly constant cost." icon={<ChartBar />}>
        <Cost />
      </Section>

      <Section id="onchain" title="Check on chain" lede="Read the recorded run's channels from testnet right now, from your browser. Read-only." icon={<Broadcast />}>
        <OnChain />
      </Section>

      <Section id="live" title="Live session" lede="Drive the paid API and two agents yourself, on testnet, through the local demo process." icon={<Plug />}>
        <LivePanel />
      </Section>

      <Section id="limits" title="Status and limits" lede="The honest list. Ticket ids are in TASKS.md." icon={<Checks />}>
        <Limits />
      </Section>
    </AppShell>
  );
}

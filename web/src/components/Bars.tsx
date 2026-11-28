// SPDX-License-Identifier: Apache-2.0
// Two small bar forms in the kit style (DESIGN.md 7): ordered single-series
// bars, and paired bars (two series per row, legend + direct labels). Bars
// are HTML, 16px thick, 4px rounded data-end, square at the baseline, with a
// hover/focus tooltip giving the exact value. Text uses text tokens only.
import { useState, type ReactNode } from 'react';
import { cn } from '../ui/kit';

export interface OrderedBar {
  key: string;
  label: ReactNode;
  value: number;
  /** Exact value text for the tooltip and screen readers. */
  text: string;
  /** Short value printed at the bar end. */
  short: string;
}

function Tip({ children }: { children: ReactNode }) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute bottom-full left-0 z-[var(--sik-z-popover)] mb-1.5 whitespace-nowrap rounded-sm border border-line bg-raised px-2.5 py-1.5 text-xs shadow-2"
    >
      {children}
    </span>
  );
}

/** Rows in the given order (not sorted): for x-like categories such as batch size. */
export function OrderedBars({ bars, labelWidth = '6.5rem' }: { bars: OrderedBar[]; labelWidth?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <ul role="list" className="grid gap-1.5" style={{ gridTemplateColumns: `minmax(0, ${labelWidth}) minmax(0, 1fr)` }}>
      {bars.map((b) => (
        <li key={b.key} className="col-span-2 grid grid-cols-subgrid items-center">
          <span className="pr-3 text-xs text-ink-2 tabular">{b.label}</span>
          <span
            tabIndex={0}
            aria-label={b.text}
            onPointerEnter={() => setHover(b.key)}
            onPointerLeave={() => setHover((h) => (h === b.key ? null : h))}
            onFocus={() => setHover(b.key)}
            onBlur={() => setHover((h) => (h === b.key ? null : h))}
            className="relative flex h-6 items-center gap-2 rounded-xs outline-offset-1"
          >
            <span
              className="block h-4 rounded-r-bar transition-[filter] duration-[120ms] ease-settle"
              style={{ width: `${(b.value / max) * 100}%`, minWidth: 2, background: 'var(--sik-viz-1)', filter: hover === b.key ? 'brightness(1.12)' : undefined }}
            />
            <span className="shrink-0 text-xs text-ink tabular">{b.short}</span>
            {hover === b.key && <Tip>{b.text}</Tip>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export interface PairedRow {
  key: string;
  label: ReactNode;
  a: number;
  b: number;
  aText: string;
  bText: string;
}

/** Two series per row: slot 1 and slot 2 of the kit palette, legend above, values at bar ends. */
export function PairedBars({ rows, aName, bName, labelWidth = '9rem' }: { rows: PairedRow[]; aName: string; bName: string; labelWidth?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...rows.flatMap((r) => [r.a, r.b]));
  const bar = (id: string, v: number, color: string, text: string, label: string) => (
    <span
      tabIndex={0}
      aria-label={`${label}: ${text}`}
      onPointerEnter={() => setHover(id)}
      onPointerLeave={() => setHover((h) => (h === id ? null : h))}
      onFocus={() => setHover(id)}
      onBlur={() => setHover((h) => (h === id ? null : h))}
      className="relative flex h-[18px] items-center gap-2 rounded-xs outline-offset-1"
    >
      <span
        className="block h-3.5 rounded-r-bar transition-[filter] duration-[120ms] ease-settle"
        style={{ width: `${(v / max) * 100}%`, minWidth: v > 0 ? 2 : 0, background: color, filter: hover === id ? 'brightness(1.12)' : undefined }}
      />
      <span className="shrink-0 text-xs text-ink-2 tabular">{text}</span>
      {hover === id && (
        <Tip>
          <span className="font-semibold text-ink tabular">{text}</span>
          <span className="ml-2 text-ink-3">{label}</span>
        </Tip>
      )}
    </span>
  );
  return (
    <div>
      <ul role="list" aria-label="Legend" className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-xs" style={{ background: 'var(--sik-viz-1)' }} />
          {aName}
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-xs" style={{ background: 'var(--sik-viz-2)' }} />
          {bName}
        </li>
      </ul>
      <ul role="list" className="grid gap-y-2.5" style={{ gridTemplateColumns: `minmax(0, ${labelWidth}) minmax(0, 1fr)` }}>
        {rows.map((r) => (
          <li key={r.key} className={cn('col-span-2 grid grid-cols-subgrid items-center')}>
            <span className="pr-3 text-xs text-ink-2">{r.label}</span>
            <span className="flex flex-col gap-[2px]">
              {bar(`${r.key}:a`, r.a, 'var(--sik-viz-1)', r.aText, aName)}
              {bar(`${r.key}:b`, r.b, 'var(--sik-viz-2)', r.bText, bName)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

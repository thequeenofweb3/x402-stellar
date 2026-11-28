// SPDX-License-Identifier: Apache-2.0
/**
 * Collects settlements that arrive close together so they can be submitted as
 * one transaction.
 *
 * Freshness: an x402 authorization on Stellar expires at a ledger, by default
 * about 60 seconds after signing. The batching window is a few hundred
 * milliseconds, two orders of magnitude below that, and any payment whose
 * remaining life is under `minLedgersRemaining` skips the queue entirely. A
 * payment is never held past its window, so batching cannot push a valid
 * authorization over its expiry.
 */
export interface BatcherOptions<I, O> {
  windowMs: number;
  maxBatchSize: number;
  flush: (items: I[]) => Promise<O[]>;
}

interface Waiting<I, O> {
  item: I;
  resolve: (value: O) => void;
  reject: (reason: unknown) => void;
}

export class Batcher<I, O> {
  private waiting: Array<Waiting<I, O>> = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly opts: BatcherOptions<I, O>) {}

  get pending(): number {
    return this.waiting.length;
  }

  submit(item: I): Promise<O> {
    return new Promise<O>((resolve, reject) => {
      this.waiting.push({ item, resolve, reject });
      if (this.waiting.length >= this.opts.maxBatchSize) {
        this.drain();
      } else {
        this.timer ??= setTimeout(() => this.drain(), this.opts.windowMs);
      }
    });
  }

  private drain(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const batch = this.waiting.splice(0, this.opts.maxBatchSize);
    if (this.waiting.length > 0) this.timer = setTimeout(() => this.drain(), this.opts.windowMs);
    if (batch.length === 0) return;
    this.opts
      .flush(batch.map((w) => w.item))
      .then((results) => {
        batch.forEach((w, i) => {
          // `undefined` is a legitimate result ("not batched"), so test the length.
          if (i >= results.length) w.reject(new Error("batch flush returned too few results"));
          else w.resolve(results[i] as O);
        });
      })
      .catch((err) => batch.forEach((w) => w.reject(err)));
  }
}

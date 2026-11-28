// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import { Batcher } from "../src/batcher.ts";
import { SignerPool } from "../src/settle.ts";
import { Keypair } from "@stellar/stellar-sdk";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Batcher", () => {
  it("groups submissions that arrive inside the window", async () => {
    const batches: number[][] = [];
    const b = new Batcher<number, string>({
      windowMs: 30,
      maxBatchSize: 10,
      flush: async (items) => {
        batches.push(items);
        return items.map((i) => `r${i}`);
      },
    });
    const results = await Promise.all([b.submit(1), b.submit(2), b.submit(3)]);
    expect(results).toEqual(["r1", "r2", "r3"]);
    expect(batches).toEqual([[1, 2, 3]]);
  });

  it("flushes immediately at the size limit and keeps the rest for the next window", async () => {
    const batches: number[][] = [];
    const b = new Batcher<number, number>({
      windowMs: 20,
      maxBatchSize: 2,
      flush: async (items) => {
        batches.push(items);
        return items;
      },
    });
    await Promise.all([b.submit(1), b.submit(2), b.submit(3)]);
    expect(batches).toEqual([[1, 2], [3]]);
  });

  it("separates submissions that arrive in different windows", async () => {
    const batches: number[][] = [];
    const b = new Batcher<number, number>({ windowMs: 10, maxBatchSize: 10, flush: async (i) => (batches.push(i), i) });
    await b.submit(1);
    await sleep(15);
    await b.submit(2);
    expect(batches).toEqual([[1], [2]]);
  });

  it("passes through undefined results, which mean 'settle this one on its own'", async () => {
    const b = new Batcher<number, string | undefined>({ windowMs: 5, maxBatchSize: 10, flush: async (items) => items.map(() => undefined) });
    await expect(b.submit(1)).resolves.toBeUndefined();
  });

  it("rejects every waiter when the flush throws", async () => {
    const b = new Batcher<number, number>({ windowMs: 5, maxBatchSize: 10, flush: async () => Promise.reject(new Error("boom")) });
    await expect(Promise.all([b.submit(1), b.submit(2)])).rejects.toThrow("boom");
  });
});

describe("SignerPool", () => {
  it("never runs two jobs on the same key at once", async () => {
    const pool = new SignerPool([Keypair.random()]);
    let running = 0;
    let peak = 0;
    await Promise.all(
      [1, 2, 3, 4].map(() =>
        pool.run(async () => {
          running += 1;
          peak = Math.max(peak, running);
          await sleep(5);
          running -= 1;
        }),
      ),
    );
    expect(peak).toBe(1);
  });

  it("spreads work across keys and survives a failing job", async () => {
    const keys = [Keypair.random(), Keypair.random()];
    const pool = new SignerPool(keys);
    const used: string[] = [];
    await Promise.allSettled([
      pool.run(async (k) => {
        used.push(k.keypair.publicKey());
        await sleep(10);
        throw new Error("fail");
      }),
      pool.run(async (k) => {
        used.push(k.keypair.publicKey());
        await sleep(10);
      }),
    ]);
    expect(new Set(used).size).toBe(2);
    await expect(pool.run(async () => "still works")).resolves.toBe("still works");
  });
});

// SPDX-License-Identifier: Apache-2.0
import { Keypair, rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { AccountNotFoundError, isTransportError, readAccountEntry, withRetries } from "../src/network.ts";

describe("isTransportError", () => {
  it("accepts failures to get an answer", () => {
    expect(isTransportError(new TypeError("fetch failed"))).toBe(true);
    expect(isTransportError(Object.assign(new Error("x"), { cause: { code: "ECONNRESET" } }))).toBe(true);
    expect(isTransportError(Object.assign(new Error("x"), { code: "UND_ERR_HEADERS_TIMEOUT" }))).toBe(true);
    // A busy or restarting RPC behind a load balancer.
    expect(isTransportError(Object.assign(new Error("Request failed with status code 503"), { response: { status: 503 } }))).toBe(true);
    expect(isTransportError(Object.assign(new Error("Request failed with status code 429"), { response: { status: 429 } }))).toBe(true);
  });

  it("rejects answers from the server", () => {
    expect(isTransportError(new Error("payment simulation failed: HostError: Error(Contract, #10)"))).toBe(false);
    expect(isTransportError(Object.assign(new Error("Request failed"), { response: { status: 400 } }))).toBe(false);
    expect(isTransportError(new AccountNotFoundError("GABC"))).toBe(false);
  });
});

const address = Keypair.random().publicKey();

function accountEntry(seq: string): xdr.LedgerEntryData {
  return xdr.LedgerEntryData.account(
    new xdr.AccountEntry({
      accountId: Keypair.fromPublicKey(address).xdrPublicKey(),
      balance: xdr.Int64.fromString("100"),
      seqNum: xdr.Int64.fromString(seq),
      numSubEntries: 0,
      inflationDest: null,
      flags: 0,
      homeDomain: "",
      thresholds: Buffer.from([1, 0, 0, 0]),
      signers: [],
      ext: new xdr.AccountEntryExt(0),
    }),
  );
}

/** A fake RPC whose `getLedgerEntries` plays back a script of answers. */
function scripted(answers: Array<"empty" | "found" | Error>) {
  let calls = 0;
  const server = {
    async getLedgerEntries() {
      const answer = answers[Math.min(calls, answers.length - 1)]!;
      calls += 1;
      if (answer instanceof Error) throw answer;
      return { latestLedger: 1, entries: answer === "found" ? [{ val: accountEntry("42") }] : [] };
    },
  } as unknown as rpc.Server;
  return { server, calls: () => calls };
}

describe("account lookups", () => {
  it("the SDK reports an unreachable RPC as a missing account", async () => {
    // Nothing listens on port 1: the failure is a refused connection, not an answer.
    const raw = new rpc.Server("http://127.0.0.1:1", { allowHttp: true });
    await expect(raw.getAccountEntry(address)).rejects.toThrow(`Account not found: ${address}`);
  });

  it("an unreachable RPC is reported as a transport failure, not as a missing account", async () => {
    const wrapped = withRetries(new rpc.Server("http://127.0.0.1:1", { allowHttp: true }), 2, 1);
    const err = await wrapped.getAccount(address).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(AccountNotFoundError);
    expect(isTransportError(err)).toBe(true);
  });

  it("retries a lookup that failed in transit", async () => {
    const fake = scripted([new TypeError("fetch failed"), new TypeError("fetch failed"), "found"]);
    const account = await withRetries(fake.server, 4, 1).getAccount(address);
    expect(account.sequenceNumber()).toBe("42");
    expect(fake.calls()).toBe(3);
  });

  it("does not believe a single empty answer from a lagging node", async () => {
    const fake = scripted(["empty", "found"]);
    const entry = await readAccountEntry(fake.server, address, 1);
    expect(entry.seqNum().toString()).toBe("42");
  });

  it("reports a missing account once the empty answer is confirmed", async () => {
    const fake = scripted(["empty"]);
    await expect(readAccountEntry(fake.server, address, 1)).rejects.toBeInstanceOf(AccountNotFoundError);
    expect(fake.calls()).toBe(2);
  });
});

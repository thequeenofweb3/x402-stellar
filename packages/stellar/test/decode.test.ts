// SPDX-License-Identifier: Apache-2.0
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  checkPayerSignature,
  decodeExactTransaction,
  isContractAddress,
  isStellarAddress,
  ledgersForTimeout,
  MalformedTransactionError,
  nativeAssetContract,
  nonceLedgerKey,
} from "../src/index.ts";
import { fixtureTransaction, PASSPHRASE, TOKEN } from "./fixtures.ts";

const payer = Keypair.random();
const merchant = Keypair.random().publicKey();

describe("decodeExactTransaction", () => {
  it("extracts the transfer and the authorization entry", async () => {
    const d = decodeExactTransaction(await fixtureTransaction({ payer, to: merchant, amount: 5_000n, nonce: 42n, expirationLedger: 777 }), PASSPHRASE);
    expect(d.operationCount).toBe(1);
    expect(d.call).toMatchObject({ contract: TOKEN, functionName: "transfer" });
    expect(d.transfer).toEqual({ from: payer.publicKey(), to: merchant, amount: 5_000n });
    expect(d.auth).toHaveLength(1);
    expect(d.auth[0]).toMatchObject({
      credentialKind: "address",
      address: payer.publicKey(),
      nonce: 42n,
      signatureExpirationLedger: 777,
      signed: true,
      subInvocationCount: 0,
    });
  });

  it("throws on garbage", () => {
    expect(() => decodeExactTransaction("bm90LXhkcg==", PASSPHRASE)).toThrow(MalformedTransactionError);
  });

  it("does not report a transfer for other functions", async () => {
    const d = decodeExactTransaction(await fixtureTransaction({ payer, to: merchant, amount: 1n, functionName: "approve" }), PASSPHRASE);
    expect(d.call?.functionName).toBe("approve");
    expect(d.transfer).toBeUndefined();
  });
});

describe("checkPayerSignature", () => {
  it("accepts the payer's own signature", async () => {
    const d = decodeExactTransaction(await fixtureTransaction({ payer, to: merchant, amount: 5_000n }), PASSPHRASE);
    expect(checkPayerSignature(d.auth[0]!, PASSPHRASE)).toBe("valid");
  });

  it("is bound to the network", async () => {
    const d = decodeExactTransaction(await fixtureTransaction({ payer, to: merchant, amount: 5_000n }), PASSPHRASE);
    expect(checkPayerSignature(d.auth[0]!, "Public Global Stellar Network ; September 2015")).toBe("invalid");
  });

  it("leaves a signature by a different key to simulation", async () => {
    const d = decodeExactTransaction(await fixtureTransaction({ payer, to: merchant, amount: 5_000n, signWith: Keypair.random() }), PASSPHRASE);
    expect(checkPayerSignature(d.auth[0]!, PASSPHRASE)).toBe("unchecked");
  });

  it("does not check an unsigned entry", async () => {
    const d = decodeExactTransaction(await fixtureTransaction({ payer, to: merchant, amount: 5_000n, sign: false }), PASSPHRASE);
    expect(d.auth[0]!.signed).toBe(false);
    expect(checkPayerSignature(d.auth[0]!, PASSPHRASE)).toBe("unchecked");
  });
});

describe("helpers", () => {
  it("derives the nonce ledger key from address and nonce", () => {
    const a = nonceLedgerKey(payer.publicKey(), 1n).toXDR("base64");
    expect(nonceLedgerKey(payer.publicKey(), 1n).toXDR("base64")).toBe(a);
    expect(nonceLedgerKey(payer.publicKey(), 2n).toXDR("base64")).not.toBe(a);
    expect(nonceLedgerKey(Keypair.random().publicKey(), 1n).toXDR("base64")).not.toBe(a);
  });

  it("converts a timeout to ledgers as the spec says", () => {
    expect(ledgersForTimeout(60, 5)).toBe(12);
    expect(ledgersForTimeout(60, 6)).toBe(10);
    expect(ledgersForTimeout(61, 5)).toBe(13);
  });

  it("knows the testnet native asset contract", () => {
    expect(nativeAssetContract("stellar:testnet")).toBe("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");
  });

  it("classifies addresses", () => {
    expect(isStellarAddress(payer.publicKey())).toBe(true);
    expect(isContractAddress(TOKEN)).toBe(true);
    expect(isContractAddress(payer.publicKey())).toBe(false);
  });
});

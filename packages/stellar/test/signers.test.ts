// SPDX-License-Identifier: Apache-2.0
import { Address, authorizeEntry, Keypair, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  attachAccountSignatures,
  authorizationPreimageHash,
  checkPayerSignature,
  contractAccountPayer,
  decodeAuthEntry,
  multisigPayer,
  prepareAuthEntry,
  signAuthPayload,
} from "../src/index.ts";
import { PASSPHRASE, TOKEN } from "./fixtures.ts";

const merchant = Keypair.random().publicKey();

function unsignedEntry(address: string): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(address).toScAddress(),
        nonce: xdr.Int64.fromString("42"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(TOKEN).toScAddress(),
          functionName: "transfer",
          args: [Address.fromString(address).toScVal(), Address.fromString(merchant).toScVal(), nativeToScVal(5_000n, { type: "i128" })],
        }),
      ),
      subInvocations: [],
    }),
  });
}

const signaturesOf = (entry: xdr.SorobanAuthorizationEntry) =>
  scValToNative(xdr.expectUnionVariant(entry.credentials, "sorobanCredentialsAddress").address.signature) as Array<{ public_key: Uint8Array; signature: Uint8Array }>;

describe("multisig account payer", () => {
  const account = Keypair.random();
  const cosigners = [Keypair.random(), Keypair.random(), Keypair.random()];

  it("produces the same single signature as the SDK for one signer", async () => {
    const mine = await multisigPayer(account.publicKey(), [account]).authorize(unsignedEntry(account.publicKey()), 1_010, PASSPHRASE);
    const reference = await authorizeEntry(unsignedEntry(account.publicKey()), account, 1_010, PASSPHRASE);
    expect(mine.toXdr("base64")).toBe(reference.toXdr("base64"));
  });

  it("attaches every signature, sorted by public key as the host requires", async () => {
    const entry = await multisigPayer(account.publicKey(), cosigners).authorize(unsignedEntry(account.publicKey()), 1_010, PASSPHRASE);
    const sigs = signaturesOf(entry);
    expect(sigs).toHaveLength(3);
    const keys = sigs.map((s) => Buffer.from(s.public_key));
    expect(keys).toEqual([...keys].sort(Buffer.compare));
    const payload = authorizationPreimageHash(entry, PASSPHRASE);
    for (const s of sigs) {
      const signer = cosigners.find((k) => Buffer.from(k.rawPublicKey()).equals(Buffer.from(s.public_key)))!;
      expect(signer.verify(payload, Buffer.from(s.signature))).toBe(true);
    }
    expect(decodeAuthEntry(entry).signatureExpirationLedger).toBe(1_010);
  });

  it("lets signatures be collected one at a time and drops duplicates", () => {
    const prepared = prepareAuthEntry(unsignedEntry(account.publicKey()), 1_010, PASSPHRASE);
    const [a, b] = [signAuthPayload(prepared.payload, cosigners[0]!), signAuthPayload(prepared.payload, cosigners[1]!)];
    const merged = attachAccountSignatures(prepared.entry, [b, a, b]);
    expect(signaturesOf(merged)).toHaveLength(2);
    // Signing does not change what is signed.
    expect(authorizationPreimageHash(merged, PASSPHRASE).equals(prepared.payload)).toBe(true);
  });

  it("is checked offline only when the account's own key is among the signers", async () => {
    const withMaster = await multisigPayer(account.publicKey(), [account, cosigners[0]!]).authorize(unsignedEntry(account.publicKey()), 1_010, PASSPHRASE);
    expect(checkPayerSignature(decodeAuthEntry(withMaster), PASSPHRASE)).toBe("valid");
    // Signed by added signers only: weights and thresholds live on the ledger, so simulation decides.
    const others = await multisigPayer(account.publicKey(), cosigners).authorize(unsignedEntry(account.publicKey()), 1_010, PASSPHRASE);
    expect(checkPayerSignature(decodeAuthEntry(others), PASSPHRASE)).toBe("unchecked");
  });
});

describe("contract account payer", () => {
  const contract = Address.contract(Buffer.alloc(32, 9)).toString();
  const owner = Keypair.random();

  it("puts one 64-byte signature over the authorization payload in the credential", async () => {
    const entry = await contractAccountPayer(contract, owner).authorize(unsignedEntry(contract), 1_010, PASSPHRASE);
    const decoded = decodeAuthEntry(entry);
    expect(decoded).toMatchObject({ address: contract, signed: true, signatureExpirationLedger: 1_010 });
    const signature = xdr.expectUnionVariant(xdr.expectUnionVariant(entry.credentials, "sorobanCredentialsAddress").address.signature, "scvBytes").bytes.toBytes();
    expect(signature).toHaveLength(64);
    expect(owner.verify(authorizationPreimageHash(entry, PASSPHRASE), signature)).toBe(true);
  });

  it("is never judged offline: only the contract's own __check_auth can say", async () => {
    const entry = await contractAccountPayer(contract, Keypair.random()).authorize(unsignedEntry(contract), 1_010, PASSPHRASE);
    expect(checkPayerSignature(decodeAuthEntry(entry), PASSPHRASE)).toBe("unchecked");
  });
});

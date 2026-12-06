// SPDX-License-Identifier: Apache-2.0
// CAP-71 `addressV2` credentials through relay-mesh's own signers (XST-005 review F2).
import { Address, authorizeEntry, Keypair, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  authorizationPreimageHash,
  checkPayerSignature,
  contractAccountPayer,
  decodeAuthEntry,
  multisigPayer,
  prepareAuthEntry,
} from "../src/index.ts";
import { PASSPHRASE, TOKEN } from "./fixtures.ts";

const merchant = Keypair.random().publicKey();

function unsignedEntry(address: string, v2: boolean): xdr.SorobanAuthorizationEntry {
  const creds = new xdr.SorobanAddressCredentials({
    address: Address.fromString(address).toScAddress(),
    nonce: 42n,
    signatureExpirationLedger: 0,
    signature: xdr.ScVal.scvVoid(),
  });
  return new xdr.SorobanAuthorizationEntry({
    credentials: v2
      ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(creds)
      : xdr.SorobanCredentials.sorobanCredentialsAddress(creds),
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

const v2Creds = (entry: xdr.SorobanAuthorizationEntry) => xdr.expectUnionVariant(entry.credentials, "sorobanCredentialsAddressV2").addressV2;
const signaturesOf = (entry: xdr.SorobanAuthorizationEntry) =>
  scValToNative(v2Creds(entry).signature) as Array<{ public_key: Uint8Array; signature: Uint8Array }>;

describe("addressV2 entries", () => {
  const account = Keypair.random();
  const cosigners = [Keypair.random(), Keypair.random(), Keypair.random()];

  it("prepareAuthEntry keeps the V2 arm, sets the expiration and signs an address-bound payload", () => {
    const prepared = prepareAuthEntry(unsignedEntry(account.publicKey(), true), 1_010, PASSPHRASE);
    expect(prepared.entry.credentials.type).toBe("sorobanCredentialsAddressV2");
    expect(v2Creds(prepared.entry).signatureExpirationLedger).toBe(1_010);
    expect(prepared.payload).toHaveLength(32);
    // The V2 payload is not the legacy one for the same nonce, invocation and expiration.
    const legacy = prepareAuthEntry(unsignedEntry(account.publicKey(), false), 1_010, PASSPHRASE);
    expect(prepared.payload.equals(legacy.payload)).toBe(false);
  });

  it("a one-signer multisig payer matches the SDK's own V2 signing byte for byte", async () => {
    const mine = await multisigPayer(account.publicKey(), [account]).authorize(unsignedEntry(account.publicKey(), true), 1_010, PASSPHRASE);
    const reference = await authorizeEntry(unsignedEntry(account.publicKey(), true), account, 1_010, PASSPHRASE);
    expect(reference.credentials.type).toBe("sorobanCredentialsAddressV2");
    expect(mine.credentials.type).toBe("sorobanCredentialsAddressV2");
    expect(mine.toXdr("base64")).toBe(reference.toXdr("base64"));
  });

  it("a multisig payer keeps the V2 arm and every signature verifies against the V2 payload", async () => {
    const entry = await multisigPayer(account.publicKey(), cosigners).authorize(unsignedEntry(account.publicKey(), true), 1_010, PASSPHRASE);
    expect(entry.credentials.type).toBe("sorobanCredentialsAddressV2");
    const sigs = signaturesOf(entry);
    expect(sigs).toHaveLength(3);
    const payload = authorizationPreimageHash(entry, PASSPHRASE);
    for (const s of sigs) {
      const signer = cosigners.find((k) => Buffer.from(k.rawPublicKey()).equals(Buffer.from(s.public_key)))!;
      expect(signer.verify(payload, Buffer.from(s.signature))).toBe(true);
    }
    expect(decodeAuthEntry(entry)).toMatchObject({ credentialKind: "addressV2", signatureExpirationLedger: 1_010, signed: true });
  });

  it("a contract account payer keeps the V2 arm and its signature verifies against the V2 payload", async () => {
    const contract = Address.contract(Buffer.alloc(32, 9)).toString();
    const owner = Keypair.random();
    const entry = await contractAccountPayer(contract, owner).authorize(unsignedEntry(contract, true), 1_010, PASSPHRASE);
    expect(entry.credentials.type).toBe("sorobanCredentialsAddressV2");
    const signature = xdr.expectUnionVariant(v2Creds(entry).signature, "scvBytes").bytes.toBytes();
    expect(signature).toHaveLength(64);
    expect(owner.verify(authorizationPreimageHash(entry, PASSPHRASE), signature)).toBe(true);
    expect(decodeAuthEntry(entry)).toMatchObject({ credentialKind: "addressV2", address: contract, signatureExpirationLedger: 1_010 });
  });

  it("is never checked offline: only enforcing-mode simulation judges a V2 signature", async () => {
    const valid = await authorizeEntry(unsignedEntry(account.publicKey(), true), account, 1_010, PASSPHRASE);
    expect(checkPayerSignature(decodeAuthEntry(valid), PASSPHRASE)).toBe("unchecked");
    const wrongKey = await authorizeEntry(unsignedEntry(account.publicKey(), true), Keypair.random(), 1_010, PASSPHRASE);
    expect(checkPayerSignature(decodeAuthEntry(wrongKey), PASSPHRASE)).toBe("unchecked");
  });
});

// SPDX-License-Identifier: Apache-2.0
import { Address, buildAuthorizationEntryPreimage, hash, Keypair, type rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { type DecodedAuthEntry, isAccountAddress } from "./decode.ts";

/**
 * The address credentials of an entry: the legacy `address` arm or the CAP-71
 * `addressV2` arm, which carry the same struct. Throws for any other arm.
 */
function addressCredentials(entry: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials {
  const c = entry.credentials;
  if (c.type === "sorobanCredentialsAddress") return c.address;
  if (c.type === "sorobanCredentialsAddressV2") return c.addressV2;
  throw new Error(`not an address credential: ${c.type}`);
}

/**
 * Copy of `entry` with some address-credential fields replaced, keeping its
 * credential arm. XDR values are immutable from stellar-sdk 17, so a changed
 * entry is rebuilt rather than edited in place.
 */
function withAddressCredentials(
  entry: xdr.SorobanAuthorizationEntry,
  patch: { signatureExpirationLedger?: number; signature?: xdr.ScVal },
): xdr.SorobanAuthorizationEntry {
  const old = addressCredentials(entry);
  const creds = new xdr.SorobanAddressCredentials({
    address: old.address,
    nonce: old.nonce,
    signatureExpirationLedger: patch.signatureExpirationLedger ?? old.signatureExpirationLedger,
    signature: patch.signature ?? old.signature,
  });
  return new xdr.SorobanAuthorizationEntry({
    credentials:
      entry.credentials.type === "sorobanCredentialsAddressV2"
        ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(creds)
        : xdr.SorobanCredentials.sorobanCredentialsAddress(creds),
    rootInvocation: entry.rootInvocation,
  });
}

export type SignatureCheck =
  /** Ed25519 signature by the address's own key verified locally. */
  | "valid"
  /** A signature for the address's key is present and does not verify. */
  | "invalid"
  /** Not checkable offline (contract account, multisig, V2 credentials); simulation decides. */
  | "unchecked";

/**
 * The 32-byte payload a payer signs for an address credential. For a legacy
 * credential it is SHA-256 of HashIDPreimage::SorobanAuthorization
 * { network_id, nonce, signature_expiration_ledger, invocation }; for a CAP-71
 * `addressV2` credential the address is bound in as well. The SDK's
 * `buildAuthorizationEntryPreimage` picks the preimage from the entry's arm.
 *
 * Nothing about the enclosing transaction (source account, sequence number,
 * fee, memo, time bounds) is in the preimage. That is why any facilitator can
 * wrap the same signed entry in its own transaction, and why none of them can
 * alter the contract, function or arguments the payer authorized.
 */
export function authorizationPreimageHash(
  entry: xdr.SorobanAuthorizationEntry,
  networkPassphrase: string,
): Buffer {
  const creds = addressCredentials(entry);
  const preimage = buildAuthorizationEntryPreimage(entry, creds.signatureExpirationLedger, networkPassphrase);
  return Buffer.from(hash(preimage.toXdr()));
}

/**
 * Checks the payer's signature without touching the network, for the common
 * case of a classic (G...) account signing with its own master key using the
 * default account signature shape `Vec<{ public_key, signature }>`.
 *
 * This is a fast pre-filter. It never accepts anything on its own: a payload
 * that passes still has to pass enforcing-mode simulation, which is the
 * authority on thresholds, extra signers and contract accounts.
 */
export function checkPayerSignature(
  entry: DecodedAuthEntry,
  networkPassphrase: string,
): SignatureCheck {
  if (entry.credentialKind !== "address" || !entry.address || !entry.signed) return "unchecked";
  if (!isAccountAddress(entry.address)) return "unchecked";
  let signatures: unknown;
  try {
    signatures = scValToNative(addressCredentials(entry.raw).signature);
  } catch {
    return "unchecked";
  }
  if (!Array.isArray(signatures) || signatures.length === 0) return "unchecked";
  const own = signatures.find((s) => {
    const pk = (s as { public_key?: unknown })?.public_key;
    return (
      (pk instanceof Uint8Array || Buffer.isBuffer(pk)) &&
      Buffer.from(Keypair.fromPublicKey(entry.address as string).rawPublicKey()).equals(Buffer.from(pk))
    );
  }) as { signature?: unknown } | undefined;
  // Signed by other keys only (account with additional signers): leave to simulation.
  if (!own) return "unchecked";
  const sig = own.signature;
  if (!(sig instanceof Uint8Array || Buffer.isBuffer(sig))) return "invalid";
  const payload = authorizationPreimageHash(entry.raw, networkPassphrase);
  return Keypair.fromPublicKey(entry.address).verify(payload, Buffer.from(sig)) ? "valid" : "invalid";
}

/**
 * Ledger key under which the Soroban host records a consumed authorization
 * nonce: a temporary contract-data entry owned by the authorizing address,
 * keyed by `ScVal::LedgerKeyNonce(nonce)`, living until the signature
 * expiration ledger.
 */
export function nonceLedgerKey(address: string, nonce: bigint): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(address).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyNonce(
        new xdr.ScNonceKey({ nonce: xdr.Int64.fromString(nonce.toString()) }),
      ),
      durability: xdr.ContractDataDurability.temporary,
    }),
  );
}

/**
 * True when the entry's nonce is recorded on the ledger, which means a
 * transaction using this exact authorization has already succeeded. The nonce
 * is written atomically with the authorized call, so "consumed" implies the
 * transfer happened.
 */
export async function isAuthorizationConsumed(
  server: Pick<rpc.Server, "getLedgerEntries" | "getLatestLedger">,
  entry: DecodedAuthEntry,
): Promise<boolean> {
  if (!entry.address || entry.nonce === undefined) return false;
  const res = await server.getLedgerEntries(nonceLedgerKey(entry.address, entry.nonce));
  const found = res.entries[0];
  if (!found) return false;
  if (found.liveUntilLedgerSeq === undefined) return true;
  return found.liveUntilLedgerSeq >= res.latestLedger;
}

/**
 * Who authorizes a payment, and how. A plain `Keypair` covers the common case
 * (a classic account signing with its master key); the other shapes are a
 * classic account whose threshold needs several signers, and a contract
 * account, whose own `__check_auth` decides what a valid signature is.
 */
export interface PayerSigner {
  /** The address funds move from: `G...` for an account, `C...` for a contract account. */
  address: string;
  /** Returns the entry with its expiration set and its signature filled in. */
  authorize(
    entry: xdr.SorobanAuthorizationEntry,
    expirationLedger: number,
    networkPassphrase: string,
  ): Promise<xdr.SorobanAuthorizationEntry> | xdr.SorobanAuthorizationEntry;
}

/** Copy of `entry` with the expiration ledger set, plus the 32-byte hash to sign. */
export function prepareAuthEntry(
  entry: xdr.SorobanAuthorizationEntry,
  expirationLedger: number,
  networkPassphrase: string,
): { entry: xdr.SorobanAuthorizationEntry; payload: Buffer } {
  const copy = withAddressCredentials(entry, { signatureExpirationLedger: expirationLedger });
  return { entry: copy, payload: authorizationPreimageHash(copy, networkPassphrase) };
}

export interface AccountSignature {
  publicKey: string;
  /** 64-byte Ed25519 signature over the authorization preimage hash. */
  signature: Buffer;
}

export const signAuthPayload = (payload: Buffer, signer: Keypair): AccountSignature => ({
  publicKey: signer.publicKey(),
  signature: Buffer.from(signer.sign(payload)),
});

/**
 * Attaches signatures to an entry for a classic account, in the shape the
 * built-in account contract expects: `Vec<{ public_key, signature }>`, sorted
 * by public key with no duplicates. The host adds up the weights of the
 * signers and compares the total with the account's medium threshold, so the
 * signatures can be collected one at a time from separate parties.
 */
export function attachAccountSignatures(
  entry: xdr.SorobanAuthorizationEntry,
  signatures: AccountSignature[],
): xdr.SorobanAuthorizationEntry {
  const unique = new Map(signatures.map((s) => [s.publicKey, s]));
  const sorted = [...unique.values()].sort((a, b) =>
    Buffer.compare(Keypair.fromPublicKey(a.publicKey).rawPublicKey(), Keypair.fromPublicKey(b.publicKey).rawPublicKey()),
  );
  const field = (key: string, value: Uint8Array) =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: xdr.ScVal.scvBytes(value) });
  return withAddressCredentials(entry, {
    signature: xdr.ScVal.scvVec(
      sorted.map((s) =>
        xdr.ScVal.scvMap([field("public_key", Keypair.fromPublicKey(s.publicKey).rawPublicKey()), field("signature", s.signature)]),
      ),
    ),
  });
}

/** A classic account that authorizes with several of its signers (multisig). */
export function multisigPayer(address: string, signers: Keypair[]): PayerSigner {
  return {
    address,
    authorize(entry, expirationLedger, networkPassphrase) {
      const prepared = prepareAuthEntry(entry, expirationLedger, networkPassphrase);
      return attachAccountSignatures(prepared.entry, signers.map((s) => signAuthPayload(prepared.payload, s)));
    },
  };
}

/**
 * A contract account whose `__check_auth` takes one Ed25519 signature over the
 * authorization payload as `BytesN<64>` (the shape of
 * `contracts/simple-account`). Other account contracts define other signature
 * types; supply a `PayerSigner` of your own for those.
 */
export function contractAccountPayer(contractId: string, owner: Keypair): PayerSigner {
  return {
    address: contractId,
    authorize(entry, expirationLedger, networkPassphrase) {
      const prepared = prepareAuthEntry(entry, expirationLedger, networkPassphrase);
      return withAddressCredentials(prepared.entry, { signature: xdr.ScVal.scvBytes(owner.sign(prepared.payload)) });
    },
  };
}

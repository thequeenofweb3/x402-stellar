// SPDX-License-Identifier: Apache-2.0
import {
  Account,
  Address,
  authorizeEntry,
  BASE_FEE,
  Keypair,
  nativeToScVal,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { NULL_ACCOUNT } from "../src/index.ts";

export const PASSPHRASE = Networks.TESTNET;
export const TOKEN = Address.contract(Buffer.alloc(32, 1)).toString();

export interface FixtureOptions {
  payer: Keypair;
  to: string;
  amount: bigint;
  expirationLedger?: number;
  nonce?: bigint;
  signWith?: Keypair;
  sign?: boolean;
  /** Arguments the payer signs for, when different from the transaction's. */
  signedAmount?: bigint;
  txSource?: string;
  token?: string;
  functionName?: string;
}

/** Builds a signed exact-scheme transaction entirely offline. */
export async function fixtureTransaction(o: FixtureOptions): Promise<string> {
  const token = o.token ?? TOKEN;
  const args = (amount: bigint) => [
    Address.fromString(o.payer.publicKey()).toScVal(),
    Address.fromString(o.to).toScVal(),
    nativeToScVal(amount, { type: "i128" }),
  ];
  const invocation = (amount: bigint) =>
    new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(token).toScAddress(),
          functionName: o.functionName ?? "transfer",
          args: args(amount),
        }),
      ),
      subInvocations: [],
    });
  let entry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(o.payer.publicKey()).toScAddress(),
        nonce: xdr.Int64.fromString((o.nonce ?? 123456789n).toString()),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: invocation(o.signedAmount ?? o.amount),
  });
  if (o.sign !== false) {
    entry = await authorizeEntry(entry, o.signWith ?? o.payer, o.expirationLedger ?? 1_010, PASSPHRASE);
  }
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(token).toScAddress(),
      functionName: o.functionName ?? "transfer",
      args: args(o.amount),
    }),
  );
  return new TransactionBuilder(new Account(o.txSource ?? NULL_ACCOUNT, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.invokeHostFunction({ func, auth: [entry] }))
    .setTimeout(60)
    .build()
    .toXdr();
}

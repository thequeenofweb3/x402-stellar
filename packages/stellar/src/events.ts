// SPDX-License-Identifier: Apache-2.0
import { Address, type rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

export interface TransferEvent {
  contract: string;
  from: string;
  to: string;
  amount: bigint;
}

/**
 * Amount carried by a SEP-41 `transfer` event. Since CAP-67 the data is either
 * a bare i128 or a map `{ amount, to_muxed_id }` when the destination is muxed.
 */
export function transferAmountFromEventData(data: xdr.ScVal): bigint | undefined {
  const native: unknown = scValToNative(data);
  if (typeof native === "bigint") return native;
  if (native && typeof native === "object" && "amount" in native) {
    const amount = (native as { amount: unknown }).amount;
    if (typeof amount === "bigint") return amount;
  }
  return undefined;
}

export type EventScan =
  | { ok: true; transfers: TransferEvent[] }
  | { ok: false; problem: "not_transfer" | "missing_contract_id" | "unparseable" };

/**
 * Extracts token transfers from simulation diagnostic events. Any contract
 * event that is not a `transfer` makes the scan fail: for a plain token
 * transfer the only state change a facilitator should ever sponsor is one
 * balance moving from payer to recipient.
 */
export function scanTransferEvents(events: xdr.DiagnosticEvent[]): EventScan {
  const transfers: TransferEvent[] = [];
  for (const diagnostic of events) {
    try {
      const event = diagnostic.event();
      if (event.type().name !== "contract") continue;
      const body = event.body().v0();
      const topics = body.topics();
      const [t0, t1, t2] = topics;
      if (!t0 || !t1 || !t2) return { ok: false, problem: "not_transfer" };
      if (t0.switch().name !== "scvSymbol" || t0.sym().toString() !== "transfer") {
        return { ok: false, problem: "not_transfer" };
      }
      const contractId = event.contractId();
      if (!contractId) return { ok: false, problem: "missing_contract_id" };
      const amount = transferAmountFromEventData(body.data());
      if (amount === undefined) return { ok: false, problem: "unparseable" };
      transfers.push({
        contract: Address.fromScAddress(
          xdr.ScAddress.scAddressTypeContract(contractId as never),
        ).toString(),
        from: Address.fromScVal(t1).toString(),
        to: Address.fromScVal(t2).toString(),
        amount,
      });
    } catch {
      return { ok: false, problem: "unparseable" };
    }
  }
  return { ok: true, transfers };
}

export interface LocatedSettlement {
  transaction: string;
  ledger: number;
}

/**
 * Finds the transaction that moved `amount` of `asset` from `from` to `to`,
 * by scanning the token's `transfer` events back to `startLedger`. Used to
 * recover a transaction hash for a payment that is known to have settled
 * (its authorization nonce is consumed) but whose submitter never answered.
 *
 * If the payer made several identical payments to the same recipient in the
 * window, the most recent match is returned; callers treat the hash as a
 * receipt pointer, not as proof of which authorization it carried.
 */
export async function findSettlementTransaction(
  server: Pick<rpc.Server, "getEvents">,
  query: { asset: string; from: string; to: string; amount: bigint; startLedger: number },
): Promise<LocatedSettlement | undefined> {
  const transfer = xdr.ScVal.scvSymbol("transfer").toXDR("base64");
  const from = Address.fromString(query.from).toScVal().toXDR("base64");
  const to = Address.fromString(query.to).toScVal().toXDR("base64");
  const res = await server.getEvents({
    startLedger: query.startLedger,
    filters: [
      {
        type: "contract",
        contractIds: [query.asset],
        // SEP-41 tokens emit 3 topics; the Stellar Asset Contract adds the asset string.
        topics: [
          [transfer, from, to],
          [transfer, from, to, "*"],
        ],
      },
    ],
    limit: 200,
  });
  let match: LocatedSettlement | undefined;
  for (const ev of res.events) {
    const amount = transferAmountFromEventData(ev.value);
    if (amount === query.amount && (!match || ev.ledger >= match.ledger)) {
      match = { transaction: ev.txHash, ledger: ev.ledger };
    }
  }
  return match;
}

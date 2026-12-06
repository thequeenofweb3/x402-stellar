// SPDX-License-Identifier: Apache-2.0
import type { Keypair } from "@stellar/stellar-sdk";
import { trimTrailingSlash } from "@relay-mesh/protocol";
import type { RequestLogEntry } from "./node.ts";

/**
 * Opt-in shared telemetry: pushes request-log rows to the mesh service so they
 * feed the node's reputation. Rows carry no payer data beyond what is already
 * public on-chain (a transaction hash) and the resource server's host name.
 *
 * Each push is signed with the node's identity key; the mesh checks it against
 * the public key on the node's record, so one node cannot report for another.
 */
export class TelemetryPusher {
  private buffer: RequestLogEntry[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly meshUrl: string,
    private readonly nodeId: string,
    private readonly identity: Keypair,
    private readonly flushMs = 2_000,
  ) {}

  push(entry: RequestLogEntry): void {
    this.buffer.push(entry);
    if (this.buffer.length > 1_000) this.buffer.shift();
    this.timer ??= setTimeout(() => void this.flush(), this.flushMs);
    this.timer.unref();
  }

  async flush(): Promise<void> {
    this.timer = undefined;
    if (this.buffer.length === 0) return;
    const rows = this.buffer;
    this.buffer = [];
    const body = JSON.stringify({ node_id: this.nodeId, sent_at: new Date().toISOString(), rows });
    try {
      const res = await fetch(`${trimTrailingSlash(this.meshUrl)}/v1/telemetry/requests`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-relay-signature": Buffer.from(this.identity.sign(Buffer.from(body))).toString("base64"),
        },
        body,
        signal: AbortSignal.timeout(3_000),
      });
      if (!res.ok && res.status >= 500) this.buffer.unshift(...rows);
    } catch {
      // Mesh unreachable: keep the rows and try again with the next batch.
      this.buffer.unshift(...rows);
    }
  }
}

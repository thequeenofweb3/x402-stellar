// SPDX-License-Identifier: Apache-2.0
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Account, Keypair, Operation, rpc, scValToNative, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";
import { STELLAR_TESTNET } from "@relay-mesh/protocol";
import { AccountNotFoundError, networkConfig, rpcServer } from "@relay-mesh/stellar";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const STATE_DIR = resolve(ROOT, ".cache/relay-mesh");
export const KEYS_FILE = resolve(STATE_DIR, "testnet.json");
export const CONTRACTS_FILE = resolve(ROOT, "config/testnet/relay-mesh.json");

export const NETWORK = networkConfig(STELLAR_TESTNET, { rpcUrl: process.env.RPC_URL });
export const server = rpcServer(NETWORK);

/** Accounts that must exist on the ledger; `pnpm setup:testnet` funds them. */
export const FUNDED_KEYS = [
  "nodeA",
  "nodeB",
  "payer",
  "merchant",
  "conformancePayer",
  "conformanceSink",
  "admin",
  "operatorA",
  "operatorB",
  "challenger",
  "treasury",
  // Pays for contract deployment and for relaying multisig admin calls. Holds no authority.
  "deployer",
  // A payer account that is set up as a 2-of-3 multisig.
  "multisigPayer",
] as const;
/** Keys that only sign. They are never accounts, so they need no funding. */
export const SIGNER_KEYS = ["adminSignerB", "adminSignerC", "payerSignerB", "payerSignerC", "contractPayerOwner"] as const;
export const KEY_NAMES = [...FUNDED_KEYS, ...SIGNER_KEYS] as const;
export type KeyName = (typeof KEY_NAMES)[number];
export type Keys = Record<KeyName, { secret: string; public: string }>;

export function loadKeys(): Keys {
  if (!existsSync(KEYS_FILE)) throw new Error(`${KEYS_FILE} not found. Run: pnpm setup:testnet`);
  const keys = JSON.parse(readFileSync(KEYS_FILE, "utf8")) as Keys;
  const missing = KEY_NAMES.filter((n) => !keys[n]);
  if (missing.length > 0) throw new Error(`${KEYS_FILE} has no ${missing.join(", ")}. Run: pnpm setup:testnet`);
  return keys;
}

export function saveJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

export interface Contracts {
  network: string;
  registry?: string;
  batchRouter?: string;
  /** Instance of contracts/simple-account owned by the `contractPayerOwner` key. */
  simpleAccount?: string;
  deployedAt?: string;
}

export function loadContracts(): Contracts {
  if (!existsSync(CONTRACTS_FILE)) return { network: STELLAR_TESTNET };
  return JSON.parse(readFileSync(CONTRACTS_FILE, "utf8")) as Contracts;
}

/** Registry parameters used on testnet. One ledger is about five seconds. */
export const TESTNET_REGISTRY = {
  minStake: 100_0000000n, // 100 XLM
  unbondingLedgers: 12,
  disputeLedgers: 6,
  challengeBond: 1_0000000n, // 1 XLM
  challengeResponseLedgers: 4,
  censorshipSlashAmount: 20_0000000n, // 20 XLM
};

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function retry<T>(label: string, fn: () => Promise<T>, attempts = 6, delayMs = 3_000): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (i < attempts - 1) await sleep(delayMs);
    }
  }
  throw new Error(`${label}: ${(last as Error).message}`);
}

export async function friendbot(address: string): Promise<void> {
  await retry(`friendbot ${address.slice(0, 6)}`, async () => {
    // A previous attempt may have funded the account even though its response was lost.
    try {
      await server.getAccount(address);
      return;
    } catch (err) {
      // Only a confirmed "not on the ledger" means it needs funding.
      if (!(err instanceof AccountNotFoundError)) throw err;
    }
    const res = await fetch(`https://friendbot.stellar.org/?addr=${address}`, { signal: AbortSignal.timeout(90_000) });
    if (res.ok) return;
    const text = await res.text();
    // Already funded is fine.
    if (res.status === 400 && /already|exist|funded/i.test(text)) return;
    throw new Error(`HTTP ${res.status} ${text.slice(0, 120)}`);
  });
}

/** Native XLM balance of an account, in stroops, read through RPC. */
export async function xlmBalance(address: string): Promise<bigint> {
  const entry = await retry("balance", () => server.getAccountEntry(address), 12, 2_500);
  return BigInt(entry.balance().toString());
}

export interface InvokeResult {
  hash: string;
  value: unknown;
}

/** Signs and submits a contract call sourced by `signer`, and waits for it to land. */
export async function invoke(contract: string, method: string, args: xdr.ScVal[], signer: Keypair): Promise<InvokeResult> {
  const account = await retry("getAccount", () => server.getAccount(signer.publicKey()), 4, 1_500);
  const tx = new TransactionBuilder(account, { fee: "1000", networkPassphrase: NETWORK.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract, function: method, args }))
    .setTimeout(120)
    .build();
  const sim = await retry("simulate", () => server.simulateTransaction(tx), 4, 1_500);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const detail = rpc.Api.isSimulationError(sim) ? sim.error : "restore required";
    throw new Error(`${method} would fail: ${summarize(detail)}`);
  }
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(`${method} rejected: ${sent.errorResult?.result().switch().name}`);
  for (let i = 0; i < 90; i++) {
    await sleep(1_000);
    const got = await server.getTransaction(sent.hash).catch(() => undefined);
    if (!got || got.status === "NOT_FOUND") continue;
    if (got.status === "SUCCESS") return { hash: sent.hash, value: got.returnValue ? scValToNative(got.returnValue) : undefined };
    throw new Error(`${method} failed on-chain (${sent.hash})`);
  }
  throw new Error(`${method} not confirmed in time (${sent.hash})`);
}

export type Refusal = { refused: true; reason: string } | { refused: false; ledger: number };

/**
 * Asks, by simulation only, whether a contract call sourced by `source` would
 * be refused right now. Nothing is ever submitted, so asking is safe even
 * when the answer turns out to be "it would succeed".
 */
export async function wouldBeRefused(contract: string, method: string, args: xdr.ScVal[], source: string): Promise<Refusal> {
  const tx = new TransactionBuilder(new Account(source, "0"), { fee: "1000", networkPassphrase: NETWORK.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract, function: method, args }))
    .setTimeout(120)
    .build();
  const sim = await retry("simulate", () => server.simulateTransaction(tx), 4, 1_500);
  if (rpc.Api.isSimulationSuccess(sim)) return { refused: false, ledger: sim.latestLedger };
  return { refused: true, reason: `${method} would fail: ${summarize(rpc.Api.isSimulationError(sim) ? sim.error : "restore required")}` };
}

/** Expects a contract call to be refused at simulation; returns the contract error code if any. */
export async function expectRefused(contract: string, method: string, args: xdr.ScVal[], signer: Keypair): Promise<string> {
  const answer = await wouldBeRefused(contract, method, args, signer.publicKey());
  if (!answer.refused) throw new Error(`${method} would unexpectedly succeed`);
  return answer.reason;
}

/**
 * The same, for a call that is only refused until a ledger deadline. On a
 * slow link the deadline can pass before the question is asked; that is
 * reported as untested rather than as a failure, and never by submitting.
 */
export async function expectRefusedUntil(contract: string, method: string, args: xdr.ScVal[], signer: Keypair, deadlineLedger: number): Promise<string> {
  const answer = await wouldBeRefused(contract, method, args, signer.publicKey());
  if (answer.refused) return `refused: ${answer.reason}`;
  // Simulation runs as of the next ledger, so the boundary itself proves nothing either way.
  if (answer.ledger < deadlineLedger) throw new Error(`${method} would succeed at ledger ${answer.ledger}, before its deadline ${deadlineLedger}`);
  return `not tested this run: the link was too slow to ask before ledger ${deadlineLedger} (asked at ${answer.ledger})`;
}

function summarize(detail: string): string {
  const code = /Error\(Contract, #(\d+)\)/.exec(detail);
  return code ? `contract error #${code[1]}` : (detail.split("\n")[0] ?? detail).slice(0, 200);
}

// ------------------------------------------------------------------ processes

export interface Service {
  name: string;
  child: ChildProcess;
  output: string[];
}

const TSX = resolve(ROOT, "node_modules/.bin/tsx");

export function startService(name: string, script: string, env: Record<string, string>, echo = false): Service {
  const child = spawn(TSX, [resolve(ROOT, script)], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true, // own process group, so a signal reaches tsx and the node child it spawns
  });
  const output: string[] = [];
  const collect = (chunk: Buffer) => {
    for (const line of chunk.toString().split("\n")) {
      if (!line.trim()) continue;
      output.push(line);
      if (output.length > 400) output.shift();
      if (echo) console.log(`      ${line}`);
    }
  };
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);
  return { name, child, output };
}

export function signalService(svc: Service, signal: NodeJS.Signals): void {
  if (svc.child.pid === undefined || svc.child.exitCode !== null) return;
  try {
    process.kill(-svc.child.pid, signal);
  } catch {
    // Already gone.
  }
}

export async function stopService(svc: Service): Promise<void> {
  if (svc.child.exitCode !== null) return;
  const exited = new Promise<void>((r) => svc.child.once("exit", () => r()));
  signalService(svc, "SIGCONT");
  signalService(svc, "SIGKILL");
  await Promise.race([exited, sleep(3_000)]);
}

export async function waitForHttp(url: string, timeoutMs = 60_000, accept: (status: number) => boolean = (s) => s < 500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = "no response";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (accept(res.status)) return;
      last = `HTTP ${res.status}`;
    } catch (err) {
      last = (err as Error).message;
    }
    await sleep(400);
  }
  throw new Error(`${url} not ready after ${timeoutMs} ms (${last})`);
}

export const keypair = (keys: Keys, name: KeyName) => Keypair.fromSecret(keys[name].secret);

// -------------------------------------------------------------------- network

export interface LinkMeasurement {
  /** Wall time of each `getLatestLedger` call, in ms; -1 for a call that failed. */
  rpcMs: number[];
  rpcMedianMs: number;
  /** ICMP loss to the RPC host, percent; null when ping is unavailable. */
  pingLossPct: number | null;
  pingAvgMs: number | null;
}

/** Measures the link to the RPC: what every chain-dependent timing in a run should be read against. */
export async function measureLink(samples = 5): Promise<LinkMeasurement> {
  const rpcMs: number[] = [];
  for (let i = 0; i < samples; i++) {
    const t = Date.now();
    try {
      await server.getLatestLedger();
      rpcMs.push(Date.now() - t);
    } catch {
      rpcMs.push(-1);
    }
  }
  const good = rpcMs.filter((m) => m >= 0).sort((a, b) => a - b);
  const ping = await new Promise<string>((done) => {
    const child = spawn("ping", ["-c", "10", "-i", "0.3", "-W", "2", new URL(NETWORK.rpcUrl).hostname], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (c: Buffer) => (out += c.toString()));
    child.on("error", () => done(""));
    child.on("close", () => done(out));
  });
  const loss = /([\d.]+)% packet loss/.exec(ping);
  const avg = /= [\d.]+\/([\d.]+)\//.exec(ping);
  return {
    rpcMs,
    rpcMedianMs: good.length ? good[Math.floor((good.length - 1) / 2)]! : Number.POSITIVE_INFINITY,
    pingLossPct: loss ? Number(loss[1]) : null,
    pingAvgMs: avg ? Math.round(Number(avg[1])) : null,
  };
}

export function describeLink(m: LinkMeasurement): string {
  const rpc = m.rpcMs.map((v) => (v < 0 ? "failed" : `${v}`)).join(", ");
  const ping = m.pingLossPct === null ? "ping unavailable" : `ping loss ${m.pingLossPct}%, avg ${m.pingAvgMs ?? "?"} ms`;
  return `RPC round trips ${rpc} ms (median ${m.rpcMedianMs}); ${ping}`;
}

/** A healthy link to the public testnet RPC answers in well under this. */
export const HEALTHY_RPC_MS = 2_500;

// ----------------------------------------------------------------- mesh jobs

export interface MeshJob<R> {
  job_id: string;
  status: "running" | "completed" | "failed";
  status_url: string;
  poll_after_ms: number;
  progress: { completed: number; total: number; current_case: string | null };
  report?: R;
  http_status?: number;
  result?: unknown;
  error?: string;
}

/**
 * Starts a conformance job on the mesh service and polls it to the end. The
 * suite can run for many minutes on a slow link; no single request waits for
 * it, and a poll that fails in transit is simply repeated.
 */
export async function runMeshJob<R>(meshUrl: string, path: string, body: Record<string, unknown>, onProgress?: (job: MeshJob<R>) => void): Promise<MeshJob<R>> {
  const started = await fetch(`${meshUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, async: true }),
    signal: AbortSignal.timeout(30_000),
  });
  let job = (await started.json()) as MeshJob<R> & { error?: string };
  if (started.status !== 202) throw new Error(`${path} refused with HTTP ${started.status}: ${job.error ?? ""}`);
  const statusUrl = job.status_url;
  let misses = 0;
  while (job.status === "running") {
    onProgress?.(job);
    await sleep(job.poll_after_ms ?? 2_000);
    try {
      const res = await fetch(`${meshUrl}${statusUrl}`, { signal: AbortSignal.timeout(10_000) });
      if (res.status === 404) throw new Error(`job ${job.job_id} is no longer known to the mesh service`);
      job = { ...((await res.json()) as MeshJob<R>), status_url: statusUrl };
      misses = 0;
    } catch (err) {
      if ((err as Error).message.includes("no longer known") || ++misses > 20) throw err;
    }
  }
  return job;
}

> **Moved into x402-stellar on 2026-11-28 (M2, XST-002).** This is the relay-mesh README, kept for its record of what was built and measured. Commands still run from the repository root with the same names. Paths below were updated to this repository in M6 (XST-006); dated results are as recorded. Where things moved:
> - keys and state: `.relaymesh/` is now `.cache/relay-mesh/`;
> - contract ids: now in `config/testnet/relay-mesh.json`;
> - the OpenZeppelin API key: now set as `OZ_API_KEY` in the environment, never stored in a file;
> - scripts: now in `scripts/relay-mesh/`;
> - evidence: now in `docs/relay-mesh/evidence/`.
>
> See `MIGRATION.md`.

# Relay Mesh

A facilitator federation for x402 on Stellar: several independently operated
facilitator nodes that speak the same x402 API, and a client-side gateway that
routes payments around whichever of them is down.

Built from `prd-02-x402-depin-facilitator.md`. Everything here runs against
**Stellar testnet** with real transactions. Nothing touches mainnet.

- [Trust model memo](trust-model-memo.md): what the payer signs, what a
  facilitator can and cannot do, replay and expiry, whether multi-transfer batching is safe.
- [Conformance spec](conformance.md): the 29 cases and what they do not prove.
- [Membership process](membership.md): how a node gets listed.

## Quickstart

Requirements: Node 22.18 or newer (built on 24), pnpm 10, Rust with the
`wasm32v1-none` target, and the `stellar` CLI for contract deployment.

```bash
pnpm install
pnpm setup:testnet       # creates throwaway testnet keys in .cache/relay-mesh/ and funds them with friendbot
pnpm contracts:deploy    # builds and deploys the registry and batch router to testnet
pnpm e2e                 # the whole system, live, on testnet
```

`pnpm e2e` is the proof. It starts two facilitator nodes with separate keys,
ports and databases, the mesh service and a paid resource server, then runs
the conformance suite, a paid request, five outage drills, multi-transfer batching, payments
from a multisig account and from a contract account, and the MCP tool, and
fails if a single payment is dropped. It prints every transaction hash, and
for every failover where the time went. See
[Results](#results-of-the-runs-in-this-repository).

Other commands:

| Command | What it does |
|---|---|
| `pnpm typecheck` | TypeScript, strict, the relay-mesh packages and scripts (`tsconfig.relay-mesh.json`) |
| `pnpm test` | relay-mesh unit tests (no network); `bash scripts/check.sh` runs every check in the repository |
| `pnpm contracts:test` | Soroban contract unit tests (`cargo test`) |
| `pnpm conformance --target <url>` | Conformance suite against any facilitator |
| `pnpm registry:demo` | Full staking and slashing lifecycle on the deployed registry, with the admin as a 2-of-3 multisig |
| `pnpm admin:multisig <propose\|inspect\|sign\|check\|submit>` | Multisig admin actions on the registry, one step per signer (see [Multisig admin](#multisig-admin)) |
| `pnpm board:check` | Drives the health board's controls in headless Chrome and checks the console |
| `pnpm node:start` | One facilitator node (configure by environment, see `.env.example`) |
| `pnpm mesh:start` | Mesh service and health board on port 4100 |
| `pnpm demo:server` / `pnpm demo:agent` | The paid resource server and a paying client |
| `pnpm mcp:start` | MCP server (stdio) exposing `x402.pay_via_mesh` |

Ports used: 4100 mesh and board, 4101 and 4102 nodes, 4110 resource server,
4191 Chrome's DevTools socket during `pnpm board:check`.

## Architecture

```
  paying client / agent                         packages/demo, packages/mcp
        │  GET /weather
        ▼
  resource server ── 402 + PAYMENT-REQUIRED ──▶ client signs one auth entry
        │  PAYMENT-SIGNATURE
        ▼
  Relay Gateway  (library, in the resource      packages/gateway
        │         server's process)
        │  health and reputation order, automatic failover
        ├───────────────┬────────────────┬───────────────────────┐
        ▼               ▼                ▼                       ▼
     node A          node B        OpenZeppelin hosted      any conformant
   (own key,       (own key,       facilitator (optional,     facilitator
    own DB)         own DB)        different codebase)
        │  packages/facilitator: verify, then wrap the payer's
        ▼  authorization in a fee-sponsored transaction
   Stellar testnet ── transfer(payer → merchant) on the token contract

  mesh service   packages/mesh     probes every node, runs canaries, scores
                                   reputation, runs conformance on request,
                                   handles membership, serves the board
  conformance    packages/conformance   29 cases, CLI and library
  registry       contracts/registry     bonded stake, slashing, challenges
  batch router   contracts/batch-router N transfers in one transaction
  simple account contracts/simple-account  one-key contract account (test fixture)
```

**Where the gateway sits.** The PRD draws the gateway on the agent's side. In
x402 the party that talks to a facilitator is the resource server: the client
only ever talks to the resource server. So the gateway is a facilitator client
with failover. It has the same three methods as the official x402
`FacilitatorClient` (`verify`, `settle`, `getSupported`) and drops in wherever
one is used, plus the PRD's `pay(proof)`:

```ts
import { RelayGateway } from "@relay-mesh/gateway";

const gateway = new RelayGateway({
  nodes: ["https://oz-relayer...", "https://mesh-node-a...", "https://mesh-node-b..."],
  meshUrl: "https://mesh.example", // optional: discovery, health and reputation
});
const result = await gateway.pay({ paymentPayload, paymentRequirements });
// result.success, result.transaction, result.route.{node, failedOver, failoverMs, reconciled}
```

If the mesh service is unreachable the gateway keeps routing: over the last
list it discovered, a cache file if configured, and always the `nodes` it was
constructed with. It never fails closed (PRD section 10).

### Packages

| Path | What |
|---|---|
| `packages/protocol` | x402 v2 wire types, zod schemas, HTTP header codecs |
| `packages/stellar` | Payload builder, XDR decoding, offline signature check, nonce lookup, event scan |
| `packages/facilitator` | The node: verification, settlement, signer pool, multi-transfer batching, both HTTP surfaces |
| `packages/gateway` | `RelayGateway` |
| `packages/conformance` | The suite and its CLI |
| `packages/mesh` | Discovery and reputation API, prober, canaries, membership, registry mirror, board (`public/`) |
| `packages/store` | Postgres schema and migrations; embedded PGlite or a real server |
| `packages/mcp` | MCP server. **FROZEN** (see its README) |
| `packages/demo` | Resource server, paying agent, official-client interop check |
| `contracts/registry` | Staking and slashing registry (Rust, Soroban). **FROZEN** (see its README) |
| `contracts/batch-router` | Multi-transfer batching router (Rust, Soroban); not the x402 `batch-settlement` scheme. **FROZEN** (see its README) |
| `contracts/simple-account` | A minimal contract account, used to test contract-address payers |
| `scripts/` | `setup-testnet`, `deploy-contracts`, `registry-demo`, `multisig` and `admin-multisig`, `board-check`, `e2e` |

### A facilitator node

Two HTTP surfaces on one port.

Standard x402 facilitator API, for drop-in use by any x402 v2 client:
`POST /verify`, `POST /settle`, `GET /supported`. Same request and response
shapes as the reference; reason codes match the reference implementation's
where the reference has one.

Relay Mesh surface (PRD 8.1): `POST /x402/v1/verify` returns
`{ verified, reason?, settlement_ref }`; `POST /x402/v1/settle` takes
`{ settlement_ref }` and returns `{ soroban_tx_hash, status }`;
`GET /x402/v1/health` returns `{ status, version, last_settlement_ts }`.

The verifier is written from the spec, not wrapped around `@x402/stellar`. It
adds three things the reference does not do:

- **Offline checks first.** Structure, the match between the signed
  authorization and the call in the transaction, and the payer's Ed25519
  signature are checked before any RPC call, so a forged payload costs the
  node nothing.
- **"Already settled" detection.** When simulation fails, the node reads the
  payer's nonce entry from the ledger. If the authorization was consumed it
  says so and locates the transaction that did it.
- **A fee ceiling, an asset allow-list, optional API keys, multiple signer
  keys** with one submission lane per key.

### Mesh service API (PRD 8.2)

| Endpoint | |
|---|---|
| `GET /v1/nodes` | Nodes with membership, health, latest reputation snapshot, stake |
| `GET /v1/nodes/{id}/health` | Latest probe and recent probes |
| `GET /v1/nodes/{id}/history?window=24h\|7d\|30d` | Bucketed uptime and latency, snapshots, conformance runs, membership events |
| `POST /v1/conformance/self-test` | `{ endpoint_url }`: runs the suite against it and returns the report. With `"async": true` it returns `202` and a job instead |
| `GET /v1/conformance/self-test/{job_id}` | Job status, case-by-case progress, and the report when complete |
| `POST /v1/membership/applications` | Apply for listing. Accepts `"async": true` the same way |
| `GET /v1/membership/applications/{job_id}` | Application job: progress, then the status and body the plain request would have returned |
| `GET /v1/nodes/{id}/liveness-evidence` | Uptime against the SLA, with a hash to use as a slashing `evidence_ref` |
| `GET /v1/slashes`, `GET /v1/status`, `GET /v1/conformance/cases` | |
| `POST /v1/telemetry/requests` | Signed request-log rows from a listed node (opt-in) |
| `POST /v1/admin/nodes/{id}/membership` | Manual membership decision (bearer token) |
| `GET /` | The health board |

The suite behind the self-test settles real payments and takes one to two
minutes on a healthy link and several on a slow one, so it can be run as a
polled job, which is what the board and `pnpm e2e` do. The plain request still
works on a slow link: the service answers `200` at once and sends whitespace
until the report is ready, so the body is one JSON document and no client
timeout is hit. Details in [conformance.md](conformance.md).

Reputation per window (24h, 7d, 30d):
`score = 100 × (0.5 × uptime + 0.3 × correctness + 0.2 × latency factor)`.
Correctness comes from canary checks the mesh runs itself (a valid payment
must verify; the same payment against a higher price must not). Telemetry is
self-reported by nodes, so it can only lower a score, never raise it.

### Data model

`packages/store/src/schema.ts` is the PRD section 7 schema as Postgres DDL:
`node`, `node_health_probe`, `node_reputation_snapshot`, `request_log`,
`conformance_run`, `stake_position`, `slash_event`. Added tables, each backing
a built feature: `node_canary_check` and `membership_event`.

The PRD asks for Postgres. With `DATABASE_URL` set, a real server is used.
Without it, each process runs **PGlite**, which is Postgres compiled to WASM
running in-process, so the SQL and types are the same. Each node has its own
database; the mesh has its own.

### Contracts

**Registry** (`contracts/registry`). Operators bond stake to register;
registration is permissionless above a minimum bond. Slashing reasons are the
PRD's three: `IncorrectVerification`, `CensorshipProven`, `LivenessBreach`,
each with an `evidence_ref` string. Every slash is escrowed for a dispute
window; the operator can set the `disputed` flag, which blocks finalization
until the admin upholds or reverses it. Unbonding is delayed and unbonding
stake stays slashable. A censorship challenge can be opened by anyone with a
bond; if the operator does not answer on-chain by the deadline, anyone can
convert it to a slash without the admin.

**Batch router** (`contracts/batch-router`), for multi-transfer batching. One call, N `transfer` calls,
each still authorized by its payer's unmodified signature. Holds nothing.

**Simple account** (`contracts/simple-account`). A contract account with one
Ed25519 owner key and nothing else, deployed so that a payer with a `C...`
address can be exercised. It is a test fixture, not a wallet.

### Multisig admin

The registry's `admin` is an address, and on testnet that address is a classic
account set up as a **2-of-3 multisig** (three signers of weight 1, every
threshold 2). The contract did not change: the Soroban host adds up the
weights of whoever signed the authorization entry and compares the total with
the account's threshold. `scripts/relay-mesh/multisig.ts` turns an admin action into
three steps that separate people can do on separate machines, passing a JSON
proposal file between them:

```bash
pnpm admin:multisig propose --method slash --arg addr:G... --arg u32:2 \
     --arg str:mesh:liveness:<hash> --arg i128:300000000 --out slash.json
pnpm admin:multisig inspect --proposal slash.json           # what am I signing, who has signed
pnpm admin:multisig sign --proposal slash.json --key admin  # signer 1
pnpm admin:multisig sign --proposal slash.json --secret-env SIGNER_SECRET   # signer 2, elsewhere
pnpm admin:multisig check --proposal slash.json             # would the network accept it now
pnpm admin:multisig submit --proposal slash.json --fee-payer deployer
```

`sign` recomputes the hash from the authorization entry in the file and
refuses a file whose entry does not match the call it claims to describe, so
a signer approves the decoded call, not a hash someone sent them. The account
that submits and pays the fee needs no authority. `pnpm registry:demo` runs
this for real: a slash with one signature is refused, by simulation and then
on-chain; with two it succeeds.

## Behaviour on a slow or lossy network

On 2026-10-07 the link this was built on degraded (20 to 75% packet loss, RPC
round trips of 5 to 40 seconds instead of about 1.5) and `pnpm e2e` failed five
runs in a row. Each failure was traced to a cause and fixed at the cause:

| Symptom | Cause, with the evidence | Fix |
|---|---|---|
| `fetch failed` on `POST /v1/conformance/self-test` | The suite ran inside one HTTP request. Reproduced: the client gave up after 303.8 s with `UND_ERR_HEADERS_TIMEOUT` (Node `fetch` waits 300 s for response headers) while the suite finished on the server after 440 s | The suite runs as a polled job (`"async": true`); the plain request sends headers at once and whitespace until the report is ready. Membership applications got the same job mode |
| `pay_via_mesh failed: fetch failed` in the MCP tool | Node gives each TCP connection attempt 250 ms. The round trip to the RPC was 250 to 450 ms, so every new connection failed with `ETIMEDOUT` (15 of 15 in a test; 14 of 15 succeeded with a 3 s budget). The e2e passed a launcher flag for this to the services it started, but not to the MCP process, which signs payments and so talks to the RPC | The budget is set in `packages/stellar/src/network.ts`, which every process that talks to the chain imports (`RELAYMESH_CONNECT_ATTEMPT_MS`, default 3000). An earlier, unconfirmed patch to the MCP server (`connection: close` and a resend) had no evidence behind it and was removed; the error message still names the cause code |
| `Account not found: G...` for an account that exists | The SDK's `rpc.Server.getAccountEntry` catches every error and rethrows it as `Account not found`, so a dropped connection read as a missing account, and because the message no longer looked like a transport error it was not retried. Shown by a unit test against a port nothing listens on | Account reads go through `readAccountEntry`: a transport failure stays a transport failure and is retried; "not found" is reported only when the RPC answered with no entry, twice (a load-balanced RPC node one ledger behind can miss a new account) |

Found while fixing those, same family:

- The conformance suite's 60-second test payments expired before a slow link
  could build, verify and settle them, failing a correct node with
  `signature_expired`. The suite now measures the RPC round trip and lengthens
  the lifetime to fit, and reports both figures.
- A node's self-check took longer than its own staleness limit on a slow RPC,
  so a working node reported itself `down`. One unanswered check now means
  `degraded`; two in a row, or 90 s without one, mean `down`.
- The mesh built its verification canary inside the probe loop, so a slow RPC
  stopped liveness probing. The canary now runs beside the loop, and a canary
  that took most of its lifetime to deliver is not counted against a node.
- The health board waited for Google Fonts before running its script, and a
  slow answer for a previous tab could overwrite the panel for the tab just
  chosen. Both fixed (found by `pnpm board:check`).
- `pnpm registry:demo` tested "too early" refusals by submitting the call. On a
  slow link the deadline had passed by then and the call went through. Those
  checks are now simulation-only and say "not tested this run" if the window
  was missed.
- `pnpm e2e` measures the RPC round trip and local request latency first,
  sizes its timeouts, payment lifetime, batch window and probe budgets from
  them, waits on conditions instead of fixed sleeps, and prints the
  measurements with the result. A payment that cannot be settled still fails
  the run; a slow one does not.

**Testnet upgrade.** Between those runs and the final ones, testnet moved to
protocol 30. `@stellar/stellar-sdk` 16.3.1 could not read the new ledger
headers (`XDR Read Error: unknown StellarValueType member for value 3`), so
every RPC call that returns a header failed, which looks like a dead network
from the outside. The pin is now 16.4.1, which reads them; 17.x was tried and
changes the XDR typings in about 56 places, so it was not taken.

What is not fixed, because it is the protocol: a payment request is one HTTP
exchange with the resource server, and it waits for verification and
settlement. On a link where an RPC round trip takes ten seconds, a paid
request takes about a minute.

## The asset

Payments in this repository use the **native XLM Stellar Asset Contract** on
testnet (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`), not
USDC. Testnet USDC needs a trustline and Circle's web faucet, which is not
scriptable. The XLM asset contract is a SEP-41 token like any other, so the
code path is the one USDC takes; only the contract address differs. Set `ASSET`
on the resource server to use another token.

## Results of the runs in this repository

Everything below was run on 2026-10-07 against Stellar testnet. Full logs are
in `evidence/`. Any hash can be opened at
`https://stellar.expert/explorer/testnet/tx/<hash>`.

| Check | Command | Result |
|---|---|---|
| TypeScript | `pnpm typecheck` | clean |
| Unit tests | `pnpm test` | 81 passed, 8 files |
| Contract tests | `pnpm contracts:test` | 22 passed (18 registry, 4 batch router) |
| Contract deployment | `pnpm contracts:deploy` | both deployed, ids below |
| Registry lifecycle | `pnpm registry:demo` | passed, 10 transactions |
| End to end | `pnpm e2e` | passed, 13 payments attempted, 0 dropped, 17 settlement transactions |
| Conformance, node A and node B | inside `pnpm e2e` | 29 of 29 each |

**Deployed contracts (testnet)**

- Registry: `CCS7DROW5JWKP3EJWHJ2FAYSB7CCOUEVRV746SNL6TTW6YQKT65Z2OFF`
- Batch router: `CBLXPFHSHLWX6ZOKOH7HKS6AJRBLZPPXNI2UYCWJAG35BRYXUYETG7N3`

**`pnpm e2e`, final run** (`evidence/e2e.log`)

| Step | Outcome | Transaction |
|---|---|---|
| Paid request through the primary | HTTP 200, settled by node A | `52e81672ac1ada785002c08baaa456a34ecbf8a414e2c1ed529912671304564a` |
| Official `@x402` client and `HTTPFacilitatorClient` against node A | verified and settled | `0d285350558852d47a38878f483ffe4ff2bf7191409ebaec74625789d9a31729` |
| Same, against node B | verified and settled | `d019148680235c62af588c13144040f01dac2d623ebbc2bc20043cff64ea369d` |
| Drill 1: primary killed mid-payment | settled by node B, failover 3383 ms | `74ebe48e6dc112edfa83e48b2d4902f5671f0879adb74c7b5379c156e7a220f7` |
| Drill 2: primary frozen mid-payment | settled by node B, failover 3923 ms | `31f5eabeea75069d9fd4a525146c200375e7c512d68db99548adf4fb94088001` |
| Drill 3: mesh service down | settled on the last-known-good list | `163df494c9484844c5cf6f0ff9932ac298a1c2f9fc84872a2189b269321267a5` |
| Drill 4: primary settles on-chain, then dies before answering | node B reports the authorization consumed, gateway returns the receipt, payer charged once, 11545 ms | `bd6efeef278bc52071f26337a6e9518e6f74357e1c1632576446a0499717a043` |
| Drill 5: both nodes killed | settled by OpenZeppelin's hosted facilitator, failover 4036 ms | `c9e2a49606bc6e106aa4f12ceed9e8d898be7c04aef95b454450fa571a6210b1` |
| Multi-transfer batching | 3 payments in 1 transaction | `5c8f4708d09d887a2390fae490843295dbee0bc7cd06400d23ac8b2bea77abaa` |
| MCP tool `x402.pay_via_mesh` | paid | `bdf1bb44398459d120ef7a7c5f04eaf38cd34f98c10d8774911420748e9e063b` |

The merchant's balance rose by exactly what the payer's fell (106,000
stroops), so the payer paid no network fees. Node B applied for membership,
passed conformance, was promoted to `vetted`, and was put back on probation
after being killed in drill 5: the demotion rule doing its job.

**Failover time.** Measured from the first attempt at the failed node to the
first good answer from another. Median over the four drills in the final run:
**3923 ms**. That meets the PRD's Phase 1 target (under 5 s) and **misses the
Phase 2 target (under 3 s)**. Three passing runs gave medians of 2581, 2587 and
3923 ms. Most of each figure is the surviving node's own verification, which
is RPC round trips; this machine was running two other builds at the time and
RPC calls took 1 to 7 seconds. The lost-response recovery is slower (9 to 19 s)
because the gateway first has to wait for the dead connection to fail and the
second node then has to locate the settlement on-chain.

**Registry on testnet** (`evidence/registry-demo.log`)

| Step | Transaction |
|---|---|
| Operator A registers with a 200 XLM bond | `ad254747c44b8517811041f08bef88cebaf817bce4e91737a961b3ae77a6e6b8` |
| Operator B registers | `1cbd69a626bf5c943fa3e1c8498c0120794c28986e833b0c1060c522653c1f74` |
| Admin slashes B for a liveness breach (30 XLM to escrow) | `6b7884b89ff2b45ff551f071cc1203b24a9bef93ee6d93e4cbf3aeb413832b96` |
| B disputes | `f666bb23e8aa2c4d471791c660eb3c27d34119e58f3b497f74ddb852177eb4e1` |
| Admin reverses; stake restored | `c9c9b45d395e65712226f3250d121be67c34419545760bd0515f4f957cbd2402` |
| Third party opens a censorship challenge against A | `4f6fc0eca984172adda23e93820fd57b052ec207c8e73f550daf7d1a76d87f54` |
| Unanswered past the deadline: challenger raises the slash | `43431c0dd45addab0202d9d9b4c0a3237fcabe423e6f77c32270dfd1cbb6e8be` |
| Dispute window passes: challenger finalizes, 20 XLM to treasury | `80d37219ae370ef58ace821e077e94895bd0c582fa18bb1ea3185574d1cdc38f` |
| A starts unbonding (early withdrawal refused) | `cdd8403763584ddeb72acf3f13e7c74bd1b8b96c0defc4b561cb70014e85adfd` |
| A withdraws after the delay | `dffd4cf302f6365a877e70332c10b973c4f3b19d055d93f7eba185bc5eb1452f` |

**OpenZeppelin's hosted facilitator** is the outside fallback in drill 5.
Conformance results about other teams' facilitators are not published in
this repository. To include it in `pnpm e2e` (drill 5), set a
testnet API key as `OZ_API_KEY` in the environment
(`curl https://channels.openzeppelin.com/testnet/gen`); without one that drill
is skipped.

**Known rough edges seen while running**

- Timing-dependent results. Whether three concurrent payments share one batch
  depends on how long each takes to verify; one run produced 2 transactions
  for 3 payments, so the e2e asserts "fewer transactions than payments".
- The public testnet RPC occasionally returns a body the SDK cannot parse.
  RPC calls are retried; before that was added, such a response surfaced as
  `unexpected_verify_error`.
- The gateway trusts a node's last good answer for 3 seconds. A node that
  freezes inside that window is not probed first, and the request waits for
  the verify timeout (15 s by default) before failing over. The frozen-node
  drill freezes the node after that window.
- The health board was rendered in headless Chrome at desktop (1440 px) and
  phone (390 px) widths against two live nodes; screenshots are in
  `evidence/health-board-desktop.png` and `health-board-phone.png`.
  Interactive controls (window tabs, self-certify form) were not clicked.

## What is real and what is not

**Real, exercised on testnet:** payment signing, verification, settlement,
replay rejection, failover, recovery of a settlement whose response was lost,
multi-transfer batching through the router contract, the conformance suite, the mesh prober
and canaries, membership application and promotion, contract deployment and
the full staking and slashing lifecycle.

**Simulated or narrowed, by necessity:**

- **"Independently operated" nodes are two processes on one machine,** run by
  one person. They have separate keys, ports, databases and configuration, and
  the conformance suite cannot tell them from nodes on different continents,
  but there is one operator here, not two.
- **Outages are induced** with `SIGKILL` and `SIGSTOP`, and the lost-response
  drill uses a test-only fault switch in the node (`RELAYMESH_FAULT=drop_settle_response`).
- **Observation periods are shortened.** In `pnpm e2e` a node is promoted to
  `vetted` after 20 seconds and 5 probes; the default is 7 days and 1000
  probes. The registry is deployed with windows of a few ledgers (unbonding 12
  ledgers, dispute 6, challenge response 4) so its lifecycle fits in one
  sitting; a real deployment would use days.
- **The registry's admin is a single key.** The contract only requires that
  address's authorization, so a multisig or governance contract can be used
  without changing it, but none was set up.
- **Payment lifetime in `pnpm e2e` is 180 seconds,** not the spec's default 60,
  because the machine and link this was built on were heavily loaded (RPC
  round trips of 2 to 7 seconds). The conformance suite uses 60.
- **No mainnet.** A node refuses to start on mainnet without `ALLOW_MAINNET=true`.

**Built, with stated limits:**

- **Slashing for incorrect verification and for a false challenge answer is
  decided by the admin** on off-chain evidence. A Soroban contract cannot
  inspect other transactions, so it cannot check those claims itself. Only an
  unanswered challenge is slashable without the admin.
- **Stake-weighted routing** exists in the gateway (`ordering:
  "stake-reputation"`, sub-linear and capped) and stake is mirrored into the
  mesh database, but no routed volume was measured under it.
- **Sybil resistance is not solved.** One party can run several nodes under
  different names. See the memo, section 7.
- **Contract-account and multisig payers, and CAP-71 V2 credentials,** are
  handled in code and not tested.
- **Multi-transfer batching** is opt-in and outside the conformance spec, because it submits
  a router call where the scheme spec describes the client's own call. See
  the memo, section 6.
- **The health board** fetches fonts from Google Fonts and falls back to
  system fonts offline.

**PRD items that are not software and were not done:**

- Phase 0: the 8 to 10 interviews, recruiting two second operators, the
  conversation with OpenZeppelin or the x402 Foundation, confirming MPP's
  roadmap and owner.
- Every exit metric that counts real third parties: independent operators,
  agent frameworks integrating the gateway, external self-tests.
- Independent review of the trust model memo, which the Phase 3 gate requires.
  The memo in `docs/` is the author's own analysis.
- Pricing, go-to-market, SCF funding, trademark check, hiring.
- The Phase 3 entry gate. The registry contract was built and deployed because
  the brief asked for the whole system in hand; the PRD says not to start
  Phase 3 until MPP is production-grade and eight operators exist. Neither is
  true. Treat the contract as a prototype to review, not as something to bond
  real value in.

## Security notes

- Secrets live in `.cache/relay-mesh/` (gitignored, mode 0600) or the environment.
  `.env.example` documents every variable. No identity in the Stellar CLI's
  global configuration is created, read or modified; deployment passes the
  deployer key through the environment.
- The mesh service calls URLs that operators submit. Loopback, private and
  non-HTTPS targets are refused unless `ALLOW_PRIVATE_ENDPOINTS=true`, which is
  for local development and is what `pnpm e2e` sets.
- Admin endpoints need a bearer token and are disabled when none is set.
- A node holds only its own fee-paying keys. It never holds payer keys or funds.

### Running the database tests against a real Postgres server

The DB-backed tests use embedded PGlite by default. Point them at a server with
`TEST_DATABASE_URL` (an empty database; the tests create the schema):

```bash
podman run -d --name pg-verify -e POSTGRES_PASSWORD=verify -p 127.0.0.1:4199:5432 docker.io/library/postgres:17-alpine
podman exec pg-verify psql -U postgres -c 'create database relaymesh'
TEST_DATABASE_URL=postgres://postgres:verify@127.0.0.1:4199/relaymesh pnpm test:pg
```

This was run on 2026-10-07 against Postgres 17 and passed (16 tests: store and mesh service). The full
testnet e2e has only been run on PGlite.

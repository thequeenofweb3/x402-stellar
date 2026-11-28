# Membership process (Phase 2)

Membership controls **listing, discovery and reputation**. It does not control
who may run conformant software: the suite is public, the self-test endpoint
needs no approval, and a gateway can be pointed at any facilitator URL whether
or not the mesh lists it.

## Statuses

| Status | Meaning | How a node gets it |
|---|---|---|
| `founding` | Operated by the founding team | Seed list of the mesh service |
| `probationary` | Listed and routable, still under observation | Application that passes conformance |
| `vetted` | Met its uptime commitment for a full observation period | Automatic promotion |
| `removed` | Not listed, not discovered by gateways | Admin decision, with a recorded reason |

## Applying

```bash
curl -X POST https://mesh.example/v1/membership/applications \
  -H 'content-type: application/json' \
  -d '{
    "operator_name": "Example Infra",
    "endpoint_url": "https://x402.example-infra.org",
    "pubkey": "G...",
    "uptime_commitment_pct": 99.5,
    "contact": "ops@example-infra.org"
  }'
```

The service runs the full conformance suite (mesh profile, with real test
settlements) against the endpoint.

- **Pass:** `201` with the node's id. The node is `probationary` and starts
  being probed.
- **Fail:** `422` with the complete report. Nothing is listed. Fix and apply
  again; there is no cooldown.

`pubkey` is the Ed25519 key the node signs telemetry with. Without it the node
can still be listed, it just cannot contribute telemetry.

`uptime_commitment_pct` must be between 90 and 100. It is what the operator
will be held to.

## Promotion and demotion

Checked on every reputation snapshot cycle.

**probationary to vetted**, when all hold:

1. a conformance pass is on record,
2. the node has been listed for the observation period (7 days by default,
   `MEMBERSHIP_MIN_OBSERVATION_MS`),
3. at least `MEMBERSHIP_MIN_PROBES` probes have been taken since it was listed,
4. uptime since listing (looking back at most 30 days) is at or above the
   node's commitment,
5. canary correctness over 24 hours is 99% or better, when there is canary data.

**vetted to probationary**, when 24 hour uptime falls more than 5 points below
the commitment.

Founding nodes are not moved automatically. Every transition, automatic or
manual, is written to `membership_event` with the reason and the actor, and is
returned by `GET /v1/nodes/{id}/history`.

## Manual decisions

```bash
curl -X POST https://mesh.example/v1/admin/nodes/example-infra/membership \
  -H 'authorization: Bearer $ADMIN_TOKEN' -H 'content-type: application/json' \
  -d '{"status": "removed", "reason": "operator requested delisting"}'
```

A reason is mandatory.

## What this does not do

- **It is not Sybil resistance.** One party can apply as several operators.
  The process raises the cost (each node must pass conformance and hold an
  uptime record) but does not verify that operators are distinct. That is a
  human vetting task in Phase 2 and a stake-weighting design task before
  Phase 3. See the trust model memo, section 7.
- **It does not vet people.** "Basic operational transparency" in the PRD
  (who runs the node, where, with what on-call) is collected as `contact` and
  nothing more. Reviewing it is a human process this software records the
  outcome of.

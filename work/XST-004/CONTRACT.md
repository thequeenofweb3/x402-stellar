# XST-004: #3341 reply ready to send
Tier: C        Milestone: M4        Date: 2026-12-05
Approved by the user: not required (Tier C); user asked to start M4 on 2026-12-05. The user approves any send.

## Goal
Rewrite the draft comment for x402-foundation/x402#3341 so the user can send it, and bring PRIOR-ART up to date.

## Acceptance criteria
- [ ] The draft is a reply: credits the issue author (including their one-way-channel and MPP points) and offers to co-author.
- [ ] Links the measured host limit (`seq + 3,110,399`) with the testnet transactions.
- [ ] Cites one-way-channel and MPP session, and says why x402 batch-settlement over MPP session.
- [ ] Every factual claim matches a fixture, the spike note, the code or the re-check log; limits are stated.
- [ ] No unfilled placeholder.
- [ ] `docs/batch-settlement/PRIOR-ART.md` has a dated re-check.

## Files in scope
`drafts/batch-settlement/p090-x402-3341.md`, `docs/batch-settlement/PRIOR-ART.md`, `docs/batch-settlement/RISKS.md` (added after the claims audit), `work/XST-004/`

## Gates touched
G-OUTREACH (draft only; not posted), G-NOVELTY (no "first"/"novel").

## Evidence to collect
`logs/upstream-recheck.log`; testnet transaction status; claims audit.

## What these checks cannot catch
Private work by the issue author or SDF; Discord and forum discussion; whether maintainers want this; testnet resets removing the linked transactions.

## Out of scope
Posting; the binding draft and PR text (M12); any contract change.

## Deviation from the loop
The Lead wrote the draft itself instead of spawning the Implementer (a short text change). The Claims auditor reviews it.

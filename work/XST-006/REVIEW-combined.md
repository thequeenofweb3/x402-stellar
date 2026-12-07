# Review: XST-006 (Tier B, combined), 2026-12-06
Fresh-context reviewer, read-only. No blocking problem in the workflow, doc path edits or link checker; no recorded evidence or numbers altered in meaning.

| Id | Sev | Finding | Resolution |
|---|---|---|---|
| F1 | med | Quoted-text exemption skips package.json, JSX strings, frontmatter and quoted sentences | Fix requested |
| F2 | med | Any nearby "no/not/without" exempts a claim | Fix requested |
| F3 | low-med | Result-count shapes missed; one correct line shields the rest of its line | Fix requested |
| F4 | low | An allowlist entry exempts every rule on a matching line | Fix requested |
| F5 | low | "for the first time", longer "first ... on Stellar", lowercase "freighter" missed | Fix requested |
| F6 | low | `.ts`, `.mjs` and most `.json` are not read | Fix requested for the site config and web sources; the M8 renderer must be covered |
| F7 | low | SOURCES.md: an upstream path was rewritten to our layout | Fix requested |
| F8 | low | Links wrapped across lines are missed | Fix requested |
| F9 | info | No EVIDENCE.md yet | Verifier step |
| F10 | info | Tracked docs state OpenZeppelin test results (allow-listed) | Open: the user decides before anything is pushed |

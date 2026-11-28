# Goal recording fixtures (P0)

These are **Junie ↔ AIR ACP v1** recording excerpts, not evidence that pi-junie
implements or interoperates with the goal extension. P0 adds only sanitized
fixtures and their integrity tests. Bridge wire failures begin in P1
(`test/goal.test.ts`); no capability or command is enabled by these files.

## Provenance

| Fixture | Owner recording | Verified SHA-256 |
| --- | --- | --- |
| `junie-goal-setup-state-control.json` | `junie-acp-2026-11-26_193458-pid-35512.log`, first 731 raw lines | `49bdd355ea4aa8e2a95b8dcd65c5f2930ce31cc44d5d208cb9b6b3de3150eac9` |
| `junie-goal-setup-start.json` | `junie-acp-2026-11-27_182120-pid-25768.log`, first 1,963 raw lines | `8ffb72cdff43b0825dff99c57005713f01d9fbe21951b5acdb5e1c36925b9cab` |

Both live logs grew after the specification was inspected. The frozen prefixes,
including the final newline, exactly match its original hashes. Later appended
content is not used as fixture evidence. Raw copies and normalization inputs stay
in ignored `acp-examples/<fixture-name>/`; no raw log is tracked.

### Raw line map

The extractor separates client/reference directions. This table preserves the
cross-direction ordering and identifies every retained message.

| Exchange | Setup/state/control raw lines | Setup/start raw lines |
| --- | --- | --- |
| Initialize request/result | 1 / 2 | 1 / 2 |
| Session new request/result | 19 / 20 | 19 / 20 |
| Goal prefix command metadata | 22 | 22 |
| Goal prompt | 60 | 35 |
| Typed form / accepted settings | 61 / 63 | 36 / 38 |
| Plan publication | 116 | 91 |
| Plan permission / selected start-goal | 118 / 121 | 93 / 98 |
| Initial active snapshot | 125 | 103 |
| First set / empty acknowledgment | 411 / 412 | Not captured |
| Active snapshot (same objective) | 484 | Not captured |
| Second set / empty acknowledgment | 495 / 496 | Not captured |
| Active snapshot (changed objective) | 498 | Not captured |
| Dual-key null retraction, cause unknown | 511 | Not captured |

The secondary recording's setup/start lines are 36/103 in the verified **raw**
log; 9/20 in the approved spec describes a different/filtered view. No clear
request exists in either verified prefix or the later available tails. Structural
inspection of all 14 available November 26–28 Junie ACP logs found only the two
`set` controls listed above, no `clear` controls.

## Sanitization and extraction

Preparation normalizes timestamped `IN`/`OUT` lines into `{direction,message}`
JSONL, then selects the line map above. The ignored preparation inputs also retain
`sourceLine` for inspection; the extractor ignores that field.

Before using `scripts/extract-fixture.ts`:

- Keep only goal-relevant plan/elicitation negotiation and initialize goal
  descriptors. Remove unrelated capability/agent metadata and lifecycle config.
- Remove provider setup, headers, keys, MCP configuration/environment, skill roots,
  user-message context/display text and unrelated prompt/plan/tool traffic.
- Replace Windows project/home paths with `/work/project`, and the plan location
  with `/work/project/.junie/plans/example.md`. The general extractor's Linux-home
  replacement alone is insufficient for these Windows recordings.
- Replace session IDs with `session-1`, the review UUID with `example`, objective
  text consistently with `Example goal` / `Example goal edit 1`, and plan Markdown
  with a short neutral example. The first set repeats the initial objective; the
  second changes it. Preserve that distinction, not the original private text.
- Preserve JSON-RPC IDs/correlation, envelopes, schema text/defaults, command/review
  choices, statuses, timestamps, elapsed seconds and recorded credit values.
  The extractor removes logger `com.agentclientprotocol...` type artifacts.

From the repository root, after preparing those **already sanitized** inputs:

```bash
node packages/bridge/scripts/extract-fixture.ts acp-examples/junie-goal-setup-state-control/derived/acp-messages.jsonl junie-goal-setup-state-control
node packages/bridge/scripts/extract-fixture.ts acp-examples/junie-goal-setup-start/derived/acp-messages.jsonl junie-goal-setup-start
```

The fixture `source` is the sanitized evidence folder's basename, not a local
path. No retained string is truncated. `test/goal-fixture.test.ts` checks the
schema, reviewed start, alias equality, set acknowledgments/state, unknown-cause
retraction, and absence of private paths/credential carriers.

## Limits and P1 handoff

- **No explicit clear was recorded.** Line 511 is not a clear response. Do not
  add an invented clear request to either recording fixture. Clear/idempotent/error
  cases must be labeled **contract-derived** from
  `docs/acp-air-communication.md`, “Goal setup, state, and control”.
- Implemented **pi-junie ↔ AIR** hand check 5 must still capture a successful
  clear request/acknowledgment/null exchange before the spec is marked implemented.
  Its origin must be distinguished from these Junie fixtures.
- These are focused excerpts, not complete sessions: ordinary preceding prompts,
  provider configuration, repeated state ticks and unrelated traffic are omitted.
  Neither excerpt captures the goal prompt's terminal response. Do not fabricate
  one or infer end-turn timing from these fixtures.
- For interactive MemoryWire tests, use recorded setup/review responses in the
  client handler while the prompt is pending; the basic sequential `replay()`
  helper is not an interaction scheduler. It will not replay recorded responses
  at the right moment on its own. Match control acknowledgments by ID and await
  later snapshots rather than assuming adjacent frames.
- Recorded Junie command hints say `close`; this is provenance, not the approved
  bridge command contract. AIR `/goal clear` is the owner's explicit recovery
  addition. Recorded legacy `tokensUsed`/`tokenBudget` values are rounded credits,
  not native runtime LLM tokens (see the spec's separate jar inspection evidence).
- No unlimited-budget variant, declined setup, failed control, limited/complete
  state, ACP v2, or pi-junie interoperability is claimed by this evidence.

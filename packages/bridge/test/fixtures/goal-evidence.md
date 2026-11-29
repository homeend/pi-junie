# Goal recording fixtures (P0 and P6)

The two `junie-goal-*` fixtures below are **Junie ↔ AIR ACP v1** baseline excerpts,
not pi-junie interoperability evidence. P6 adds a separate **implemented pi-junie ↔
AIR** attended clear excerpt, documented below. Integrity checks live in
`test/goal-fixture.test.ts`; MemoryWire regressions live in `test/goal.test.ts`.
No capability or production behavior is changed by preserving this evidence.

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

- **No explicit Junie clear was recorded.** Line 511 remains an unknown-cause
  retraction, not a clear response. Neither Junie fixture contains an invented
  clear. Only clear success now has the separate attended pi-junie oracle below;
  idempotent/hidden/absent clears, races and error cases remain **contract-derived**
  from `docs/acp-air-communication.md` and the approved bridge spec.
- P6 preserves the implemented **pi-junie ↔ AIR** successful clear
  request/acknowledgment/null exchange required by hand check 5. This discharges
  only that evidence prerequisite, not its repeated-clear or Stop-vs-clear checks
  or the other AIR/native hand checks; the spec is not marked implemented.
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
- Neither Junie excerpt establishes an unlimited-budget variant, declined setup,
  failed control, limited/complete state, ACP v2, or pi-junie interoperability.

## P6 attended implemented pi-junie ↔ AIR clear (not a Junie baseline)

Owner tested the repaired/reviewed build/source `17cb95e` in Windows AIR. The owner
reported the earlier goal finished; the coordinator verified complete snapshots
at raw lines 999/1005/1007. That completed session had no goal action panel, so the
owner opened a **new session**, created another goal, cleared it and reported
cleared. Completion and clear are different sessions; no clear of the completed
goal is claimed. Only the following clear exchange is retained in this fixture.

| Fixture | Owner recording | Verified SHA-256 |
| --- | --- | --- |
| `pi-junie-goal-clear.json` | Windows test build `.pi-dev/pi-air.log`, frozen first 1,178 raw lines including final newline | `7091c26b8e89ff4f1911b0044791a38610cab978b6dfba6ec6925832d93d1ef5` |

The evolving log was frozen under ignored
`acp-examples/pi-junie-goal-clear/raw-prefix.log`; the hash describes that exact
prefix, not the later live file or the fixture. The committed sanitized fixture's
SHA-256 is `02c7b0493cd48c89fd8d15fb29e2bef66c3a3ab40f238cd980ffc0034d31f7eb`.

| Raw line | Retained exchange |
| --- | --- |
| 1175 | AIR → pi-junie `_session/goal`, action `clear` |
| 1176 | pi-junie → AIR `session_info_update`, both `update._meta.goal` and `update._meta.jetbrains.air.goal` explicitly null |
| 1178 | pi-junie → AIR matching request acknowledgment, result `{}` |

Preparation structurally verifies the request, both null aliases and matching
empty result; normalizes the session ID to `session-1` and request/response ID to
`1`; and selects only those three frames as `{direction,message}` JSONL (with
`sourceLine` inspection metadata). The standard extractor removes the request's
ACP logger `type` artifact. No prompt, objective, project/home path, provider
configuration, auth header/token, completion frame or unrelated output is retained.

```bash
node packages/bridge/scripts/extract-fixture.ts acp-examples/pi-junie-goal-clear/derived/acp-messages.jsonl pi-junie-goal-clear
```

The fixture's single client request is replayed through the real ACP driver and
existing neutral fake goal backend in `test/goal.test.ts`, checking its correlated
acknowledgment and full dual-null notification. Initialization, session creation
and initial goal state are test scaffolding from the earlier Junie fixture, not
new attended evidence. The test awaits the null update rather than requiring it
to be adjacent to or ordered before the acknowledgment; the raw line map above
records the actual observed order. No production behavior was changed. Additional
negative/error/race oracles remain contract-derived, and the original Junie
unknown-cause retraction remains unchanged.

This proves attended explicit clear success for this build; owner-reported
completion has coordinator snapshot verification but is not copied into this
clear-only fixture. It does not prove all setup/edit/cap/child/reopen/disabled
scenarios, repeated clear, Stop-vs-clear during an active tool, or separate native
interactive/headless Pi checks. Those remaining hand checks and owner merge are
not waived by this evidence.

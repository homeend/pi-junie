---
name: implement-spec
description: Use when an approved pi-junie spec has to be implemented, or an implementation has to be continued, e.g. "implement the spec", "start the task", "continue goal mode", "how is the implementation going", or right after the new-feature skill approved a spec. Runs in this chat with sub-agents - a worktree, implementers, the checks, two reviewers on different models at the same time, at most two fix rounds - and ends at the hand test.
---

# Implement a spec

You are the coordinator. Sub-agents write the code and review it; you start them, run the checks, read verdicts
and keep the ledger. The work happens in the spec's own worktree, never in the main checkout.

```
start -> implement (one sub-agent per phase) -> checks -> two reviews at once
           both approve          -> report, hand test
           either asks changes   -> fix (sub-agent) -> checks -> two reviews again   (at most 2 fix rounds)
           still changes, or a reviewer fails twice -> the owner decides
```

How to start a sub-agent in your agent, and which reviewer runs how: `references/sub-agents.md`. Read it once.

## Rules

- You never edit the branch, and you never read the diff or the review reports' findings into this chat beyond
  what step 6 asks for. Sub-agents get paths, not pasted text.
- A reviewer reports and changes nothing. Only an implementer or a fixer edits the branch.
- One implementer or fixer at a time. The two reviewers run at the same time.
- Do not stop to ask whether to go on between steps. Stop only where a step says so.
- After every finished step append one line to the ledger: what was done, the commit, what comes next. A new
  chat continues from the ledger and `scripts/feature status`, not from memory.
- Nothing is pushed, and nothing is merged into `main` without the user's "merge".
- **When you stop and wait for the user, it must look like waiting.** Start that message with
  `Waiting for you:` and the one thing you need. If you keep a to-do list, set every item that is `in_progress`
  back to `pending` first and put what it waits for into its subject: an item is in progress only while a tool
  or a sub-agent is working on it. A list that still shows "running" after your turn ended reads as a hang.
- Before you wait for a sub-agent or a review, say in one line what you wait for and how long it usually takes
  (an implementer or a review: 5 to 15 minutes). Nothing appears on screen during that wait.
- "Is it stuck?" has an answer outside this chat: `scripts/dev.sh agent why` in the main checkout reads the
  session file and says what the session waits for (the user, the model, a tool, a sub-agent) and for how long.

## 1. Where it stands

Run in the main checkout:

```bash
scripts/feature status <spec>
```

- **No worktree, spec approved:** go to step 2.
- **Spec not approved:** stop; the `new-feature` skill approves specs.
- **A worktree exists:** read the ledger (`progress.md` in the folder the status names) and continue at the step
  its last line and the status' "Next:" line give. Do not repeat a step the ledger shows as done.

## 2. Worktree

```bash
scripts/feature start <spec>
```

It makes the worktree (`<repository>.wt/<spec name>`) and the branch from `main`, installs the dependencies and
prints the worktree, the spec's files folder and the reviewers. Call the folder `<files>` below. Every command
from here on runs in the worktree unless it starts with `scripts/feature`, which runs in the main checkout.

## 3. Implement

Read the spec's implementation breakdown (its phases), not the code. One sub-agent per phase, one after
another, each a fresh one; a spec with one phase or none gets one sub-agent for the whole spec. Give each this
prompt and nothing more:

> Read `.agents/skills/implement-spec/references/implementer.md` and follow it. Worktree: `<worktree>`.
> Spec: `<spec path>`. Your part: `<"the whole spec" or the phase's heading>`. Files folder: `<files>`.

Each ends with one status line. `DONE`: write the ledger line and go on. `BLOCKED`: read what it needs; if the
spec or the repository answers it, start a fresh sub-agent with the answer added to the prompt, otherwise stop
and ask the user.

## 4. Checks

```bash
(npm run check && npm test) > <files>/checks.log 2>&1; echo "exit $?"
```

If it fails, do not read the whole log. Start a sub-agent with the fixer prompt of step 6 and "the checks fail,
see `<files>/checks.log`" in place of the reports. Run the checks again. After two failed repairs stop and tell
the user the failing check.

## 5. Two reviews at once

Record the commit under review in the ledger (`git rev-parse --short HEAD`). Then start both reviewers that
`scripts/feature start` printed, at the same time, as `references/sub-agents.md` says. Each writes
`<files>/review-<round>-<reviewer>.md` and ends it with `VERDICT: APPROVED` or `VERDICT: CHANGES`.

When both have ended:

```bash
scripts/feature status <spec>
```

- **A report is missing or has no verdict:** run that reviewer once more. If it fails again, go to step 7 and say
  so; there is no verdict without both reviewers.
- **Both `APPROVED`:** go to step 7.
- **Either `CHANGES`:** step 6, unless the status says the fix rounds are used; then step 7.

## 6. Fix round

At most two. One fresh sub-agent with this prompt and nothing more:

> Read `.agents/skills/implement-spec/references/fixer.md` and follow it. Worktree: `<worktree>`.
> Spec: `<spec path>`. Round: `<n>`. Reports: `<files>/review-<n>-<a>.md`, `<files>/review-<n>-<b>.md`.
> Files folder: `<files>`.

It writes `<files>/fix-reply-<n>.md`; the round counts from that file. Check that it exists. If it does not,
send the fixer back once for it; if it is still missing, stop and tell the user. Then step 4 (checks) and
step 5 (both reviewers again, now round n+1).

## 7. Report and hand over

Read the newest report of each reviewer and `<files>/for-the-owner.md` if it exists. Tell the user, in this
order:

1. Each reviewer's verdict, and every open blocker and major in one line each.
2. What the branch changes in the packages' surface: run `scripts/feature surface <spec>` and show its output
   as it is. This is what the user will see new or gone when they test.
3. What only they can decide or do: the "For the owner" items and every deviation from the spec.
4. The branch, the worktree and the number of fix rounds used.

Then:

- **Both approve:** offer the `air-test-handoff` skill.
- **Not clean:** do not hand over for testing. The user decides: accept the branch as it is, or name what to
  fix. For a fix, write their decisions to `<files>/owner-note.md`, add that path to the fixer prompt, and run
  steps 6, 4 and 5 once more.

## 8. Merge

Only after the hand test, and only when the user says "merge". Before you ask for that word, in the worktree:
merge `main` into the branch if `main` moved, resolve conflicts there (a conflict in `.ai/facts/` is never
resolved by hand: take either side, run `npm run facts`, commit), run the checks of step 4 again. On
"merge", in the main checkout: merge the branch, then `scripts/feature done <spec>`, then remove the worktree
with the command it prints.

The merge does not reach the development agent (`scripts/pi-jbai`): it runs a copy of the repository at a fixed
commit. `scripts/feature done` says so when the copy lacks the merged package changes. End your report with it,
as its own line and not inside a list of details: the feature is on `main`; to use it in `scripts/pi-jbai`, run
`scripts/dev.sh agent update` in the main checkout and start `scripts/pi-jbai` again. Do not run it yourself:
the owner decides when `main` is good enough for the tool they work with.

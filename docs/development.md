# Developing pi-junie with agents

How a feature gets from an idea to `main`, and how to set up the tools for it. Everything runs locally: no issue
tracker, no pull requests, nothing pushed by an agent, and no task runner: a skill drives sub-agents from the
chat. [agentic-process.html](agentic-process.html) has the reasoning behind the first version of the process,
which used Cezar; that part is history.

To only *use* pi-junie in AIR you need none of this: `npm ci` and `bin/pi-air` are enough (see the README).

## Set up once

```bash
scripts/dev.sh setup      # safe to run again; `scripts/dev.sh check` reports without changing anything
```

It installs into git-ignored folders of this checkout:

| What | Where | Version |
| --- | --- | --- |
| Dependencies, including Pi | `node_modules/` | `package-lock.json` |
| Open Mercato skills: spec writing, spec audit, code review, check-and-commit, troubleshooter, brainstorm | `.agents/skills/om-*` | the commit in `skills-lock.json` |
| Your own review skills (`agent-cross-review` and its siblings), if you have them | links to `~/.claude/skills` | yours |
| Links so Claude Code sees the same skills as Pi | `.claude/skills/` | |
| The skills installer | `.dev-tools/` | `scripts/dev-tools/package-lock.json` |
| The development agent: a copy of pi-junie to work with | `.dev-tools/pi-junie/` | a fixed commit; you move it |
| Its Pi folder with its plugins (subagents, todo, plan mode, web access) | `.dev-tools/pi-agent/` | `scripts/dev-tools/pi-plugins.txt` |

Nothing is installed outside the repository, and your normal Pi folder (`~/.pi/agent`) is never read or written;
`air-test` keeps one link in `~/.local/state/pi-junie/`. Needs Node 22.19+, git, jq and curl.
The README's "Developing" section has the steps from an empty
machine.

Every npm package comes at a locked version: the repository's through `package-lock.json`, the tools' through
`scripts/dev-tools/package-lock.json`. Both are installed with `npm ci`, so a new release of some dependency
reaches you only when someone updates a lockfile and commits it.

### The development agent

You work on pi-junie with pi-junie, but not with the copy you are changing. There are three, kept apart:

| | What it is | Where | Changes when |
| --- | --- | --- | --- |
| The development agent | pi-junie's Pi with all its packages and plugins; what `scripts/pi-jbai` runs, interactive and headless (audits, reviews) | `.dev-tools/pi-junie/` and `.dev-tools/pi-agent/` | you run `scripts/dev.sh agent update` |
| The build under test | the worktree of the feature being tried in AIR (`pi-junie-dev` entry) | a task worktree | `scripts/dev.sh air-test <worktree>`, or `win-test` for AIR on Windows |
| Your installed agent | what you use in AIR every day (`pi-junie` entry) and your normal Pi | wherever you installed it; `~/.pi/agent` | you update it |

The development agent loads Pi and pi-junie's own packages (`packages/*`) from its copy of the repository, and
third-party plugins from its own Pi folder, at the versions in `scripts/dev-tools/pi-plugins.txt`. A change on
`main` or in a worktree does not reach it, so a broken change cannot break the tool you fix it with. After a
feature is merged and you trust it, `scripts/dev.sh agent update` moves the copy to the current `main` (or to a
commit you name), and from then on you work with the new feature. Until then a merged command or tool is
missing in `scripts/pi-jbai`; it says so on start when `main` has package changes its copy lacks, and so does
`scripts/feature done`. Every interactive session of the development agent gets `scripts/dev-tools/session-rules.md` in its system
prompt: how to keep the to-do list true and how to say that it waits for you. It is read from the main checkout
when the session starts, so a change to it reaches new sessions only.
`scripts/dev.sh agent why` answers "is it stuck?": it reads the newest session file of the development agent
and prints what the session waits for (you, the model, a tool or a sub-agent), for how long, the open to-do
items, where the session's time went and its errors; give it a session id for another session.
`scripts/dev.sh agent` shows where it stands
and prints an AIR entry (`pi-junie-stable`) for using the same agent in AIR. `scripts/pi-jbai --bare` is plain Pi
with only the JetBrains AI provider, for when the development agent itself is broken.

**JetBrains AI key for headless Pi** (spec audits, branch reviews). Put a Junie API key from
<https://junie.jetbrains.com/cli> into a file outside the repository:

```bash
mkdir -p ~/.config/pi-junie
printf 'JUNIE_API_KEY=%s\n' '<key>' > ~/.config/pi-junie/env && chmod 600 ~/.config/pi-junie/env
```

**AIR entry for builds under test**, once, in `~/.jetbrains/acp.json` next to `pi-junie`. `scripts/dev.sh air-test`
prints the exact line for your machine. An agent adds it for you when you ask it to, or when you ask it to set
up the test environment (the `air-test-handoff` skill): it says so first, keeps `acp.json.bak` and touches only
this one entry:

```json
"pi-junie-dev": { "command": "<home>/.local/state/pi-junie/under-test/bin/pi-air", "args": [], "env": {} }
```

## One feature, start to finish

What you type, what the agent does, and what you read, in order. The sections after this one explain the parts.

### Before the session

Everything here is in the main checkout, on `main`.

1. **The checkout is healthy:** `npm run check` passes. If it reports modules it cannot find
   (`Cannot find module 'pi-junie-…'`), a merge added a package after your last install: run `npm ci`.
2. **The development agent is current,** when you work in Pi: `scripts/dev.sh agent` shows how far its copy is
   behind `main`. `scripts/dev.sh agent update` moves it. This is needed only after a merge that changed package
   code; a merge of skills, docs or scripts needs nothing, because those are read from the main checkout.
3. **A new session.** `AGENTS.md` and the session rules are read when a session starts, so a session that was
   open during a merge still has the old ones.

Nothing has to be generated first. The package facts (`.ai/facts/`) are committed, and `npm run check` fails
when they do not match the code.

### The session

Start the `new-feature` skill:

- Claude Code: `/new-feature <what you want>`
- Pi: `scripts/pi-jbai` (the development agent), then `/skill:new-feature <what you want>`

The model you chose in that agent writes the spec. Without text, the skill lists the specs in `.ai/specs/` and asks
whether to continue one or start something new.

| # | Step | You | The agent |
| --- | --- | --- | --- |
| 1 | Start | Call the skill | Reads `AGENTS.md`, the facts index and the sheets of the packages involved, then the code. Lists the requirements, checks what existing Pi plugins cover of them, names the type of change and reads that type's checklist |
| 2 | Questions | Choose the option and answer the questions, in one message | Shows the surface table and the reuse decision, and asks what the repository cannot answer. Then writes `.ai/specs/<date>-<title>.md`, with a "Surface changes" section: the commands, tools, saved entries and variables the feature adds or removes |
| 3 | Audit | Answer what the reviewer leaves to you | Up to three audits by a model from another family (`.ai/review-matrix`), which also checks the spec's claims about what exists against the facts. After each, it asks you the findings only you can settle and revises the spec |
| 4 | Approve | Say start, change something, or stop | Shows the spec, the last verdict and the open questions |
| 5 | Implement, check, review | Nothing, unless a sub-agent is blocked. `scripts/dev.sh agent why` tells you what a quiet session waits for | Commits the spec on `main`, then the `implement-spec` skill: a worktree, one implementer sub-agent per phase of the spec, each running `npm run facts` and committing the facts with its code. Then `npm run check` and `npm test`. Then Opus and Sol review at the same time, each holding the facts diff against the spec, and each ends with a verdict; "changes" from either sends both reports to a fixer sub-agent, for at most two rounds |
| 6 | Report | Read the verdicts, the open findings, the "For the owner" items and the surface diff. Every line of that diff should be something you asked for | Shows them, with the output of `scripts/feature surface <spec>`, and offers the hand test |
| 7 | Test by hand | Try it in a new chat with `pi-junie-dev`, and in plain Pi when the spec has a "Check in plain Pi" section. The steps cover everything the surface diff lists | `scripts/dev.sh air-test <worktree>` points the test entry at the worktree (`win-test` copies it to Windows when AIR runs there); `scripts/dev.sh cli-test <worktree>` runs it in plain Pi |
| 8 | Merge | Say "merge" | The branch is synced with `main` in its worktree, the checks are rerun, then merged; `scripts/feature done <spec>` marks the spec implemented, which lets a spec that depends on it be approved |
| 9 | After the merge | When the feature changed package code and you want it in the development agent: `scripts/dev.sh agent update`, then start `scripts/pi-jbai` again | Tells you so; it does not run the update itself |

A session can end at any step. The spec's `Status:` line and the files in `.ai/runs/<spec name>/` hold the state:
call the skill without text in a new chat to continue a draft, or `implement-spec <spec>` to continue an
implementation.

### Commands you may run yourself

| Command | What it tells you |
| --- | --- |
| `scripts/feature list` | the specs and where each one stands |
| `scripts/feature status <spec>` | its worktree, review round, verdicts and the next step |
| `scripts/feature surface <spec>` | what its branch adds to or removes from the packages' surface |
| `scripts/dev.sh agent why` | what the newest session of the development agent waits for, and for how long |
| `scripts/dev.sh agent` | how far the development agent's copy is behind `main` |

### Variations

**Many features at once.** Point the skill at a document that lists features, for example
`/skill:new-feature docs/acp-air-communication.md`. It lists the document's features against
`docs/air-pi-feature-map.md`, you pick the rows, and a fresh sub-agent drafts a spec for each (two at a time; you can ask for up to 8). Those drafts ask
you nothing and are not audited; their questions wait under "Open questions". Each draft then goes through the
table above one at a time: call the skill without text and pick it.

**Reuse, alter or build.** Before a feature gets its type, the skill finds out what already exists
(`.agents/skills/new-feature/references/reuse-decision.md`). It writes the feature as numbered requirements,
looks at what Pi core and AIR already do, then for candidate plugins in the feature map and on npm, and has
`plugin-check` read each candidate's source: one row per requirement, covered (with file and line) or a gap. For
the gaps it walks the options from smallest to largest: Pi core or AIR already does it, the plugin's settings, adopt it and let the bridge convert, an add-on package beside it, a change
upstream, a local copy that we alter, our own plugin modelled on it, or build nothing. Each option gets its pros
and cons and what we would own afterwards. A fresh sub-agent attacks the recommendation, and you choose. The
method is taken from Open Mercato's `om-gap-analysis`, `om-eject-and-customize` and `om-brainstorm`.

**Surfaces.** pi-junie runs in plain Pi (interactive and headless) and in AIR, each with its own UI, saved state
and hand test. Before the reuse decision the skill writes a table of the surfaces the feature must work in
(`.agents/skills/new-feature/references/surfaces.md`). When the parts for two surfaces need different types, there
are two specs, plugin first, sharing one requirements list; the second says `Depends on:` and is approved after the
first is merged. A feature that asks the user for a key also follows `references/credentials.md`.

The check is repeated at every stage, as Open Mercato repeats its cross-module check: the `AGENTS.md` task router
sends every agent to these files; the audit (`.ai/skills/om-pre-implement-spec/SKILL.md`) works out the surfaces
from the requirements and blocks a spec that lacks one, is not split, shares state silently or mishandles a key;
the code reviews (`.ai/skills/om-code-review/SKILL.md`) compare the packages a diff touches with the spec's
surface table; `packages/bridge/test/architecture.test.ts` keeps the other packages from importing the bridge.

The four types of change and what each requires are in `.agents/skills/new-feature/references/`: a bridge change,
an adopted Pi plugin, an own plugin package, and a copied package (a change to one of our copies, or a new local
copy of a third-party plugin, recorded with its version and checksum and committed unchanged before our changes).

### The helper script

The skills call `scripts/feature` for the parts that are the same every time. You can run it yourself:

```bash
scripts/feature list                          # the specs and where each one stands
scripts/feature audit <spec> --writer <id>    # one audit by a model from another family than <id>
scripts/feature approve <spec>                # mark it approved and commit it on main
scripts/feature start <spec>                  # make its worktree and branch, or show the existing one
scripts/feature review <spec> --model <id>    # one branch review by headless Pi, with a verdict
scripts/feature status <spec>                 # worktree, review round, verdicts, next step
scripts/feature surface <spec>                # what its branch changes in the packages' surface (see Package facts)
scripts/feature reject <spec>                 # mark it rejected; the file stays
scripts/feature done <spec>                   # after the merge: mark it implemented, commit that on main
```

`<spec>` is a path, a file name, or the number from the list. A spec's state is its `Status:` line: draft,
approved, implemented or rejected. A spec with `Depends on: <spec path>` under that line is refused by `approve`
until the named spec is implemented; `list` shows the link.

### Implementation: the implement-spec skill

Step 5 runs in the chat, with sub-agents. `new-feature` goes on to it after the approval; to start or continue
it yourself, in the main checkout:

- Claude Code: `/implement-spec <spec>`
- Pi: `scripts/pi-jbai`, then `/skill:implement-spec <spec>`

The agent of that chat is the coordinator. It edits nothing and reads no diff; it starts sub-agents, runs the
checks and reads verdicts:

1. `scripts/feature start <spec>` makes the worktree `<repository>.wt/<spec name>` on a branch from `main`.
2. One implementer sub-agent per phase of the spec, one after another, each a fresh one.
3. `npm run check && npm test` in the worktree. A failure goes to a fixer sub-agent, twice at most.
4. Two reviewers at the same time, each on its own, each ending with `VERDICT: APPROVED` or `VERDICT: CHANGES`.
   A blocker, or a major the spec does not waive, is "changes". The reviewers are Opus and Sol
   (`PI_REVIEW_MODELS`). A reviewer the chat's sub-agent tool can run is a sub-agent; the other is headless Pi
   (`scripts/feature review`). In Claude Code that means Opus as a sub-agent and Sol through Pi; in Pi both are
   sub-agents.
5. If either says "changes": a fixer sub-agent gets both reports, fixes, writes a reply per finding, then the
   checks and both reviews run again. After two such rounds, or when a reviewer fails twice, the skill stops
   and you decide: accept the branch as it is, or name what to fix.
6. It reports the verdicts, the open findings and the "For the owner" items (a recording from AIR, an open
   decision, a deviation from the spec), then offers the hand test.

Everything is a file in `.ai/runs/<spec name>/` of the main checkout: `progress.md` (the ledger, one line per
finished step), `review-<round>-<reviewer>.md`, `fix-reply-<round>.md`, `for-the-owner.md`, `checks.log`. A new
chat continues from the ledger and `scripts/feature status <spec>`; nothing has to keep running in between.

The prompts of the sub-agents are in `.agents/skills/implement-spec/references/`. The shape is taken from
Superpowers' `subagent-driven-development` (a coordinator that only dispatches, fresh sub-agents, a ledger that
survives a new chat) and from Open Mercato's review council (both reviewers on the same commit, no verdict
unless both report).

### Test by hand

```bash
scripts/dev.sh air-test <worktree>              # AIR on this machine: the pi-junie-dev entry runs this worktree
scripts/dev.sh win-test <worktree> [name]       # repository in WSL, AIR on Windows: copy the commit to Windows
scripts/dev.sh cli-test <worktree> [-- pi args] # plain Pi: this worktree's Pi and packages
```

In AIR one build is under test at a time; a chat that is already open keeps the old build, so start a new one.
`cli-test` uses a Pi folder inside the worktree (`.pi-dev/cli-agent`, git-ignored), so your `~/.pi/agent` is
neither read nor changed; delete that folder to start clean. The JetBrains AI key comes from the same env file as
the development agent's.

A branch is tried only on the surfaces its spec names. A plugin package alone is not in AIR: the bridge has to
list it and switch its tools on (`.agents/skills/new-feature/references/own-plugin.md`, item 6). When that is a
second spec, the first one says "After this spec: … nothing to try in AIR", and its hand test is `cli-test` only.

### Repository in WSL, AIR on Windows

The worktrees and all `scripts/` commands live in WSL. An IDE on Windows starts agents as Windows
processes, so it cannot run a WSL worktree: paths, node and the modules are different.

| What | Where | How |
| --- | --- | --- |
| A spec's build | `<repository>.wt/<spec name>` in WSL, next to the checkout | `scripts/feature status <spec>` shows it; `git worktree list` shows the folder |
| Try it in plain Pi | WSL | `scripts/dev.sh cli-test <worktree>` |
| Try it in AIR | a copy on Windows, `%LOCALAPPDATA%\pi-junie-dev` | `scripts/dev.sh win-test <worktree>` |

`win-test` copies the worktree's last commit (`git archive`: no uncommitted change, no git-ignored file), runs
`npm ci` with Windows npm, writes `WINDOWS-SOURCE.txt` (branch, commit, time) and prints the entry for
`%USERPROFILE%\.jetbrains\acp.json`. The folder it replaces is kept as `pi-junie-dev.previous`. A second
argument names another folder, for example `scripts/dev.sh win-test . pi-junie` to refresh the copy your everyday
`pi-junie` entry runs, from `main`.

After every `win-test`:

1. Restart the agent's process. AIR keeps one bridge process per agent entry and reuses it for new chats, so a
   new chat alone still runs the old code. Restarting the IDE does it.
2. Check the log from WSL before testing; the command prints this line with your paths:
   `grep -v ':wire ' <copy>/.pi-dev/pi-air.log | grep -E 'starting pid=| plugin ' | tail`.
   The last `starting pid=` line must be later than the copy, and each plugin the feature needs has a
   `plugin <name> … built in` line.
3. Start a new chat with `pi-junie-dev`. Skills are in the command list as `$<name>`; they come from the open
   project and from `%USERPROFILE%\.agents\skills`, not from the copy.

Not checked: an agent entry that starts the WSL build through `wsl.exe`. AIR would send Windows paths to a Linux
process.

## Package facts

`.ai/facts/` holds what the models would otherwise guess or search for: per package, the commands, tools and
providers it registers in Pi, the Pi events it listens to, the entries it saves in the session file, the
environment variables it reads, its import paths and exports, the lists the code declares as data (AIR's
capability rules, the plugin and tool names the bridge knows), and one line per file. `README.md` there is the
index, with a table of where every name lives; `packages.json` has the same facts for scripts.

`scripts/dev-tools/package-facts.mjs` writes it from the source with the TypeScript compiler; no model is
involved and nothing is written by hand. What it cannot resolve to a name (a provider id that is computed at run
time, a setting whose environment variable comes from a table) is listed under "Not resolved" in the sheet. So
a listed name is taken, and a name that is not listed still has to be searched for before it is called free.
The launcher `bin/pi-air` is a shell script: the index lists it with the variables it reads.

| Command | What it does |
| --- | --- |
| `npm run facts` | writes `.ai/facts/` again; commit it with the change that caused it |
| `npm run check` | runs `npm run facts:check` first and fails when the facts no longer match the code |
| `npm run facts:diff -- <commit>` | what changed in the packages' surface since that commit; writes nothing |
| `scripts/feature surface <spec>` | the same for a spec's branch, against the commit it started from |

Where the process uses it:

- **Spec** (`new-feature`): the writer reads the index and the sheets before the code, checks that a new name
  is free, and gives the spec a "Surface changes" section. The auditing model is told to check the spec's claims
  about what exists against the sheets.
- **Implementation** (`implement-spec`): the implementer reads the sheets of the packages it touches, runs
  `npm run facts` and reads the diff: every changed line must be something the spec asks for.
- **Review:** each reviewer runs `npm run facts:diff` and holds every line against the spec; a surface change
  the spec does not ask for is a finding, and stale facts fail the checks.
- **Report and hand test:** the coordinator shows `scripts/feature surface` to the owner, and the test steps
  cover every command, tool and capability it lists.

The idea is Open Mercato's generated module fact sheets (their `module-facts.ts`): facts extracted from the
syntax tree, only the contract surface, regenerated instead of maintained. Not copied from them: their sheets
are built when the framework is published and can lag behind an upgraded app; ours are committed with the code
and checked on every `npm run check`.

## What lives where

| Path | What | Tracked |
| --- | --- | --- |
| `AGENTS.md` | Rules every agent reads | yes |
| `.ai/specs/` | One spec per feature | yes |
| `.ai/agentic.config.json`, `.ai/trackers/local.md` | Config for the Open Mercato skills: the checks to run, and "there is no tracker" | yes |
| `.ai/skills/<skill>/SKILL.md` | This repository's additions to an upstream skill (spec writing, spec audit, code review) | yes |
| `.agents/skills/new-feature`, `implement-spec`, `plugin-check`, `air-test-handoff` | This repository's own skills | yes |
| `skills-lock.json` | Which upstream skills, at which commit | yes |
| `scripts/feature`, `.ai/review-matrix` | Helper of the `new-feature` and `implement-spec` skills (audit, approve, worktree, review, status); which model audits which | yes |
| `scripts/dev.sh`, `scripts/pi-jbai` | Setup and the commands above; the development agent | yes |
| `.ai/facts/` | Package facts, generated from the code by `npm run facts`: one sheet per package, an index, and `packages.json` | yes |
| `scripts/dev-tools/` | Version of the skills installer, with its lockfile; the development agent's plugin list | yes |
| `.ai/runs/<spec name>/` | Per spec, in the main checkout: audits and replies, the ledger, review reports, fix replies | no |
| `.ai/reviews/` | Reports of `scripts/dev.sh audit` | no |
| `<repository>.wt/<spec name>/` | A spec's worktree, outside the checkout | no |
| `.agents/skills/om-*`, `.claude/skills/`, `.dev-tools/` | Installed by `scripts/dev.sh setup` | no |

## Updating the tools

- **Upstream skills:** `DO_NOT_TRACK=1 .dev-tools/node_modules/.bin/skills update -p`, and review the diff of `skills-lock.json`.
- **The development agent:** `scripts/dev.sh agent update` for the code; for a plugin, change its version in
  `scripts/dev-tools/pi-plugins.txt` and run `scripts/dev.sh setup`.
- **The skills installer:** change the version in `scripts/dev-tools/package.json`, run
  `npm install --package-lock-only` in that folder, review the diff of its `package-lock.json`, commit both, then
  run `scripts/dev.sh setup`.

## Not tried yet

The Cezar-based version of step 5 was replaced on 27 November 2026. What was run of the new one, in a throwaway
copy of the repository with a three-line test spec:

- `scripts/feature approve`, `start` (worktree, branch, dependencies), `list` and `status`.
- One review round on a branch with a planted fault, both reviewers at the same time from Claude Code: Opus as a
  sub-agent writing its report file, Sol through `scripts/feature review` (headless Pi). Both found the fault,
  both reports ended with a verdict that `status` read, and the worktree was left unchanged.
- One implementer sub-agent and one fixer sub-agent from Claude Code, each started with the skill's prompt and
  nothing more: each committed in the worktree and ended with the one status line; the fixer worked from two
  review reports written by hand and wrote its reply file, after which `status` moved to round 2.
- `status` for every outcome of a round (both approve, changes, a missing report, a report without a verdict,
  two fix rounds used), with report files written by hand.
- `npm run check` and `npm test` on the branch that removed Cezar.

Not tried:

- The `implement-spec` skill end to end on a real spec, in the real `<repository>.wt/` folder: several phases,
  a fix round from real reviews, and continuing in a new chat from the ledger.
- The skill in Pi. That the `@tintinweb/pi-subagents` plugin takes a model per sub-agent and runs two at once
  is from its README, not from a run.
- A review that reaches the 30-minute limit.
- `scripts/dev.sh setup` on a fresh clone after Cezar left the tools' lockfile.

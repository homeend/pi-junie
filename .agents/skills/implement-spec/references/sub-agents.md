# Starting sub-agents

The skill says "start a sub-agent". What that is depends on the agent you run in.

| | Claude Code | Pi (the development agent, `scripts/pi-jbai`) |
| --- | --- | --- |
| Tool | `Agent`, `subagent_type: general-purpose` | `Agent` of the `@tintinweb/pi-subagents` plugin |
| Model | `model`: a Claude model only | `model`: `provider/modelId`, any model Pi lists |
| Runs | in the background; you are told when it ends | in the background; `get_subagent_result` with `wait: true` |

Always name the model. If your agent has no sub-agent tool, say so and stop: this skill does not implement in
the coordinator's own session.

## Implementers and fixers

The model of this chat, unless the user named another. One at a time. Its last message is one status line; do
not ask it for more.

## Reviewers

The two reviewers are the ones `scripts/feature start` and `status` print (default: `opus` and `sol`, set by
`PI_REVIEW_MODELS`). Start both in the same message, so they run at the same time. For each one:

- **Your sub-agent tool can run its model** (Claude Code: `opus`; Pi: both): a sub-agent on that model with this
  prompt and nothing more:

  > Read `.agents/skills/implement-spec/references/reviewer.md` and follow it. Worktree: `<worktree>`.
  > Spec: `<spec path>`. Base commit: `<base>`. Round: `<n>`. Files folder: `<files>`.
  > Write the report to `<files>/review-<n>-<reviewer>.md`.

- **It cannot** (Claude Code: `sol`): headless Pi is the sub-agent. In the main checkout, as a background
  command, because it can take 30 minutes:

  ```bash
  scripts/feature review <spec> --model <model id>
  ```

  It gives the reviewer the same guide and saves its answer as the same report file.

A reviewer must not see the other one's report of the same round. The headless reviewer cannot write files; a
sub-agent reviewer is told to write only its report. After both end, `git status` in the worktree must be
clean; if it is not, say so in step 7.

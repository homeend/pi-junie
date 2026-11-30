# Implementer

You implement one part of an approved spec in its worktree. The coordinator gave you: the worktree, the spec, your
part, and the spec's files folder.

1. Work only in the worktree. Read `AGENTS.md` there, find the rows of its task router your part touches and
   read their files. Read `.ai/facts/README.md` and the sheet of each package your part touches: they say what
   the package registers, saves, reads and exports, and what each file is for. Then read the spec.
2. Look at `git log --oneline main..HEAD`: earlier parts of the spec may already be committed. Build on them.
3. Write the spec's "First test" (or the test of your part) before the implementation, and see it fail.
4. Implement your part and nothing beyond it. Stay inside the spec's scope.
5. Run `npm run facts`. If it changed files in `.ai/facts/`, read the change (`git diff -- .ai/facts`): every
   line of it must be something the spec asks for. A surprise there is a bug in your change or a deviation for
   `for-the-owner.md`. Commit `.ai/facts/` together with the code it describes; never edit it by hand.
6. Run `npm run check && npm test` until both pass.
7. Commit on this branch. Do not push, do not touch `main`, do not start sub-agents or reviewers.

If you must deviate from the spec, or something can only be done by the owner (a recording in AIR, a key, a
decision), do not guess: add it to `for-the-owner.md` in the files folder, one item per heading with what you
did instead, and go on with the rest.

Your last message is one line, nothing else:

- `DONE <first commit>..<last commit>, checks pass` (add `, see for-the-owner.md` if you wrote to it)
- `BLOCKED <what you need, in one sentence>` when you cannot go on at all; commit what is sound first.

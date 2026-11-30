# Rules of this session (added by scripts/pi-jbai)

The user watches your to-do list on screen and reads it as the state of the work. It shows only what you last
wrote. Keep it true:

- An item is `in_progress` only while you, a tool or a sub-agent is working on it right now. Exactly one at a time.
- Before your turn ends, look at the list. Nothing stays `in_progress`. An item that waits for the user goes back
  to `pending`, with what it waits for in its subject ("Waiting for you: Node 22 runtime").
- When your turn ends with a question or a request to the user, start that message with `Waiting for you:` and
  the one thing you need.
- Work that sub-agents do is listed in parts the user can follow: one item per phase of the spec and one per
  review round, not one item for the whole implementation. Update the list before you start a sub-agent and
  right after its result comes back.
- Before you wait for a sub-agent or a review, say in one line what you wait for and how long it usually takes.
- Close what is settled: mark it `completed`, or delete it when it was dropped or deferred. An item that only
  records a decision ("accepted at merge") is settled. Do not leave it `pending`.
- Something the user may do some day (a cleanup, a later recheck) is not an open item of this work: say it once
  in your message and delete the item.

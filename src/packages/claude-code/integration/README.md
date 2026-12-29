# `src/packages/claude-code/integration/`: the hidden page

**How a call goes.** The version and the login of the program are read (`login.ts`, two fixed commands, no model call). A conversation is held in a running program (`session-manager.ts`): it is told the instructions and
the name of this package's tool server in `initialize`, the model and effort in `apply_flag_settings`, which `get_settings` confirms, and it reaches the caller's tools by `mcp_message` requests on its own lines
(`wire.ts`). No file is written, nothing listens on a port, and the command line is one fixed list (`declaration.ts`).
(`wire.ts`). No file is written, nothing listens on a port, and the command line is one fixed list (`declaration.ts`). A conversation is kept under the space the browser keeps for the site, so a Clear of the
site's data starts a new program, and the programs of a retired space or site are ended (`onForget`). One caller is answered in all but one of the sessions at most, so another is still answered.
| File | Job |
|---|---|
| `declaration.ts`, `pages.ts`, `host.ts` | The declaration with the program and its commands, the two documents, and the script of the hidden page |
| `session.ts`, `session-manager.ts`, `wire.ts`, `event-queue.ts` | One running program, the few that stay open, and the line protocol |
| `claude-segment.ts`, `cli-events.ts`, `message-tally.ts`, `conversation.ts`, `failure-classes.ts` | The program's lines into the items, usage and stop of `LLM_0_1`; what a turn and a transcript are; which kind a failure is |
| `login.ts`, `detect.ts`, `model-list.ts` | The checks, asking which models the program offers (read as untrusted input), and the list kept: the one the program gave last stands, in storage, while the program is signed out, slow or not there, so a call for one of its models still comes here and is ended with `limit`, and is not passed to a provider that bills. A program that never gave a list and fails its check lists nothing, so the rows below are told it was passed over; a usable one that gave none lists the three aliases |
| `provider.ts`, `settings.ts`, `report.ts`, `channel.ts` | What answers the code, the person's choices and the kept list, the facts of a bug report and the channel to the package's page |

**Every number is *provisional*.** The version floor is the version whose flags and events were measured; the bounds on sessions, idle time, waiting and size are not measured on each system. A live run of the real program
on Windows and macOS settles them.

**Tied to Electron?** No. Plain TypeScript for a Chromium page, run under vitest over a stand-in for `native`; `host.ts` alone touches `window`. Durable.

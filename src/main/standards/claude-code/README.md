# `src/main/standards/claude-code/`: the person's own Claude Code as a provider of `LLM_0_1`

**What lives here.** One built-in connection that runs the Claude Code the person already installed and signed in, as a `CodeProvider` of `LLM_0_1` that
ends in the same router, record and health as the connections of [`../model-providers/`](../model-providers/README.md). Orivon never reads, copies or
stores the program's credentials: it asks the program who is signed in, and starts it with fixed flags, an allowed environment and a loopback bridge that
offers the caller's tools. The program is the only one this process starts on a computer, and only this one.

| File | What it is |
|---|---|
| `limits.ts` | the names and bounds (version floor, session count and idle time, kill grace, timeouts, size caps), the fixed id, the models |
| `executable-format.ts` | whether a file's first bytes are a native program of this system's kind (ELF, Mach-O, PE), never its extension |
| `program-finder.ts` | the places the program is looked for, the header, owner and version checks, and each refusal in words |
| `login-check.ts`, `managed-policy.ts`, `preflight.ts` | the login must be the person's own plan with no API key behind it; a managed policy of the computer is refused; the three in the order they are asked |
| `child-env.ts`, `launch-args.ts` | the environment as an allowlist of names, and the command line as one fixed list |
| `run-program.ts`, `process-kill.ts` | the only place a process is started (no shell, no inherited environment), and how it and everything it started are ended on each system |
| `mcp-bridge.ts` | the loopback server of the program's tools: a bearer token, no `Origin`, no other host name, a body bound, five methods; a reply holds the text of the caller's result and its pictures |
| `cli-events.ts`, `event-queue.ts`, `claude-segment.ts` | the program's stream-json lines into the items, usage and stop of `LLM_0_1`, and its failures into the failure kinds |
| `conversation.ts` | the signatures that say whether a call continues a session or needs a new one (a picture is told by its bytes), the transcript a new one is started with, and the one place a turn is written to the program, with its pictures |
| `claude-session.ts`, `session-manager.ts` | one process with its bridge and private folder, and the bound sessions: lease, finish, idle sweep, end all |
| `claude-provider.ts` | `createClaudeProvider`: the `CodeProvider`, its cancel, its deadline, its health (a spent plan rests) and its record |
| `claude-code-service.ts`, `connection-flag.ts` | connecting (every check passes first), the kept flag, disconnecting, the row's condition and the reading a bug report states |

The wiring that is tied to Electron is [`../install-claude-code.ts`](../install-claude-code.ts) and the test seam [`../../dev/dev-claude-code.ts`](../../dev/dev-claude-code.ts), nothing else.

**Tied to Electron?** No file here. A test hands each file a program of its own (`test/integrations/claude-code-fixture.mjs`, a native program that speaks what the real
one was recorded speaking), a folder and fakes. The real program is never started by a test; a live check is a practice test.

**What it depends on.** [`../model-providers/`](../model-providers/README.md) (the failure kinds, the record, the health, the item and request shapes),
[`../standard-router.ts`](../standard-router.ts), [`../../../broker/errors.ts`](../../../broker/errors.ts),
[`../../../broker/adapters/atomic-write.ts`](../../../broker/adapters/atomic-write.ts) and [`../../../integrations/registry-edit.ts`](../../../integrations/registry-edit.ts) (the row type).

**What it must never import.** `electron`; a file that starts a process outside `run-program.ts`; a network client. The one server here is the bridge, on `127.0.0.1`,
and it is listed in [`docs/architecture/egress.md`](../../../../docs/architecture/egress.md). Nothing here reads a credential of the program, keeps a path of the person's, or writes what was asked or answered.

**Owner stream.** `broker`.

## Design notes

**No MCP library; five methods by hand.** The bridge answers `initialize`, `ping`, `tools/list`, `tools/call` and the notification the program sends after `initialize`, in JSON replies only. The official SDK
was weighed (all JavaScript, so Rule 8 allows it) and left out: its server brings an HTTP framework and a token library for streams and sign-in flows this bridge never offers, and the security
properties that matter here (bearer token compared in constant time, `Origin` refused, one allowed host name, a size bound, the loopback address alone) are the bridge's own and are tested in
`tests/mcp-bridge.test.ts`. Revisit when the program needs a method these five do not cover.

**The program waits inside its own tool call.** A call of a tool of the bridge is not answered until the caller's next `respond` carries its result. The program's loop is blocked in that call, so the
turn that carried it ends with a `toolCall` item and the stop `tool`, and the process stays. Several calls the program makes in one breath are gathered for `TOOL_BATCH_MS` (or until each tool the
message asked for has been called). A call that does not continue the session (`conversation.ts`) ends it and starts another from a transcript; it never answers a call with a different result.

**The bridge's token and the caller's instructions are in files, not in the command line.** The command line of a process is readable by every user of a computer; the two files are in a folder of the session's
own (0700), mode 0600, and go with the session. `--system-prompt-file` names the instructions. The installed program's help names that option in the text of `--bare` and does not list it among its own options, so
that a session answers under a file prompt is *provisional* until a live check (practice test) says; a program that did not know the option would stop at its start and be reported as a failed program, never run with
the instructions elsewhere. `MAX_INSTRUCTIONS_CHARS` is this provider's own bound, the same on every system.

**No slash command reaches the program.** A turn the program reads that begins with a slash is one of its own commands: `/config` rewrites the person's own settings, and what a command prints comes back as the
answer. Three layers keep a caller's text words. `--disable-slash-commands` is one of the fixed flags. `userLine`, the only place a turn is written to the program, puts `User: ` before a turn whose first character
past white space and invisible characters is a slash, on the first turn and on every continued one; it needs no knowledge of what the flag does. A first event that lists any `slash_commands` or `skills` ends the
session as `rejected`. The first turn is written before the first event is read, because the program prints its first event only after it has read a turn: the check of the first event is the backstop for a program
that ignores the flag, after the fact, and the flag and the framing are the fix. A reading of the connection counts each refused session by a fixed word (`sessionsRefused`: `slash-commands-listed`, `not-yours`,
`writable-by-others` and the others), never a path or a word the program printed.

**The program must be the person's own.** The finder runs a file only when it, and every folder above it, belongs to the person or to root; the file is not writable by its group or anyone, and no folder is writable
by anyone unless it is sticky. A folder writable by its group passes: Homebrew's folders are group-writable by the administrators, and refusing them would refuse an ordinary install. The judgement is made on the
file a link leads to and the program is started by the path it ended on, so a file replaced between the two is not noticed. Only the candidate a test build is told to use (`ownersUnchecked`) skips who owns the file and its folders, because the runtime that stands in for the program is wherever the test runner's is; its mode is still judged. On Windows no owner and no access list is checked: Node reports neither, and reading
them takes a native module, which Rule 8 keeps out of this repository's dependencies. The file is judged by its header, and a folder of `Path` that other users of the computer can write to is not noticed there.

**A login that cannot be named is refused.** The plan names pass (Pro, Max, Ultra) and a value the check does not know is refused rather than allowed, because letting an unknown plan through would be the
failure the check exists to stop. A managed policy of the computer (files, folders, the macOS managed preferences, the Windows registry) is refused for the same reason: the person's own plan is not the one
the policy controls.

**The models are asked for by alias and are stated as reading pictures.** The program offers `sonnet`, `opus` and `haiku`; which version an alias means is the program's. It has no flag that caps an answer (the read cuts one, below), and the stated
output limit is the program's own. Pictures are stated as read because the program, started with this provider's flags, named the colour of a picture it was given each of the two ways below (*provisional* on each system until a live run says the same there).

**A picture reaches the program in a user's turn and in a tool's result, each in the form the program takes.** A user's turn that holds a picture is written as the content blocks the program's stream-json input takes: a text block, then a base64 `image` block (`source.media_type`, `source.data`) for each picture, in the order the parts were written, and no block is empty text, which the service refuses; every text block still passes `asPlainText`, so a block that begins with a slash is framed as a turn is. The result of a tool call goes back in the reply to the program's `tools/call` as the text of the result and then one MCP `image` item (`data` in base64, `mimeType`) for each of its pictures, in order, and the program hands them to the model; a result of pictures alone has no text item. The bridge's body bound limits what the program sends to it and is not changed: a reply holds the pictures of one request, at most `USE_LIMITS.callPayloadBytes` (1 MiB) in all, about 1.4 MiB written in base64, and the program prints a result twice on one line of its output (as the content of the tool's turn and as its own copy), about 2.8 million bytes against the 8 MiB of `MAX_LINE_BYTES`; `tests/mcp-bridge.test.ts` holds both. A picture is part of its message's signature (its kind and a digest of its bytes), so a call whose earlier message holds another picture is not the conversation the session has and starts again. A session that starts again from a transcript cannot carry a picture of an earlier message: the transcript names each one it leaves out (its kind and size) in words, and gives the pictures of the last message as pictures, a user's after what it asks and a tool's after the transcript, which says they are attached. The router counts a picture at 50,000 tokens when nothing reports the call's use (`../model-providers/README.md`), and the program reports what it really read when it does.

**A call reports what its own messages used, read at their end.** The input is every token the model read (fresh, written to the cache and read from it, the program's own system prompt among them), the output
what it wrote, and both are counted from the `message_delta` of each message: the `assistant` event of the same message carries the count as it was when its first block was written, which is far short of the
end for a message that calls a tool. The turn's `result` is read only when no message was printed, because a turn that calls a tool is read in two calls and its total would be counted in both. A message that has not ended
when its answer does (a tool call reaches the reader before the program prints the count) is recorded at the larger of the count the program last gave for it and the bytes of it seen (`message-tally.ts`), so it
is never counted for less than was written. A grant's daily budget and the call record both read this count (`tests/claude-usage.test.ts`).

**A thought the program does not print is one reasoning item with no text.** In a conversation the browser holds with it, the program streams each answer with a `thinking` block whose every piece has no words and a signature after them (measured with `claude-sonnet-5-5` on 2.1.296: no flag, variable or setting the program has changes it with `-p`; the service omits the thinking, the signature is all that is left). The read of an answer (`claude-segment.ts`) opens a count at each `thinking` or `redacted_thinking` block and, when the block closes with no word streamed in it, yields one `reasoning` item with no text at the block's place: the model thought, and its connection did not share the words. A block that has words gives them as `reasoning` items and no empty one. The signature is never read, so it reaches no item. The item adds no byte, so the output cap, the usage and the record are the same with it or without it. A caller that shows reasoning (the agent that comes with the browser) says a thought was not shared; one that does not reads nothing different.

**The program takes no cap on its output, so the read cuts the answer.** A request's `maxOutputTokens` (else the standard's 8,192, `DEFAULT_OUTPUT_TOKENS`) is the most a call may use and what the budget counts a call at when nothing reports
its use, so a call that wrote more would be counted for less than it used. `readSegment` therefore ends the answer with the stop `length` once its output reaches the cap, and the provider ends the session as a cancel does (a program
cut in the middle of a message cannot be asked anything more). What a message wrote is known when it ends; while it is under way the cut is decided by the bytes streamed, `STREAM_BYTES_PER_TOKEN` to a token (more tokens
than English text takes, so the cut is early rather than late; *provisional*, a live run settles it). The usage a cut answer reports is not that estimate: it holds the input the program read, from the start of
its message, and an output no lower than the bytes seen of the message under way, because a token is at least a byte and a count the router trusts must not fall short of what was written.

**What a call is counted for when nothing reports its use.** The router adds `meterOverhead` to the request's bound and its input: `CLAUDE_METER_OVERHEAD`, the program's own prompt with the short system prompt every start passes
(609 tokens, measured with the prompt inline, *provisional* until a run with the file form; the default prompt, about 3,500, is never used) and what the bridge's listing of the most tools a request may carry (128, the module's bound) weighs beyond the router's count of them. The two are added,
which is more than the larger of them. `tests/claude-usage.test.ts` holds the bound equal to the module's and the figure above what the listing of 128 full tools weighs.

**The call record names one destination.** Orivon cannot see where the program sends its requests, so the record's destination is the constant `CLAUDE_API_ORIGIN`, and who pays is the plan, not a key.

**Every number is *provisional*.** The version floor is the version whose flags and events were measured. `MAX_SESSIONS` (4) and `SESSION_IDLE_MS` (10 minutes) bound the memory of programs left open; a measured
use settles them. `KILL_GRACE_MS` (2 seconds) is how long a polite end is given. `START_TIMEOUT_MS` (60 seconds) covers a program starting on a slow disk.

**A stop kills the process and everything it started.** On Linux and macOS the process leads its own group and the group is signalled (the polite signal, then the hard one after the grace). On Windows the tree is ended
with `taskkill /T /F`. The hard end is scheduled only when the process was still there after the polite one.

**A spent plan rests until the time the Models page names.** When a call finds the plan spent, the connection is `usage-limit` and the page says when Orivon asks again: ten minutes on (`USAGE_PROBE_MS`), since the program states no time at which the limit lifts. Until then a call is answered `usage-limit`, before any item, without looking for the program, reading its login, starting it or sending a request, and the router goes on to the next provider the person allowed. A held call is in the record and the report's counts as `usage-limit`, and it moves neither that time nor the count of failures. Try again now ends the rest, and so does the time; a check of the program that passes clears the condition too. The words of the program that mean a spent plan are read broadly (`cli-events.ts`), so a misread can hold a plan that is not spent for as long as ten minutes.

**A session's key is the key of the caller.** The session a conversation continues in is found by the caller and the conversation id the caller wrote, through `../model-providers/conversation-key.ts`, as the service of a connection is given it. The program is never told the key.

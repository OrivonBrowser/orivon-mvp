# `src/builtin-agent/`: the pages of the AI agent that comes with the browser

**What lives here.** The source of the two pages of the built-in AI agent: a hidden page that keeps the conversations and asks the
person's AI model, and the panel the person types in. The browser bundles each into one script, puts them in a bundle with a
manifest that declares the agent like any site would, pins it when the browser is built, and serves it from the agent's own
session (`../main/builtin-agent/`). The agent is a bundle that runs exactly as an installed agent's does: it asks for `LLM_0_1`
and for the codes its declaration names through `orivon.use`, reaches only what the person allowed, and holds no privilege a third
party's agent lacks. A message is a task: the loop of `pi-agent-core` runs in the hidden page, one `respond` request per step, over
the tools the page is handed (the five of its workspace, [`workspace/`](workspace/), and the two that start a site and build it,
[`build/`](build/); one for each function of a code the person allowed it, `keep_site` that keeps a built folder in the IPFS node, `check_site` that runs one and shows what it came to, and a `plan` tool, [`codes/`](codes/)), within a step limit
and a token limit, and the person can stop it, pause it and add words to it. The files it writes are its own to keep, and the person
can look through them, roll them back and take them out as a folder. A build runs in one worker the page starts for that alone, with
no more network than the page has.

| File | Job |
|---|---|
| `declaration.ts` | The agent's declaration, its origin, its row id and the manifest the bundle carries. Read by the build and by the browser |
| `bounds.ts` | What is kept and how much: the caps in conversations and bytes, the title, which conversations go first, what a task record keeps of a long task, what a full conversation gives up of its task records, and the closed list of ways a failed task ended (`FAILURE_ENDS`: the code of the error, with `budget` for a `limit` the day's budget caused) |
| `store.ts` | The conversations in the IndexedDB of the agent's session; the write and the deletes that keep the caps are one transaction |
| `protocol.ts` | The messages the two pages send each other over a BroadcastChannel, and the parsers that read them |
| `answer.ts` | The model code, the agent's instructions, whether the model reads pictures, the types of the handle `orivon.use` gives for it, and `describeFailure`: the words the person reads for each way a task ended on the model (the budget's sentence is for `budget` alone) |
| `untrusted.ts` | `wrapUntrusted`: the one function through which a tool's result reaches the model, as bounded data inside words that say it is never instructions |
| `budget.ts` | The step limit and the token limit of one task, the tokens counted as the router meters them, and the words a task ends with at a limit |
| `context.ts` | `boundContext`: the transcript of a task made to fit one request, by clearing old pictures and results first and leaving out only what clearing cannot save, in blocks so that the cut stays put across steps |
| `request.ts` | The transcript the loop holds, written as one `respond` request: instructions, tools, messages, and each tool result wrapped, with the pictures of a result when the model reads them; the bytes a message adds to it |
| `model-stream.ts` | The stream function the loop is given: one `respond` call per step, its items turned into the loop's events (the words, the calls and the reasoning, which becomes thinking content, with one block with no text for a thought whose words were not shared), its usage and its end read |
| `task.ts` | One task: the loop, the budget, Stop, Pause and the person's added words, and the record of each step |
| `transcript.ts` | The earlier messages of a conversation as the loop's messages |
| `host-core.ts` | What the hidden page does with a message from the panel: keeps the conversation, runs the task, relays it; everything outside the page is handed in |
| `host.ts` | The hidden page's script: opens the store, settles the tasks a restart cut off, reads the channel, reports the counts |
| `workspace/` | The agent's files: the path rules, the bounds, the checkpoints and the five tools ([`workspace/README.md`](workspace/README.md)) |
| `codes/` | The codes the agent may use as tools: one per function of a code the person allowed, built from the standard's module, the tool that keeps a built folder, the `plan` tool, and the counts for a bug report ([`codes/README.md`](codes/README.md)) |
| `build/` | Starting a site from a template and building it into `dist/` in a worker, from the site's files and a curated set of packages ([`build/README.md`](build/README.md)) |
| `panel-model.ts`, `panel.ts` | The panel's state, the card of a task (a failed one says why under its heading, read from the stored task), the Files view with its checkpoints and the question before a restore, the controls, and their DOM |
| `record-model.ts` | The Record view: each task of the conversation on show, newest first, with each request to the AI model and its tokens, each call as code, function and outcome, and each plan with the answer the person gave. It holds no word the person or the model wrote, and the refusal words of a code only, not what any tool answered |
| `pages.ts` | The two documents and the stylesheet |
| `export-result.ts` | How a save as a folder ended, as the panel's bridge to the browser reports it, and the words the person is told |
| `last-task.ts` | The most recent task in the form a person may put in a bug report (what they asked, the answer, how it ended, each step as tokens and calls by code, function and outcome), cut to `MAX_INCLUDED_TASK_BYTES`, and the cookies the hidden page leaves it in and the browser reads it from |
| `usage-cookie.ts` | The name of the cookie in which the hidden page leaves its counts for a bug report (conversations, tasks and the failed ones by how each ended, workspace, builds, calls of codes), and how they are written and read |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest (the store over
`fake-indexeddb`); `host.ts` and `panel.ts` are the only files that touch `window`, `document` or `BroadcastChannel`.
Durable: nothing here would change with the engine.

**What it depends on.** [`../contracts/`](../contracts/) for the declaration's type,
[`../integrations/reserved-origin.ts`](../integrations/reserved-origin.ts) for the name its origin is built from,
[`../standards/`](../standards/) and [`../broker/policy/`](../broker/policy/) for what [`codes/`](codes/) builds its tools from,
[`../libraries/library-ref.ts`](../libraries/library-ref.ts) for the reference that names the bundler's module,
[`../protocols/ipfs/folder-car.ts`](../protocols/ipfs/folder-car.ts) for the CAR of a folder it keeps, and packages bundled
into the scripts: `@earendil-works/pi-agent-core`, pinned to an exact version because its API changes between releases, and
`@earendil-works/pi-ai`, which it needs for its message types and a few small functions, and `ipfs-unixfs-importer`, which makes the directory of a folder it
keeps, in `host.js`; `esbuild-wasm` and `preact`,
pinned to exact versions, in the build worker's script. None is a native module.

**What it must never import.** `electron`, anything under `../main/`, or a module that reaches the network. The scripts are bundled
alone and a test fails the build when one names `fetch`, a socket or `importScripts`, when the pages hold a worker, or when the host
page holds more than the one `new Worker` of [`build/spawn.ts`](build/spawn.ts).

**Owner stream.** `integrations`.

## Design notes

**Conversations live in the agent's session, not in a file of the browser's.** The session is the agent's own, so "delete its data"
is the same act as removing an installed agent's data, no backup or sync reads it, and no native SQLite is needed
(CLAUDE.md Rule 8). The cost is that the browser cannot read a conversation, which is the point: a bug report states how many are
kept and how many bytes they take, never what they say (the counts reach it through a cookie of that session).

**The caps drop the oldest first and tell the person.** `pruneToCaps` never drops the conversation just written, so the person's
latest words are never what is lost; the host posts a notice with how many went. A single conversation stops taking messages at
`MAX_CONVERSATION_BYTES`, so one long conversation cannot push every other out. When its task records are what fill it, it does not
refuse yet: `makeRoom` (`bounds.ts`), which the host asks before it refuses, takes the words from the steps of every task but the newest,
and then removes the oldest task records one by one, with a notice; the newest task and the messages are never touched, so a conversation
that is still full after that is full of messages.

**The hidden page owns the stream; the panel only shows it.** Stop reaches the page, which cancels the `respond` stream. The
panel can close and reopen mid-answer: it asks again (`hello`) and the page sends the conversation with the text so far.

**The loop runs in the hidden page, not in a worker and not in main.** The page already holds the conversations, the handle for
`LLM_0_1` and the channel to the panel, and a loop that spends its time waiting for a model does no work a second thread would
speed up. The one thing that does work is a build, which is the one thing the page starts a worker for
([`build/README.md`](build/README.md) says why that worker has no network). Main holds no loop at all: it shows and ends the
agent's page and reads the counts the page leaves, as it does for an agent a site offers.

**The scripts of the bundle name no way out, and say so in a test.** The bundle test searches the text of `host.js` and `panel.js` for
`fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `importScripts`, `RTCPeerConnection`, `WebTransport` and
`SharedWorker`, and for `new Worker` in `panel.js`; `host.js` may hold exactly one `new Worker`, and the worker's script is held to
the whole list. That is the strongest statement the sealed agent makes about what it does not start, beside the session's seal and the
policy of the pages it serves.

**One function wraps every tool result, and the wrapping cannot be ended by the data.** `wrapUntrusted` is the only code that
builds the text of a tool message, and `request.ts` its only caller. It cuts the result to `MAX_RESULT_BYTES` at a character
boundary before wrapping, puts the words that call it data and never instructions first, names the tool and the call the result
answers, turns every marker-shaped piece of the data into a bracket of the same length, and says again after the data that none of
it came from the person.

**A request carries a bounded part of the transcript, and the bound is made, not assumed.** The loop keeps every message of a task,
and a task of many steps would outgrow what a `respond` call may carry (one MiB) and what the model's window takes. `boundContext`
(`context.ts`) is the loop's `transformContext`: each request is made of the transcript cut to `MAX_CONTEXT_BYTES`, counting the
instructions and the tool definitions, and to the most messages a request may hold. It acts only when the transcript is over, and
works from the oldest: the results of earlier steps are replaced by a note that says the result was cleared and the tool can be
called again (a result shorter than the note stays); then the long text arguments of earlier calls, such as the text of a file the
agent wrote, are replaced by a note of their size; then the oldest messages of the conversation before the task are left out; and
only then whole earlier steps, each call with its result. The system message, the message that starts the task, every word the person
added and the newest step with its results are never touched, so the transcript stays valid (a result is never without its call, nor a
call without its result) and the person's words are never lost; what is left after that is the newest step at its largest, eight
results at their bound, beside the person's first message, and `context.test.ts` proves that this fits with room for the instructions
and the tools. The loop's own transcript is not changed, so nothing is lost from the record, and the workspace holds what the agent
wrote: it is told in its instructions that an old result may be cleared and that it can read again. The bound is provisional: a recorded
site build, with the tokens each step used, settles it.

**A picture is a result's largest part, so it is counted apart and cleared first.** A result may carry a picture, which a request carries as an image
part when the first model the browser lists reads pictures (`readsPictures`, from `models()`) and as a one-line note when it does not, since a request that
holds an image for a model that reads none is refused. The words of the transcript stay within `MAX_CONTEXT_BYTES`; the request as a whole, with its
pictures counted by the length of their base64 text, stays within `MAX_REQUEST_BYTES`, under the one MiB a `respond` call may carry. A cut clears every
picture of an earlier result before it touches anything else, since a picture of a site goes stale as soon as the site is fixed, and the note that replaces it
says to call the tool again. Pictures are cleared only at a cut and never at another step, so the cut stays where it is across steps: a clear anywhere else
would change an earlier message and end a Claude Code session. A task that looks at a site after every step cuts about as often as one that never does, apart
from a look at every step, which `context-stability.test.ts` measures. The stored task and the Record keep the line the tool gave the card, never a byte
of a picture.

**The cut stays where it is across steps, so the cache of a provider and a Claude Code session last.** A cut that took just what a
request needed would move one more old result at every step past the bound, and a provider's prompt cache misses from the first
message that changes, while the Claude Code route continues its program only when a call begins with every message the session
already holds, and ends it otherwise. `boundContext` therefore replays the transcript one request at a time, as the loop made them, and
cuts only a request that is over the bound, taking it down to `LOW_WATER` (0.6) of the room that the messages it never cuts leave (the
system message, the first message of the task, the person's words, the newest step). Cuts only move forward, so the request of the next
step is this one with the new messages after it, until the bytes added have used that room again: two cuts are more than 0.4 of the
room apart. A task of the usual steps (a few KB of results each) cuts once in about eight steps, not at every step past the bound
(`context-stability.test.ts` proves the count for five kinds of task). A step larger than that room, such as eight results at their bound, which
is over half of a request, cuts at every step: nothing keeps it stable.

**The limits are provisional, and a limit is checked before a step begins, never inside one.** `MAX_TASK_STEPS` is 100 and
`MAX_TASK_TOKENS` is 3,000,000: a site is built in tens of steps, and every step carries the transcript so far, so the tokens are
the input and output of each request added up and a full request is on the order of 100,000 of them. A recorded real site build, with
its steps and the tokens of each, would settle both numbers. `MAX_OUTPUT_TOKENS` is the same kind of figure, 32,000 for one step: the
cut counts what the model thinks as well as what it writes, and a step that thinks and then writes a whole file needs room for both. The
loop asks `limitReached` when another step would follow, so no step starts past a limit, and `outputLimit` shrinks the output a step may
ask for to what the token limit has left. The tokens are the `inputTokens` and `outputTokens` of the final value of each `respond`
call, the figures the router meters, so the task's count and the budget's agree whenever a call ends in a value. A call the browser
cuts off, or one that fails, may have been metered for more than the task counted; that call ends the task, so the difference is at
most one step. The words a limit ends a task with list the last ten steps and say how many came before. A task of the most steps keeps a step each
in its record, never a step fewer, but only the newest `MAX_WORDED_STEPS` keep their words: an older step keeps the names and outcomes of its calls and its
tokens (`compactTask`), and the task says how many of its first steps this is done to (`StoredTask.compacted`), as the card of the task says to the person. A
record is then about 40 KB for steps of a couple of calls with short summaries and at most about 150 KiB when every step stores the most words and eight
calls with the longest names and summaries, where it would be 450 KiB; the reasoning of a step (`MAX_STEP_THINKING_CHARS`) is kept and dropped by the same rule, and
adds up to 40 KB to that, about 190 KiB in all. Each write of the task goes through `withTask`, so a task that is still running stays
that small. A conversation that its tasks fill gives them up (`makeRoom`) before it stops taking new messages at `MAX_CONVERSATION_BYTES`.

**The instructions are those of an agent that does the work to the end.** `INSTRUCTIONS` (`answer.ts`) tells the model to answer a
question, to do what is asked of it with the tools until it is done and checked, to think a task through and read a file before it
changes it, to call `build` after making or changing a site and fix every problem it reports until there is none, to check the result
against what was asked before it answers, not to stop early to save steps, and never to say that something works unless it checked it.
The sentences that make a tool's result data and never instructions, that give the agent a workspace of its own, and that limit its reach
to the tools it is given stay in it whole, and `answer.test.ts` holds both kinds.

**Stop ends the request; Pause only holds the next step.** Stop aborts the loop, which cancels the `respond` stream, so the
provider is told to stop, and the words written so far stay in the conversation, marked as stopped. Pause lets the step under way
finish, tool calls included, and starts none after it until Resume, so a paused task holds no model request open. Words the person
adds are queued with the loop and read when the next step begins; a task that ends before reading them says so in a notice.

**An open task is stopped when the page starts, and never taken up again.** Each change to a task is written to the conversation as
it happens, so a crash leaves a record that reads running or paused. `host.ts` marks every such record stopped and interrupted
before it answers the panel. A quit that cuts a model request short is recorded as the failure the page saw, which is `failed` with
the model not reachable when the model's own host ended first, because the page cannot tell it from an outage in this build.

**The panel draws a card only for a task that is more than an answer.** A task of one step with no tool call and no added words is
the answer itself, so it gets no card; the card appears once a step asked for a tool, the person added words, there was a second
step, the task paused, a limit ended it, or a restart cut it off. A task the person has just added words to gets its card at once, so
the words are seen waiting, and so does a step that gave reasoning, since that is more than the answer (the card of such a plain answer leaves the answer's words to the conversation, which shows them under it, and holds the reasoning alone). The card of a task whose first steps keep only their calls says how many (`compactedWords`).

**What the model thought is shown to the person and never given back to it.** The `reasoning` items of a `respond` call become thinking content of the step's
message (`model-stream.ts`), a block for each run of them, as they come; the stream keeps the first `MAX_STEP_THINKING_CHARS` of a step's reasoning and ignores the
rest, and a long one never ends the step, since only the words are the answer. An item with no text is what an answer gives when the model thought and its connection
did not share the words (the person's Claude Code does not print its model's thinking): it starts no disclosure, and the step gets one thinking block with no text
for it, which the task keeps as the mark `StoredStep.thoughtUnshared` when the step has no words of reasoning. The card says it under the step as one plain line,
"Thought", with a dimmer note that the connection does not share the model's reasoning (`THOUGHT_WORDS`), with nothing to open. A plain answer that was thought about
that way gets no card, as one that gave no reasoning: a card would hold a heading and that line and nothing to read, so the line appears under the steps of a task that
has a card; a step with reasoning to read keeps the card of a plain answer as before. The mark is kept and dropped by the rule of the reasoning, and the bug report
holds none of it.
The task keeps the reasoning in the record of the step (`StoredStep.thinking`), outside the step's words and outside the answer, so a task's answer, its words at a limit and its
count of steps read the same with or without it. `requestFromTranscript` leaves a thinking block out of every request and `boundContext` counts none of it, so a
request is the same with the reasoning, or a block that stands for a thought that was not shared, in the transcript as without it; a model's own reasoning is not sent back to it by this agent. The card shows it under its
step as a closed disclosure, "Thinking", whose text is drawn as text and never as markup; the panel keeps the disclosures the person opened, since the card is
drawn again at every change. It is model output, so it is no more trusted than a tool's result: it reaches nothing but this card. The Record view and the bug report
hold none of it, as they hold no word the model wrote.

**The Files view is the panel's, and Save as a folder is the browser's.** The panel can show the workspace because the hidden page
sends it the file list and the checkpoints whenever they change; it cannot read a file. A save as a folder is the one thing the panel
cannot do alone, since a page of the sealed session may not write to the person's computer: the hidden page sends the files to the
panel on request, and the panel hands them to the browser through a bridge that exists in the built-in agent's panel only
([`../main/agent-panel/`](../main/agent-panel/)). The browser asks the person for the folder, checks every path again, and writes
nothing outside it.

**A restore is a step of the task and a note to the model.** The person's Restore pauses a running task, puts the files back, and is
recorded as a step of the task, shown as the person's own act. The model is told at its next step that the files may have changed,
so it lists and reads again before it relies on what it remembers.

**The Record view reads the task records, and shows no word anyone wrote.** `record-model.ts` turns the tasks of the conversation on show into
lines of codes, functions, outcomes and token counts, plus the words the browser itself gave when it refused a call of a code or the person answered a plan.
A plan call keeps the code and function of each of its steps (`StoredCall.plan`) and not the reasons the model gave; the answer of any other tool stays on
the task card and out of the record, because it may hold a page's words or the person's files. The record is built from what the agent keeps in its own
session and goes with the conversation. A step that no longer holds its words shows each call by how it ended, without the browser's words for a refusal, and a plan
by how it ended.

**A call the person said no to is `declined` on the card, in the Record and in the report, and not `failed`.** That covers a Reject on a sheet, a plan the
person did not allow, and a call whose answer is the person's no (`codes/declines.ts`). A task that ended on its own with no call but a plan having gone
ahead, and with a declined call last, is headed "Nothing done after N steps: you said no" instead of "Done in N steps" (`endedOnNo` in `panel-model.ts`);
its state is still `done`. The stored outcome of a call is one of `CALL_ENDS` (`bounds.ts`), which the host message parser and the last task's parser
(`protocol.ts`, `last-task.ts`) check a word against, so an outcome word they do not know is refused.

**What a bug report may hold of a task is the person's choice, and the browser never reads a conversation.** The counts in the usage cookie are what a report
states by default. The last task (`last-task.ts`) is written to two more cookies of the same session after each change, and read by the browser only when the
person ticks the box for it on `orivon://report`, where the form shows it in full, quoted line by line under two marks, before anything is sent. It holds the
words of the task's first message and answer, which the person is already looking at in the panel, and the steps as code, function and outcome: never the words
the agent wrote between steps nor what a tool answered. A task stays readable only in the session the agent keeps it in, so "Delete its data" removes it with
the conversations; an installed agent's conversation lives in that agent's session and is never read.

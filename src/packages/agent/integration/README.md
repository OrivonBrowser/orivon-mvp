# `src/packages/agent/integration/`: the pages of the AI agent that comes with the browser

**What lives here.** The source of the two pages of the built-in AI agent: a hidden page that keeps the conversations and asks the
person's AI model, and the panel the person types in. The browser bundles each into one script, puts them in a bundle with a
manifest that declares the agent like any site would, pins it when the browser is built, and serves it from the agent's own
session (`../../../main/builtin-agent/`). The agent is a bundle that runs exactly as an installed agent's does: it asks for `LLM_0_1`
and for the codes its declaration names through `orivon.use`, reaches only what the person allowed, and holds no privilege a third
party's agent lacks. A message is a task: the loop of `pi-agent-core` runs in the hidden page, one `respond` request per step, over
the tools the page is handed (the five of its workspace, [`workspace/`](workspace/), and the two that start a site and build it,
[`build/`](build/); one for each function of a code the person allowed it, `keep_site` that keeps a built folder in the IPFS node, and a `plan` tool, [`codes/`](codes/)), with no step or token limit, and the person can stop it, pause it and add words to it. The mode the person put it in (Manual, Edit automatically, Plan or Auto) is read at
the start of each request and told to the model, and the tools stay the same ([`modes.ts`](modes.ts)). The files it writes are its own to keep, and the person
can look through them, roll them back and take them out as a folder. A build runs in one worker the page starts for that alone, with
no more network than the page has.

| File | Job |
|---|---|
| `declaration.ts` | The agent's declaration, its origin, its row id and the manifest the bundle carries. Read by the build and by the browser |
| `bounds.ts` | What is kept and how much: the caps in conversations and bytes, the title, which conversations go first, what a task record keeps of a long task, what a full conversation gives up of its task records, and the closed list of ways a failed task ended (`FAILURE_ENDS`: the code of the error, with `budget` for a `limit` the day's budget caused) |
| `store.ts` | The conversations in the IndexedDB of the agent's session; the write and the deletes that keep the caps are one transaction |
| `protocol.ts` | The messages the two pages send each other over a BroadcastChannel, and the parsers that read them |
| `answer.ts` | The model code, the agent's instructions, whether the model reads pictures, the types of the handle `orivon.use` gives for it, and `describeFailure`: the words the person reads for each way a task ended on the model (the budget's sentence is for `budget` alone) |
| `modes.ts` | What the model is told of the mode the person put the agent in: the plan instructions of each mode, the line on each tool whose calls ask something (worded by the one rule the browser answers a call with, `../../../standards/agent-modes.ts`), the rewrite of one request into a mode's words with the tools unchanged, and the counts of requests per mode a task keeps (counts only) |
| `untrusted.ts` | `wrapUntrusted`: the one function through which a tool's result reaches the model, as bounded data inside words that say it is never instructions |
| `budget.ts` | The most calls one answer may make, and the tokens of a task counted as the router meters them: a task has no limit of its own, and ends when it is done, stopped, or the router refuses a call |
| `context.ts` | `boundContext`: the transcript of a task made to fit one request, by clearing old pictures and results first and leaving out only what clearing cannot save, in blocks so that the cut stays put across steps |
| `request.ts` | The transcript the loop holds, written as one `respond` request: instructions, tools, messages, and each tool result wrapped, with the pictures of a result when the model reads them; the bytes a message adds to it |
| `model-stream.ts` | The stream function the loop is given: one `respond` call per step, its items turned into the loop's events (the words, the calls and the reasoning, which becomes thinking content, with one block with no text for a thought whose words were not shared), its usage and its end read |
| `task.ts` | One task: the loop, Stop, Pause and the person's added words, and the record of each step |
| `transcript.ts` | The earlier messages of a conversation as the loop's messages |
| `host-core.ts` | What the hidden page does with a message from the panel: keeps the conversation, runs the task, relays it; everything outside the page is handed in |
| `host.ts` | The hidden page's script: opens the store, settles the tasks a restart cut off, reads the channel, reports the counts |
| `workspace/` | The agent's files: the path rules, the bounds, the checkpoints and the five tools ([`workspace/README.md`](workspace/README.md)) |
| `codes/` | The codes the agent may use as tools: one per function of a code the person allowed, built from the standard's module, the tool that keeps a built folder, the `plan` tool, and the counts for a bug report ([`codes/README.md`](codes/README.md)) |
| `build/` | Starting a site from a template and building it into `dist/` in a worker, from the site's files and a curated set of packages ([`build/README.md`](build/README.md)) |
| `panel-model.ts`, `panel.ts` | The panel's state, the card of a task (a failed one says why under its heading, read from the stored task), the Files view with its checkpoints and the question before a restore, the controls, and their DOM |
| `record-model.ts` | The Record view: each task of the conversation on show, newest first, with each request to the AI model and its tokens, each call as code, function and outcome, and each plan with the answer the person gave. It holds no word the person or the model wrote, and the refusal words of a code only, not what any tool answered |
| `pages.ts` | The two documents and the stylesheet |
| `panel-words.ts` | What the empty conversation says the agent does, by the mode the hidden page last said (`mode`, sent with `ready` and when the panel asks): Manual's sentence as it was, the other three with the mode's name and the browser's own line for it (`MODE_WORDS`) |
| `export-result.ts` | How a save as a folder ended, as the panel's bridge to the browser reports it, and the words the person is told |
| `last-task.ts` | The most recent task in the form a person may put in a bug report (what they asked, the answer, how it ended, each step as tokens and calls by code, function and outcome, and how many requests ran in each mode), cut to `MAX_INCLUDED_TASK_BYTES`, and the cookies the hidden page leaves it in and the browser reads it from |
| `usage-cookie.ts` | The name of the cookie in which the hidden page leaves its counts for a bug report (conversations, tasks and the failed ones by how each ended, workspace, builds, calls of codes), and how they are written and read |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest (the store over
`fake-indexeddb`); `host.ts` and `panel.ts` are the only files that touch `window`, `document` or `BroadcastChannel`.
Durable: nothing here would change with the engine.

**What it depends on.** [`../../../contracts/`](../../../contracts/) for the declaration's type,
[`../../../integrations/reserved-origin.ts`](../../../integrations/reserved-origin.ts) for the name its origin is built from,
[`../../../standards/`](../../../standards/) and [`../../../broker/policy/`](../../../broker/policy/) for what [`codes/`](codes/) builds its tools from,
[`../../../integrations/library-ref.ts`](../../../integrations/library-ref.ts) for the reference that names the bundler's module,
[`codes/folder-car.ts`](codes/folder-car.ts) for the CAR of a folder it keeps, and packages bundled
into the scripts: `@earendil-works/pi-agent-core`, pinned to an exact version because its API changes between releases, and
`@earendil-works/pi-ai`, which it needs for its message types and a few small functions, and `ipfs-unixfs-importer`, which makes the directory of a folder it
keeps, in `host.js`; `esbuild-wasm` and `preact`,
pinned to exact versions, in the build worker's script. None is a native module.

**What it must never import.** `electron`, anything under `../../../main/`, or a module that reaches the network. The scripts are bundled
alone and a test fails the build when one names `fetch`, a socket or `importScripts`, when the pages hold a worker, or when the host
page holds more than the one `new Worker` of [`build/spawn.ts`](build/spawn.ts).

**Owner stream.** `integrations`.

## Design notes

In [`DESIGN.md`](DESIGN.md).

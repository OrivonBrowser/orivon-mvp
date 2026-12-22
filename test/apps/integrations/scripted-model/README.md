# `test/apps/integrations/scripted-model/`: a language model that answers from a script

**What lives here.** `files/` is the bundle of a site, served as `scripted-model.eth`, whose integrations answer and ask `LLM_0_1`.
`model.js`, loaded by `a.html` and `b.html` (two copies, told apart by `window.nodeName`), is a network node that provides `LLM_0_1` with no
network and no key: `models()` lists two models (`scripted-small`, which calls tools but reads no images in copy `a`, and in copy `b` reads them too, and `scripted-large`, which does both in both),
and `respond(request)` checks the request as a provider must, then streams what a script says. `ask.js` is the page `asker`: it declares
`LLM_0_1` in its `uses`, reads a streamed answer on its own behalf with `for await`, and answers `ASK_0_1@scripted-model.eth` (`chat`,
`describeModels`, `holds`) with what it saw as JSON text, `{ items, final, error }`. `chat` takes the options `model`, `tool`, `image`, `maxOutputTokens`, `conversationId`, `input` (the whole conversation, as JSON text, to send in place of the one user message, for a call that carries a tool result; an image part in it with no `data` carries the page's eight-byte pixel) and `stopAfter` (leave the loop, and so cancel the stream, after that many items). `site.mjs` returns the files, the declarations (their hashes
are worked out from the bytes) and the site as a bundle, and `scriptedModelSource()` for a test that runs the engine with no browser.

**What a call is checked for, before any script runs.** `invalid` for a request that breaks the rules of the code: nothing to answer, a
conversation that ends on the assistant, a tool message with no `toolCallId`, a part a role may not hold, a text part with no text, an image
with no bytes, a tool whose name is not letters, digits, `_` and `-` or whose parameters are not a JSON object, a tool sent to a model that
calls none, an image sent to one that reads none. `unavailable` for a `model` this provider does not list. Both are thrown from the first
read of the stream, as a provider that fails before its first item does.

**Which script answers.** In this order:

1. The one `setMode` forces: `'refuse'` answers `fail-before` and `'drop'` answers `fail-after`, for every call, until `setMode('serve')`.
2. The next of those a spec queued with `queueScripts([...])`, one per call, in order. A queue that has run out falls through.
3. The one the last text of the last message names, when it is exactly `script:<name>` of the built-in scripts below.
4. `plain`.

A spec says which model a copy serves with `setKnown({ "<its own id>": { id, name } })`, which `models` then lists as `known`.

A spec reaches `setKnown`, `setMode`, `queueScripts`, `nodeState` and `resetNodeState` with the host seam's `call` (`test/integrations/install-seam-support.ts`).

**The built-in scripts.**

| Name | What it streams | Ends |
|---|---|---|
| `plain` | the text items `Hello`, `, `, `world` | `end` |
| `tool` | a `reasoning` item, then a `toolCall` of the first tool the request offers (`get_time` when it offers none), id `call-1`, arguments `{}` | `tool` |
| `length` | two text items | `length` |
| `refused` | nothing | `refused` |
| `usage` | `One`, a `usage` item, ` two`, a second `usage` item | `end`, with the second item's usage |
| `slow` | `First`, then two seconds with nothing, then ` second` | `end` |
| `hang` | `Starting`, then nothing until the browser withdraws the call | `cancelled` |
| `fail-before` | nothing: fails `unavailable` before its first item | |
| `fail-after` | `Start`, then fails `unavailable` | |

**The format of a script.** A script is a JSON object, so a spec can send it through the seam:

```json
{
  "steps": [
    { "text": "Hel" },
    { "reasoning": "Thinking." },
    { "toolCall": { "id": "call-1", "name": "get_time", "arguments": "{}" } },
    { "usage": { "inputTokens": 5, "outputTokens": 1 } },
    { "wait": 200 },
    { "fail": "unavailable" }
  ],
  "stop": "end",
  "usage": { "inputTokens": 5, "outputTokens": 2 }
}
```

- A step is one thing: `text`, `reasoning` or `toolCall` yield that item; `usage` yields a `usage` item; `wait` pauses that many
  milliseconds and stops early when the browser withdraws the call; `fail` ends the stream with an error of that code. A `toolCall` named
  `$tool` takes the name of the first tool the request offers.
- `stop` is the final value's `stopReason` (`end`, `tool`, `length`, `refused` or `cancelled`).
- `usage` is the final value's usage. Left out, it is the usage of the last `usage` step; with none, a count of the characters in and out
  at four to a token (at least 1), which a spec can work out.
- A call the browser withdraws before the script is done ends with `stopReason: 'cancelled'`, and `nodeState().cancelled` and `.left` record
  that it did.

**What a page records.** `nodeState()` is `{ name, started, cancelled, left, requests }`: the functions it was asked (`models`, `respond`),
those the browser withdrew, those whose stream it was given back, and for each request that passed the checks above its model, its number of
messages, the first 200 characters of its last message (`last`) and the first 4,000 (`lastFull`), the first 20,000 characters of the text of every message, one per line (`allText`), the names of its tools and the last 400 characters of each tool's description (`toolEnds`, by name), its images, the characters of its instructions (`instructions`) and the first 8,000 of them (`instructionsFull`), and its
`conversationId`.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.

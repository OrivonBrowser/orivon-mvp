# `src/packages/claude-code/`: the Claude Code package

**What it is.** The person's own Claude Code as a provider of `LLM_0_1`: one `network-node` integration at `claude-code.orivon.eth` with a hidden page that runs the program through the browser's `native`, and a page of
the package's own for the person's choices. It is a packet like any other package, and it is not in the list a first start adds: its grant is the severe one (it runs a program as the person), so the person adds it and
answers that question. It holds no privilege a third party's integration lacks.

| Folder or file | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration, the hidden page and all it does ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `gui/` | The package's own page: who is signed in, the model and effort, and the switch for a call that costs money | No |
| `packet.ts`, `icon.png` | The files the build writes, and the picture | No |
| `main/` | The listing of the packet ([`README.md`](main/README.md)) | No: a plain value |
| `tests/` | The whole path of a call against a program that stands in for Claude Code, over a stand-in for `native` | |

**Money.** A call never moves from the plan to a provider paid request by request unless the person turns that on (off by default): with it off, a call this connection was tried for and could not answer ends with `limit`,
without words, since the asker may be a site. A model the program does not list is `unavailable` and holds nothing back.

**What it may import.** `src/contracts/` and `src/standards/llm/`, and among its own folders only what points the same way. **What it must never import.** Another package, `electron`, Node's modules, or a module that
reaches a network. **What core must never import** of it: anything but `main/index.ts`.

**Owner stream.** `integrations`.

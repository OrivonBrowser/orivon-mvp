# `src/packages/models/`: the AI models package

The connections a person makes to services that answer `LLM_0_1`. In this build core's own connections are the ones that answer
([`../../main/standards/model-providers/`](../../main/standards/model-providers/README.md)); this folder holds the engine of the package that replaces them.

| Folder | What it is |
|---|---|
| `engine/` | One call to a service: the kinds of connection, the model library's bridge, the service's model list, the event mapping, the guarded `fetch`, the signed thinking kept between steps and the catalogue's model ids. Page code: it runs in the package's hidden page, and it is the only place that imports the library |
| `e2e/` | The library bundled for a page and asked through the engine's `fetch`, in the real shell |

`engine/` depends on [`../../standards/llm/`](../../standards/llm/README.md) and the library, and imports nothing of core's main process.

## Design notes

**The library runs in the page as it is.** Its requests leave by the page's `fetch`, which the browser routes through the grants of the integration, so a stream arrives item by
item, an abort closes the socket and no header of this computer is sent. A page script is bundled with Vite, as the build bundles every packet: esbuild alone drops
the initialiser of a re-exported module of the library, and the page then fails on the first call.

**The library is set up when a connection is first asked**, not when the page starts.

**The ChatGPT plan's route takes less than the library sends.** `createPiRunner` is given the rewrite of the request body, so the runner cannot be made without one.

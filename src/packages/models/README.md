# `src/packages/models/`: the AI models package

The person's connections to AI models, as one `network-node` integration (`orivon.models`) that answers `LLM_0_1`: its hidden page holds the connections, their order, keys, health and usage, and its own page manages them.
The package is not yet listed among the pre-installed ones: in this build core's own connections are the ones that answer
([`../../main/standards/model-providers/`](../../main/standards/model-providers/README.md)).

| Path | What it is |
|---|---|
| `gui-wire.ts` | The messages between the package's page and its host |
| `gui/` | The package's own page: the connections as rows (order, on or off, model and effort, health, today's use), the sheets that connect a key, a server or the ChatGPT plan, and the switch for calls that cost money. It draws what the host sends and keeps nothing |
| `engine-port.ts` | What the connections need of the engine that speaks to a model service |
| `integration/` | The connections and the host page: the store, order, choice, who pays, health, usage, report facts, the declaration, and the joining of the engine and the sign-in to them |
| `engine/` | One call to a service: the kinds of connection, the model library's bridge, the service's model list, the event mapping, the guarded `fetch`, the signed thinking kept between steps and the catalogue's model ids. Page code, and the only place that imports the library |
| `plan/` | The ChatGPT plan's sign-in and sessions |
| `main/index.ts`, `packet.ts` | The door core imports and the files of the packet |
| `e2e/` | The library bundled for a page and asked through the engine's `fetch`, in the real shell |

**Who pays.** A call moves between connections only before its first item. A connection that does not list the model is passed over. After a connection paid by a plan was tried and missed, one paid per request is asked only with the person's switch on; with it off, a call nothing else answered ends `limit` with no words, so no other provider of the browser's is asked either.

`engine/` depends on [`../../standards/llm/`](../../standards/llm/README.md) and the library, and imports nothing of core's main process. **May depend on** `contracts/`, `standards/`, `protocols/` and core's generic machinery. **Never** another package.

## Design notes

**The library runs in the page as it is.** Its requests leave by the page's `fetch`, which the browser routes through the grants of the integration, so a stream arrives item by
item, an abort closes the socket and no header of this computer is sent. A page script is bundled with Vite, as the build bundles every packet: esbuild alone drops
the initialiser of a re-exported module of the library, and the page then fails on the first call.

**The library is set up when a connection is first asked**, not when the page starts.

**The ChatGPT plan's route takes less than the library sends.** `createPiRunner` is given the rewrite of the request body, so the runner cannot be made without one.

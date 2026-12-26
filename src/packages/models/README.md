# `packages/models/`: the AI models package

The person's connections to AI models, as one `network-node` integration (`orivon.models`) that answers `LLM_0_1`: its hidden page holds the connections, their order, keys, health and usage, and its own page manages them.

| Path | What it is |
|---|---|
| `gui-wire.ts` | The messages between the package's page and its host |
| `gui/` | The package's own page: the connections as rows (order, on or off, model and effort, health, today's use), the sheets that connect a key, a server or the ChatGPT plan, and the switch for calls that cost money. It draws what the host sends and keeps nothing |
| `engine-port.ts` | What the connections need of the engine that speaks to a model service |
| `integration/` | The connections and the host page: the store, order, choice, who pays, health, usage, report facts, the declaration, and the joining of the engine and the sign-in to them |
| `engine/` | The kinds of service and the adapters that speak to them |
| `plan/` | The ChatGPT plan's sign-in and sessions |
| `carry-wire.ts`, `main/carry.ts`, `main/lend-carry.ts`, `integration/carry.ts` | The one-time move of the connections an earlier build kept in the profile into the page. A connection billed by the request that was asked only after the person's Claude plan is carried off, unless they allowed paying per request: the plan answers again only once Claude Code is added |
| `integration/move-notes.ts` | What the page says of that move until the person has read it: the connections left off, and the integrations that asked one connection alone and now ask them all |
| `listing.ts` | How the build's list names the package |
| `e2e/` | The real shell: the engine in a page, the connections by kind, route, plan, thinking, the page, the move, its pictures |
| `main/index.ts`, `packet.ts` | The door core imports and the files of the packet |

**Who pays.** A call moves between connections only before its first item. A connection that does not list the model is passed over, and so is one whose model cannot call tools or read the pictures asked of it, though a plan among these counts as missed; with none left the call ends as `unavailable`. A model of an OpenAI-compatible server the catalogue does not know is taken to call tools, since its server states nothing of it and answers for itself. After a connection paid by a plan was tried and missed, or when the browser says a row above the package could not be asked (`passedOver`), one paid per request is asked only with the person's switch on; with it off, a call nothing else answered ends `limit` with no words, so no other provider of the browser's is asked either.

**May depend on** `contracts/`, `standards/`, `protocols/` and core's generic machinery. **Never** another package.

## Design notes

**The library runs in the page as it is.** Its requests leave by the page's `fetch`, which the browser routes through the grants of the integration, so a stream arrives item by
item, an abort closes the socket and no header of this computer is sent. A page script is bundled with Vite, as the build bundles every packet: esbuild alone drops
the initialiser of a re-exported module of the library, and the page then fails on the first call.

**The library is set up when a connection is first asked**, not when the page starts.

**The ChatGPT plan's route takes less than the library sends.** `createPiRunner` is given the rewrite of the request body, so the runner cannot be made without one.

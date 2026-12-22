# `packages/models/`: the AI models package

The person's connections to AI models, as one `network-node` integration (`orivon.models`) that answers `LLM_0_1`: its hidden page holds the connections, their order, keys, health and usage, and its own page manages them.

| Path | What it is |
|---|---|
| `gui-wire.ts` | The messages between the package's page and its host |
| `engine-port.ts` | What the connections need of the engine that speaks to a model service |
| `integration/` | The connections and the host page: the store, order, choice, who pays, health, usage, report facts, the declaration, and the joining of the engine and the sign-in to them |
| `engine/` | The kinds of service and the adapters that speak to them |
| `plan/` | The ChatGPT plan's sign-in and sessions |
| `main/index.ts`, `packet.ts` | The door core imports and the files of the packet |

**Who pays.** A call moves between connections only before its first item. A connection that does not list the model is passed over. After a connection paid by a plan was tried and missed, one paid per request is asked only with the person's switch on; with it off, a call nothing else answered ends `limit` with no words, so no other provider of the browser's is asked either.

**May depend on** `contracts/`, `standards/`, `protocols/` and core's generic machinery. **Never** another package.

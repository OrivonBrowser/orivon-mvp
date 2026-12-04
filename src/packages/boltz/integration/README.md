# `src/packages/boltz/integration/`: the page of the Boltz node

**What lives here.** The source of one hidden page, a `network-node` integration with `hosting: 'page'`. The build bundles the page into one script and puts it in a packet with a manifest that declares the integration like any
site would ([`../README.md`](../README.md)). The page runs exactly as an installed node's does: it provides the functions of its code (`provide`) and refuses a request that is not well formed or that Boltz refuses
(`refusal`, which the asker reads as `invalid` and which ends the router's walk, for a write too). Any other failure of a read reads `unavailable` and of a write `timeout`, so the router goes on to the next provider. It
makes its requests with its own `fetch`, which the broker holds to the one server it declares and which never follows a redirect.

| File | Job |
|---|---|
| `declaration.ts` | The declaration (`BOLTZ_DECLARATION`), the package names, the row's id and the code, the server read from the Boltz client's endpoint, and the manifest the packet carries |
| `boltz-row.ts` | The functions of `BOLTZ_NET_0_1`: `pairs`, `createSubmarine` and `swapStatus`, over the Boltz client; a Boltz answer that refuses the request is a `refusal` |
| `pages.ts`, `boltz-host.ts` | The document and the script it loads, which hands the row to the browser |
| `icon.ts` | The icon's SVG text, which the packet writes as a file |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest; `boltz-host.ts` is the only one that touches `window`. Durable: nothing here would change with the engine.

**What it depends on.** [`../../../contracts/`](../../../contracts/) for the types of the host surface and of the declaration, and the Boltz client of core ([`../../../payments/clients/boltz.ts`](../../../payments/clients/boltz.ts), named in
[`../README.md`](../README.md)).

**What it must never import.** `electron`, anything under `../main/` or core's `../../../main/`, or a module that reaches a network by itself. The page script names one `globalThis.fetch`, and a unit test
(`../main/tests/packet.test.ts`) fails when it names another way out.

**Owner stream.** `broker`.

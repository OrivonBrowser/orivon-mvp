# Integration hosting: what a hosted integration is handed

An integration answers the browser from one of two hosts: a hidden page of its own origin, or a
WebAssembly component the browser runs inside that origin's hidden host (`hosting` in
[`integrations.md`](integrations.md), section Hosting shapes). This page defines what each is handed
to answer with. The page-hosted surface is written as types in
[`src/contracts/integration-host.ts`](../../src/contracts/integration-host.ts) and the component's in
[`resources/wit/orivon-integration.wit`](../../resources/wit/orivon-integration.wit); both transcribe this page, and where
they disagree this page wins.

Neither surface needs anything Electron supplies: a page, a message channel and WebAssembly are the
web platform's, so an engine beneath Orivon without Electron can host both
([`ADR-0002`](../decisions/ADR-0002-capability-api-is-the-durable-asset.md)).

## The host

One sealed hidden host exists per origin that offers integrations. It serves only that origin's own
verified bundle, refuses navigation, keeps WebRTC off and is never attributed to a site the person
browses. A page-hosted integration is the document of its `entry`; a component runs in a Worker of the
same host. Both reach the browser through one channel the browser opens, and through nothing else a
site's page has.

## The page-hosted API

`window.orivonIntegration` exists in the host document of a `page` integration and in the Worker that
document starts. It is absent in every other document: an ordinary tab, a Web3site's own page, a
dashboard, an extension page. A page that finds it in any of those has found a defect.

| Member | Present | What it does |
|---|---|---|
| `version` | always | `0` |
| `provide(code, implementation)` | always | Answers a code the entry declares |
| `use` | always | `orivon.use`, on the integration's own grants |
| `net` | types that reach the network | `connect`, `connectSecure`, `lookup`, with the checks and errors of `orivon.net` |
| `provideTunnel(open)` | `tunnel` entries | Registers the opener the browser calls to carry its traffic |

**Providing a code.** `provide` takes the code and an object of functions, named as the standard's module names
them. It is called once per declared code. It throws `'invalid'` for a code the entry does not declare, for
a second call on a code, for a name the module does not define, for a function the module defines that
the object lacks and for a group the module marks `coreAnswered`: the core answers those itself, so an
integration implements only the groups it provides. A call arriving before `provide` has run for its
code is answered `'unavailable'`, and the router goes on to the next provider in the person's order.

**What a function receives.** The context first, then the standard's positional arguments, already
checked against the module's shape:

```ts
(context: { depth: number; deadlineAt: number; signal: AbortSignal }, ...args) => result
```

This is everything the router hands any provider (`ProviderContext`). The integration is told neither
the site, nor whom the chain serves, nor the code as the asker wrote it, so it learns what its own call
carries and nothing of what the person browses. The browser checks the result against the shape the
module defines before the asker sees it. A function that throws is answered `'unavailable'`.

**Using codes.** `use` has the rules of `orivon.use` (capability-api.md, section `orivon.use`) and one
difference: the grants are the integration's own, the codes of its entry's `uses` as the person
granted them at install. It holds nothing of the site it works for. The caller's grants never flow
down, so a site with Name resolution gets no Ethereum reads through the resolver. A call made while a
provided function runs carries the request that function serves, the remaining deadline and a depth
one greater; the depth limit (provisional: 4) stops a chain the install-time graph missed.

**Reach.** `net` is present only on a type of the egress class (network node, data gathering, tunnel)
that holds the grant, and is typed to the three operations that open traffic. A logic type
(account, crypto, address list, payment, name resolution, library, standard) has no way out but
codes, and its session refuses every request that is not its own bundle. The person's route for the
integration's origin lies beneath `net`, so the integration can add a layer and never remove it.

**Tunnels.** An integration whose type is `tunnel` calls `provideTunnel(open)` once. The browser calls
`open({ host, port })` for each connection routed through it and takes back the stream: `readable` and
`writable` carrying plaintext bytes, as a `TcpSocket`'s do. The target is all the integration is told
of a connection.

## The component

A component exports the reactor `orivon:integration/provider`: `call(code, function, args, context)`
returns a `value` or a `failure`. Values are the module's bounded type language as a table of nodes, because WIT has no
recursive types. The one import is `orivon:integration/uses`, the component's `use`, on the integration's own
grants. The world imports no `wasi:sockets`: a component of a logic type has no way out but codes. A component of
an egress type that holds its grant is given sockets that run through the browser's socket path, as `net` does for a
page, and never ones of its own.

## Errors

The errors are `OrivonError`'s: `'invalid'` for a malformed `provide` or `use`, `'denied'` for a code
the integration did not declare in `uses` or that the person did not grant, `'unavailable'` for a call
before `provide` or a function that throws, `'timeout'` past the deadline in the context, `'limit'` for
the in-flight bounds of `USE_LIMITS`.

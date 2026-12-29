# `src/broker/`: the capability broker

**What lives here.** The grant model, per-origin enforcement, the handle tables, and the IPC that
reaches the page. **This is the product**: everything else in the repository exists so that this
can be reached from a web page
([`ADR-0002`](../../docs/decisions/ADR-0002-capability-api-is-the-durable-asset.md)).

**Breaking an app.** What a working app relies on is a row of
[`test/app-behaviours/catalogue.md`](../../test/app-behaviours/catalogue.md), proven by an end-to-end spec, so a
change here that breaks one fails a test that names it. A new or changed capability needs its rows and specs
([README](../../test/app-behaviours/README.md)); CI fails a capability kind that has no line in the catalogue's coverage table.

**What it depends on.** [`src/contracts/`](../contracts/) and `electron`. [`src/standards/`](../standards/) by type
(the registry's read view, `Section`, `CallContext`) and, by value, `topLevel` of `call-context.ts`, which imports
the broker by type only, so there is no cycle at run time. `isInternetHost` of
[`src/protocols/servers/`](../protocols/servers/), the one rule for "could this name be on the internet".

**What it must never import.** The Node shim, the package [`orivon-shim`](https://github.com/OrivonBrowser/orivon-shim) (a test here may import it, to run its
code against the broker's helpers), [`src/loader/`](../loader/), or any
renderer code. The broker is the authority; importing one of its consumers inverts the trust
direction and makes the boundary meaningless.

**Tied to Electron?** Only [`transport/`](transport/). Everything else runs in plain Node with
stub dependencies.

**Owner stream.** `broker`.

**Traps.** The origin definition keys storage, session partitions, grants and derived keys;
changing it once a grant is persisted orphans every app's data
([`ADR-0003`](../../docs/decisions/ADR-0003-local-first-storage.md)). Connect patterns are
checked against **resolved addresses**, never hostnames, or DNS rebinding defeats them (T12 in
[`security-model.md`](../../docs/architecture/security-model.md)).

## The layout

Eight directories, one per job
([`ADR-0015`](../../docs/decisions/ADR-0015-the-broker-is-organised-by-job.md),
[`ADR-0035`](../../docs/decisions/ADR-0035-src-source-directories-are-organised-by-job.md)).
These boundaries are prose, enforced by nothing ([`A85`](../../docs/open-questions.md)).

| Directory | Job | Holds state? | Touches I/O? |
|---|---|---|---|
| [`dns/`](dns/) | Write and read `net.resolve`'s DNS messages | no | never |
| [`policy/`](policy/) | **Decide**: may this origin do this? | no, pure functions | **never** |
| [`grants/`](grants/) | **Remember**: what did the user approve? | yes, per origin | disk, for persistence |
| [`handles/`](handles/) | **Hold**: what is this origin holding, and can I take it back? | yes, per origin | **never**, `destroy` is injected |
| [`adapters/`](adapters/) | **Do**: dial the address, open the file | no | **yes**: the only place, bar `grants/node-ledger-storage.ts` |
| [`transport/`](transport/) | **Speak**: reach the page, move the bytes | connection registry | Electron IPC and ports |
| [`route/`](route/) | **Carry**: the proxy an app's `orivon.net` goes through, when it has one | no | the proxy connection |
| [`capabilities/`](capabilities/) | **Expose**: the `orivon.*` entry points | no | via the other five |

Top-level files belong to no single directory: [`index.ts`](index.ts) (`createBroker`),
[`errors.ts`](errors.ts) (constructs an `OrivonError`), [`io-errors.ts`](io-errors.ts)
(translates a raw errno; kept apart from `errors.ts` while A39 is open), and
[`broker-contracts.ts`](broker-contracts.ts) (the `Broker` interface and its dependency shape),
which re-exports the five other `*-contracts.ts` files and [`broker-options.ts`](broker-options.ts)
(`CreateBrokerOptions`), so import from it.
[`embed-contracts.ts`](embed-contracts.ts) is what the shell's embed host asks before a
`<webview>` attaches or loads a document (`ADR-0039`).
[`presence-grant-contracts.ts`](presence-grant-contracts.ts) is the broker's half of `trust` and `fetch`, the two
grants a manifest declares by presence and that carry no patterns; `Broker` extends it.

**Reading order, cold:** [`src/contracts/`](../contracts/), then
[`policy/connect.ts`](policy/connect.ts)'s header for how security is reasoned about here, then
[`capabilities/net.ts`](capabilities/net.ts)'s `connect()` for one call end to end.

## Design notes

### `policy/reserved-ports.ts`: what a blanket grant does not reach

A `*:*` grant is legitimate (a P2P app's peers are anywhere), but it would make the origin an
outbound traffic generator from the user's IP on any port. The ports with an abuse history and
no legitimate use from a page are excluded from every blanket grant, and reached only by a
pattern that names the exact port, which a person then approved. It does not limit egress rate
(accepted, [`A82`](../../docs/open-questions.md)), and private addresses are already denied by
`policy/address.ts`, bar the device `udp.send.lan` reaches, which keeps its own list of closed ports
(`policy/lan-send.ts`). `udp.send` gets the same rule, since `authorisedSend` reuses
`checkConnect`. A wildcard host follows the same rule: `*:6697` names the port and reaches it,
`*:*` and `*:6660-6699` do not, and the host must still be public unicast, and no address this computer holds or that is on its global IPv6 network (`policy/local-addresses.ts`). `tcp.connect` and
`https.connect` may declare a wildcard host with a port or a range; `udp.send` only `*:*`. An
update that adds a pattern naming a reserved port, or a private or loopback address, widens reach
even under a granted `*:*` (`policy/update.ts`'s `covers`, which reads the grammar through
`connect-patterns.ts`). Why a range is not a naming, why the check is per pattern, and
where it runs: `reserved-ports.ts` and `connect-preflight.ts`.

### `index.ts` and the files split from it

`index.ts` keeps what every capability shares: the dependency shape `createBroker` fixes, the
key function `canonical()` (a site's isolation key or an integration's principal, `policy/principal.ts`'s `principalKey`), and the `app` and grant-ledger entry points, which cascade
ledger changes through `handleTable`. Each capability's entry points are in
[`capabilities/`](capabilities/), taking `HandleTable` and `GrantLedger` as constructed
dependencies, so `createBroker`'s shape and its stub tests do not change when one moves.
[`assemble-teardown.ts`](assemble-teardown.ts) holds what takes a grant, a pick or a whole origin away
(`revoke`, `revokePersisted`, `revokeUserSelectedPath`, `dropOrigin`, `endVisit`, `forgetCodeGrants`,
`forgetAllSiteCodeGrants`, `forgetOrigin`); `index.ts` passes it the ledgers, the handle table and the change emitter.

### `use-contracts.ts` and `capabilities/use.ts`: `orivon.use` decides here and routes elsewhere

**The broker plans, grants and authorizes a code call; it never holds a router or asks the person.** `plan`
reads the standards registry and the code-grant ledger and consults no provider, so the prompt a page
causes is the same whether or not anything provides the code: an unknown code, a browser-only code, and a
code none of whose groups survive the page's `groups` are one generic row. An Allow on a code no module defines is not asked again that visit, until a module defines it: an install made meanwhile makes the page's next ask a question. `handleFor` is told by main
whether a provider exists (`provided`), so the null a page gets for "no provider" and for "not granted"
cannot differ. `authorize` is where a call is stopped: a refusal for an ungranted group, an unknown
function, an unknown code and a browser-only group is one `denied`, then argument shape (`invalid`), then
the per-caller, per-code in-flight cap (`limit`, at `USE_LIMITS.inFlightPerCode`). The deadline comes from
the module's own function, never the page. `broker/` imports the registry's read view by type only. A call a page made is depth 1 (`CallContext`), and
its deadline is built by `topLevel`, the one place the deadline rule is written.

**Internal callers are a list, not a payload.** `INTERNAL_PRINCIPALS` (`policy/principal.ts`) names the
main-process callers that skip code grants. A frame's key is refused when it starts `internal:` or
`integration:` (`callerKeyFromSenderFrame`), and `broker.use` takes an origin the transport derived from the
sender frame; there is no path that reads a principal from a message.

**A standard the person switched off is served to no holder, read at the one place groups are chosen.** `CreateBrokerOptions.standardSwitch` is main's reading of the
standard's row in the registry of integrations, taken at every ask. While it is off, `use.ts`'s `pageGroups` returns no group, so for a site, an integration and an
extension alike the plan reads the code as declined and asks nothing, `handleFor` gives no handle and `authorize` refuses. A caller that holds the grant is refused
`unavailable` with words naming the switch; any other still gets the uniform `denied`. The switch is the person's choice and not a secret: a plan for an off code reads
`declined` and answers at once while a code no module defines is asked about, so a site can tell an installed standard that is off from an unknown one. The switch changes no
grant: it waits and serves again when the standard is on. A broker made without a switch (a test's) has every standard on; the shell's is always
given one, and a switch that cannot be read is off. The browser's own code reaches a provider through the router's internal door and meets none of this. A door that serves a code without `authorize` reads the same
switch through `standardOff` and `requireStandardOn` of that capability, never a copy of the rule: `orivon.trust.websiteScore` and `orivon.trust.mark` read it after the
`trust.score` grant, so only a site that holds the grant is told `unavailable` and the words, and the answer of a lookup that was running when the person switched
Web3 Score off is withheld as `denied`. The host channel's Account door (`src/main/integration-host/channel.ts`) reads it the same way, so an integration a site runs for
itself is given no Account while the Account's standard is off. A payment sheet is open for as long as the person takes, so the host of `orivon.pay` is given the same read
(`PayGrant.standardOff`) and withdraws a sheet that is open when the switch goes off.

### `policy/manifest-patterns.ts` must map every declarable capability

A capability missing from `patternSetFromCapabilities` is invisible to both consumers: a
manifest update that adds it installs silently (`decideUpdate` never sees it), and
`app.requestGrant` refuses it as undeclared. `policy/tests/manifest-patterns.test.ts` pins the
mapping.

### Elsewhere

Grant hydration: [`grants/README.md`](grants/README.md). The capability entry points
(`connectSecure`'s address check, `listen`'s accept-queue bound, `fs` `open` and quota, `web`'s
`evaluate` timeout): [`capabilities/README.md`](capabilities/README.md) and its [`DESIGN.md`](capabilities/DESIGN.md). The unlink hook, the
byte pumps and `relay/socket.ts`: [`transport/README.md`](transport/README.md)'s Design notes.
The Node adapters: [`adapters/README.md`](adapters/README.md).

# `src/integrations/`: the registry of integrations and what a person accepted for each

**What lives here.** The registry of one profile as plain data and the changes made to it
(`registry-model.ts`; `registry-edit.ts` with `registry-commit.ts`, where an edit's result is renumbered and settled; `engine-order.ts`, where the engine row of a group of name resolvers stands and which moves above it need the person's yes; `registry-identity.ts`, the fields a new row takes from its description), what an integration reports about itself (`health.ts`), the record of
what a person accepted when an integration was installed or updated (`grant-record.ts`) and the check that no
integration needs one that needs it (`dependency-graph.ts`), which rows serve a code, by the router's rule (`serving.ts`), which uses of a row it needs answered, a family's uses being alternatives (`needed-uses.ts`), and the catalogue feed: its format, how an untrusted file
is read, and how a need is matched and ranked (`catalogue-feed.ts`). The kill switch is here as data: the format and parsing of the
revocation list and what it names (`revocations.ts`), the rows it turns off (`revoked-rows.ts`), and the namespaces and
codes no integration may claim, and the names the internet's DNS answers, which a resolver's row waits below the engine row for (`reserved.ts`), the address schemes the active, working rows of `protocol` integrations claim by the router's rule (`claimed-schemes.ts`: one active row per scheme, not revoked, no scheme the browser or the internet keeps, and nothing that says whether a row is built in) and the origin names the browser keeps for its own integrations, which no site's bundle installs at (`reserved-origin.ts`). The schemes a site serves for the pages it opens, while it is open, are `protocol-scopes.ts`: one scope for each scheme, the tabs in it, its token and the claim it holds. The messages a hosted integration and the browser exchange over a host's channel, with
the checks on each, are `host-protocol.ts`. How long a hosted integration's host lives is `lifetime.ts` (its states, the idle
time, who starts at launch), and what counts against an integration that answers badly is `strikes.ts`. A component's background run and the wait between restarts: `background-run.ts`. Design:
[`integrations.md`](../../docs/architecture/integrations.md), sections Registry, The kill switch and Packages.
A shared library's name is `library-ref.ts`: the grammar of a library's id (`lib.<name>@<semver>`), the `LibraryRef` that names one copy of it (`id`, `version`, `sha256`) and the function that reads one from a declaration. A library is a WebAssembly module with no state and no grants, shared by hash between the Web3sites and integrations that carry it; where the copies are kept and how a page is served from them is [`src/main/libraries/`](../main/libraries/) and [`src/loader/serve/library-route.ts`](../loader/serve/library-route.ts).
A site's publisher is `publisher.ts`: what stands for it (account and key, a fixed address, or none), how a read is compared with the one recorded at install, and why an integration was stopped. `package-name.ts` is a package's name, who holds it (an `orivon.` name, only the origin the build lists) and its verified mark.

**What it depends on.** [`src/contracts/`](../contracts/), [`src/broker/policy/`](../broker/policy/) (principals,
origins, the standard-code rules), [`src/standards/`](../standards/) (the conformance report),
[`src/protocols/reserved-names.ts`](../protocols/reserved-names.ts) (the special-use top-level domains, the reserved address schemes),
[`src/protocols/address.ts`](../protocols/address.ts) (`ADDRESSES`, the address table the shell reads the claimed schemes from),
[`src/protocols/protocol.ts`](../protocols/protocol.ts) and [`src/protocols/scheme-claims.ts`](../protocols/scheme-claims.ts) (the address suffix, the scheme shape and the claim a scope holds),
[`src/protocols/iso-3166-codes.ts`](../protocols/iso-3166-codes.ts) (the two-letter labels ISO 3166-1 holds),
[`src/protocols/resolution/progress.ts`](../protocols/resolution/progress.ts) (`lineOf` and `fractionOf`: the cleaning rule for a progress line, and its limits), the type rules of
[`src/standards/type-spec.ts`](../standards/type-spec.ts) (`host-protocol.ts`: what a function name may be) and the `tldts`
package (which top-level domains the public suffix list holds). Nothing else.

**What it must never import.** `electron`, `node:*`, `src/main/`, `src/loader/`, or anything that performs I/O. The
hash of a declaration is computed by the loader and handed in; a file is read and written by `src/main/integrations/`.

**Tied to Electron?** No: pure data and decisions.

**Owner stream.** `broker`, as for [`src/standards/`](../standards/).

**An entry is a row of a key.** A declaration that lists several codes, namespaces, record types or schemes has one
row for each, all with the declaration's `id` (`builtin:<name>` or `<origin>#<declarationId>`), so every change
addresses a row by `{ id, key }`. The principal is one per declaration. The load-order codec and the install
runner read that id.

**Every consumer reads the pinned declaration.** An installed row holds the declaration the person accepted, with
its hash. What a row provides and uses, and what the Integrations page shows, come from that snapshot and never from
the site's current manifest; an update changes the snapshot only when the person accepts it again.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.

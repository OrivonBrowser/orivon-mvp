# `src/main/dev/`: inert, or compiled out of an ordinary build, or gated behind developer mode

**What lives here.** Tooling for tests and developers. Each file's header says what it does and
why it is safe; this table is what turns each one on.

| File | What it does | Gate |
|---|---|---|
| `dev-grant.ts` | Grants a capability from Node code already in the process (Playwright's `evaluate()`) | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time |
| `dev-code-grant.ts` | Gives a site the groups of a standard code, as an Allow on the question would, from Node code already in the process; installed by `dev-grant.ts` | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time |
| `dev-display-chooser.ts` | Stands in for the screen-share picker: a spec binds it to pick the first screen, a tab by address or nothing, and reads back what the gate asked | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time |
| `dev-integrations.ts` | Describes the built-ins a build ships, marks rows as turned off by Orivon and reads the registry of integrations back, so a spec has a set of built-ins it controls | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time |
| `dev-integration-install.ts` | Installs an integration that hosts a page past the one check an ordinary build still makes (that it can run the hosting), moves its row among those of its key, and starts, calls and ends its host with no tab of its site open; the install is the real one, with the question answered Add to browser | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time (`scripts/guards/dev-grant-absent.mjs` looks for its global in an ordinary build) |
| `dev-integration-calls.ts` | The calls a spec of a hosted integration's channel makes: one integration asked through the router or straight at its host's channel, with a depth, a deadline and a moment the asker leaves chosen by the spec; a recording provider of `WEB3_SCORE_0_1`; the waits the status line shows; and the stand-in for the conformance of an integration the install tests through no host of its own, which answers a refusal vector with its refusal. Handed in by `dev-integration-install.ts` | Compiled out with it |
| `dev-page-call.ts` | Calls a function of a hosted page and, when the page throws, carries the error's name and message back instead of the empty object `executeJavaScript` rejects with; used by the two seams that call into a host's page | Compiled out with them |
| `dev-integration-lifetime.ts` | The idle time of an on-demand integration host a suite asks for (`ORIVON_TEST_INTEGRATION_IDLE_MS`), what the lifetime manager says of each host, and a strike counted against one. Handed in by `dev-integration-install.ts` | Compiled out with it |
| `dev-name-changes.ts` | Reads back the counts of how name changes ended, so a spec can compare them with what it did | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time (`scripts/guards/dev-grant-absent.mjs` looks for its global in an ordinary build) |
| `dev-web-fetch.ts` | Names fixture websites (kept by [`../route/public-read/public-read-test-seam.ts`](../route/public-read/public-read-test-seam.ts), which a read of a public page asks) the address check is told a public address for, and the ports beside 443 a page may name, so a spec can read pages served on this computer under names the browser maps to it (a loopback or private address written out is refused as ever); reads back the record of pages read and how many answers are kept | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time |
| `dev-on-the-fly.ts` | Whether a site's own integration skips the check that this build can run the hosting of its entry, so a spec can use a fixture whose hosting a release build does not run yet | Compiled out with the other dev seams |
| `dev-third-party-tunnel.ts` | Makes an installed tunnel integration the active one, or removes it, through the registry service, and reads which tunnel and profile a website has and the last fall back from a removed tunnel; a spec of the third-party tunnel uses it in place of the registry's page | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time (`scripts/guards/dev-grant-absent.mjs` looks for its global in an ordinary build) |
| `dev-found-domains.ts` | Records a domain as found for a carrier, switches or forgets one through the service, and reads the record and the name router's sets and the path of a host, so a spec can prove what a found domain does with no proxy to open one through | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time (`scripts/guards/dev-grant-absent.mjs` looks for its global in an ordinary build) |
| `webauthn-probe-authenticator.ts` | A software WebAuthn authenticator: in-memory P-256 keys, attestation `none`, the hash of the origin's relying party id, user presence and verification set, a rising counter, and a conditional request held until `choose()` | Pure Node; `webauthn-probe-install.ts` is what a tab reaches |
| `webauthn-probe-install.ts` | Answers a tab's probe calls over `WEBAUTHN_PROBE_CHANNEL` from the top frame of a web page only, and leaves `choose`, `credentials` and `pending` on `globalThis.__orivonDevWebauthnProbe` for a spec | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time, and inert without `ORIVON_DEV_WEBAUTHN_PROBE=1` at launch (`scripts/guards/dev-grant-absent.mjs` looks for its names in an ordinary build) |
| `dev-mode.ts` | The one reader of developer mode | `ORIVON_DEV_ORIGINS=1`, set only by `scripts/run/dev.mjs` |
| `dev-publish-gate.ts` | Calls the check before publishing for a page's principal and reads what the scans did, so a spec reaches it before any announce calls it | Compiled out unless `ORIVON_ENABLE_DEV_GRANT=1` at build time (`scripts/guards/dev-grant-absent.mjs` looks for its global in an ordinary build) |
| `eth-resolver.ts` | orivon-ports' developer `.eth` names (one or more labels, so `thelounge.orivonstack.eth` counts; the pattern is shared with `../install/grant-without-install.ts`), for [`../verifier/`](../verifier/)'s resolver rules | Developer mode and `ORIVON_ETH_NAMES_FILE` |
| `score-levels.ts` | Overrides the displayed Website and Delivery level per origin ([`ADR-TBD`](../../../docs/decisions/ADR-TBD-four-risk-levels-and-softening-by-web3-score.md)) | Developer mode and `ORIVON_SCORE_LEVELS_FILE` |
| `local-ddoc.ts` | Whether a local origin serves a DDOC hash tree ([`ADR-0029`](../../../docs/decisions/ADR-0029-sites-publish-their-bundle-hash-tree.md)) | Developer mode |

Developer mode also lets a developer `.eth` origin be granted without installing
([`../install/grant-without-install.ts`](../install/grant-without-install.ts)); a loopback origin
needs no developer mode for that.

**Tied to Electron.** `local-ddoc.ts`, importing `net` lazily, and `webauthn-probe-install.ts`.

**What it depends on.** `node:fs`, `node:crypto` (`webauthn-probe-authenticator.ts`), `electron` (`local-ddoc.ts` and `webauthn-probe-install.ts`; a type in `dev-display-chooser.ts`),
[`../display-capture/`](../display-capture/) (`dev-display-chooser.ts`: the chooser binding and the choice types),
[`../../contracts/`](../../contracts/),
[`../../loader/ddoc-declaration.ts`](../../loader/ddoc-declaration.ts),
[`../install/grant-without-install.ts`](../install/grant-without-install.ts),
[`../browsing/favicon-fetch.ts`](../browsing/favicon-fetch.ts)'s `readCapped`,
[`../../broker/`](../../broker/) (`broker-contracts.ts`, `policy/origin.ts`),
[`../standards/`](../standards/) and [`../integration-host/`](../integration-host/) (the router, the provider book, the call tracker and the host's channel, for `dev-integration-calls.ts`),
[`../../trust/`](../../trust/) (types), the top-level `registry.ts`.

**What it must never import.** Nothing here may have a caller-chosen effect reachable from
`window.orivon`, IPC, or any other renderer-reachable surface. An override only changes what
`../browsing/site-trust.ts` reports; `local-ddoc.ts`'s only effect is one capped GET of a local
origin's own well-known path.

**Owner stream.** `broker`/`loader`. Maintenance only.

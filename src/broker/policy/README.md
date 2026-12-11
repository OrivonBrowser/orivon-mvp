# `src/broker/policy/`: pure decision functions

**What lives here.** The security-critical decisions, as pure functions: capability matching,
private-address classification, path confinement, origin derivation, the update decision table.

**What it depends on.** [`src/contracts/`](../../contracts/), types only, and `tldts` (a pure lookup in the public-suffix list,
which `extension-permission-words.ts` asks whether a wildcard host names a whole top-level name). `pin.ts` also reads the browser's
record types ([`src/standards/record-types/`](../../standards/record-types/), data and a validator, no I/O) and the form an identity may take
([`src/protocols/resolution/records.ts`](../../protocols/resolution/records.ts), pure), to hold a pin's content to them.

**What it must never import.** **`electron`, `node:fs`, `node:net`, `node:dns`, or anything
that performs I/O.** This is what lets `createBroker({ dial, resolve, now, fs, keychain })` run
every capability test against stubs, with no Electron and no network
([`../index.ts`](../index.ts)'s header). An I/O step a decision needs is injected, as `paths.ts`'s
`realpath` is. If you want an `electron` import here, the function is doing two jobs: split the
decision from the effect, and put the effect one level up.

**Durable.** No Electron and no I/O, so it outlives a change of the engine beneath it.

**Owner stream.** `broker`, build step 2.

## Design notes

**[`extension-host-patterns.ts`](extension-host-patterns.ts) is the one Chrome match-pattern
matcher, shared rather than reimplemented.** `matchesHostPattern`/`matchesAnyHostPattern` gate
`chrome.cookies`/`chrome.tabs`/`chrome.webNavigation` host access
([`src/main/extensions/README.md`](../../main/extensions/README.md)) and, through
[`src/main/extensions/dnr/host-permissions.ts`](../../main/extensions/dnr/host-permissions.ts)'s
`createHostAccessChecker`, `declarativeNetRequest`'s own `redirect`/`modifyHeaders` host-access
gate (code-guidelines Rule 3: one matcher, not two that can drift apart on the same grammar).

**[`extension-permission-words.ts`](extension-permission-words.ts) is the one place the words for
an extension's permissions live.** `PERMISSION_WORDS` and `hostWords` are read by
`describeExtensionInstall`, the permission prompt and the details page, so the three never word
one permission differently. `isAllSitesPattern` is also the one answer to 'does this reach every site': `<all_urls>`, a bare
wildcard host, and a wildcard over a whole top-level name or public suffix (`*.com`, `*.eth`, `*.co.uk`, by `isSuffixWildcard`),
which the site-access list refuses for the same reason.

**[`extension-install-description.ts`](extension-install-description.ts) words the install question and nothing else.**
It turns the manifest facts into rows (host access, API permissions, the standards an extension uses, the Web3 Score line) and
reports how far the host access reaches, never how risky that is: the risk of a reach is read from `src/standards/risk-table.ts`
in `src/main/`, because this directory depends on `src/contracts/` alone.

**[`extension-manifest.ts`](extension-manifest.ts)'s `loadableManifest` strips `webRequest*`,
`declarativeNetRequest*` and `nativeMessaging` from the manifest copy Orivon actually loads.**
Why, and what loads the resulting copy: [`src/main/extensions/README.md`](../../main/extensions/README.md)'s Design notes.

**An extension is a principal, and only `extensionPrincipalOf` makes one.** [`origin.ts`](origin.ts)'s `extensionPrincipalOf`
takes the sending frame, the window's main frame and a predicate for "this extension is loaded now", and answers
`chrome-extension://<id>` only when the frame is that main frame, its address is exactly the scheme and a 32-letter id
([`extension-id.ts`](extension-id.ts)), and Chromium's own origin for the frame is the same string (an opaque `null` is
refused). `callerKeyFromSenderFrame` never returns one, so the sites' and apps' paths cannot be handed an extension, and
the transport lets an extension make `use.*` calls only. What an extension asks for is read by
[`extension-orivon-key.ts`](extension-orivon-key.ts): a list of at most 16 standard codes under `orivon.codes`, and nothing else.

**[`pin.ts`](pin.ts) reads two schemes of one pin file, and writes one.** Schema 2 (what `fromBundleTree` writes) names the content an app came from
generically: `identity` in a form of its record type that the record fixes (`cid:<id>`: the one form this build takes), the `type`, how the name led
there (`via`: `content`, `key`, `dnslink`), and the record type the name was read from; a pin is read strictly against the record types' data. Schema 1
(every pin written before) is read with exactly the checks it was written under, and its words are translated by [`pin-format-1.json`](pin-format-1.json),
which no pin written since needs. The held record is one shape either way, so a reader asks `contentCid(content)` and `content.type` and never the
words of a schema. A pin is read from its own file alone: nothing one app's pin holds reaches what another site pins or loads.

**[`bind.ts`](bind.ts) is not a mode flag on `connect.ts`.** `checkConnect` resolves a hostname,
because patterns must be matched against resolved addresses (T12); a bind names a local port, so
there is no name to resolve, no rebinding window and no reason to be async. The grammars are
opposites too (`bind.ts`'s header).

**[`bind-scope.ts`](bind-scope.ts) decides which grants may authorise a bind, and which interface
it opens** (`ADR-0034`). `'local'` may ride `.local` or `.network`, the narrower first; `'network'`
rides `.network` alone. The first grant whose ports cover the port wins and the bind is made
inside its ranges only, so a wider grant beside it never lends ranges to a port the chosen one
does not cover.

**[`own-loopback.ts`](own-loopback.ts) is the exclusion a loopback grant never overrides.** The
loopback listeners Orivon runs (the verifier, held local nodes, route fronts) are kept from pages by
a webRequest gate an `orivon.net` socket never passes, so `connect`, `connectSecure` and UDP send refuse
this machine on those ports after the grant check, and a bind or listen refuses a port held for another
principal. The caller gives the held ports (`CreateBrokerOptions.ownLoopbackPort`).

**[`picker-blocklist.ts`](picker-blocklist.ts) lets the account's own temporary folder through the
system-folder rule.** macOS keeps it at `/var/folders/...`, and `/var` is a symlink into
`/private/var`: a pick is realpath'd before it is checked, so a file the person made in the
temporary folder lands inside a system folder and the app that asked saw a cancellation. The
exemption holds only for a temporary folder that is neither a filesystem root nor an ancestor of a
system folder (`TMPDIR=/var` opens nothing), and it never reaches a private session or the
temporary folder itself, which the rules before it refuse.

**[`derive-p256.ts`](derive-p256.ts): why secp256k1 is not served here.** WebCrypto has no
secp256k1, and hand-rolling variable-time scalar multiplication over the secret behind every
identity is unacceptable. A pure-JS curve library breaks no rule, but it belongs in `src/wallet/nostr/`,
which needs one anyway
([`ADR-0010`](../../../docs/decisions/ADR-0010-key-derivation-frozen-at-v1.md) section Reversibility).
The scalar, frozen by golden vectors, pins the identity either way.

**[`origin.ts`](origin.ts)'s `ORIGIN_BEARING_SCHEMES` is an allowlist, never a denylist.**
`URL.origin` fails silently in two ways a denylist misses. `new URL('file:///etc/passwd').origin`
is the string `"null"`, so every `file:`, `data:`, `about:`, `javascript:` and `magnet:` URL would
share one storage domain and one grant entry. And `blob:https://x.example/u` reports the
legitimate-looking `https://x.example` (so do `ws:`, `wss:` and `ftp:`), for a scheme T13b
rejects. An unrecognised scheme denies. Why `http:` stays: the comment on the constant.
`file:` has no `originFromUrl` origin on purpose: a document opened from this computer is keyed by
`localFileKey` (its empty-host `file:` URL, no query or fragment) and reached through
`isolationKeyFromUrl` and `callerKeyFromSenderFrame`, so a caller that derives a web origin denies a local file.
`isPersistableOrigin` accepts that key, so its grants persist like a website's, keyed to the exact path.

`isSecurePageOrigin` accepts https, a local file key, and http to a loopback host or a localhost name (the browser's secure-context line), and `orivon.pay` refuses any other origin.

**[`update.ts`](update.ts)'s re-consent rule is a subset check over the granted pattern set,
never a comparison of capability kinds** (T19,
[`ADR-0005`](../../../docs/decisions/ADR-0005-apps-are-url-addressed-not-bundled.md)).
`connect: ["api.example.com:443"]` becoming `["*:*"]` requests no new kind, so a kind comparison
installs it silently. The failure mode is "no prompt appeared", which no manual checklist
catches, so `update.test.ts` mutation-tests itself against deliberately wrong implementations.
The two rollback outcomes, and why an acknowledged rollback still runs the ordinary escalation
checks:
[`ADR-0013`](../../../docs/decisions/ADR-0013-rollback-is-warned-and-chosen-not-blocked.md) and
its amendment.

**[`address.ts`](address.ts) is tested exhaustively, because of two properties.** Its failure is
silent: a missed encoding answers `'public'` for an address that reaches localhost, and nothing
downstream re-checks. And it fails closed: anything unparseable is blocked, since it is either a
caller bug or someone hunting for an encoding the table does not know. Why classification and
canonicalisation share one file: `canonicalAddress`'s doc.

**A connect pattern whose host is exactly `localhost` authorises `127.0.0.1` and `::1` at its
port, and nothing else** ([`connect-patterns.ts`](connect-patterns.ts)'s `LOCALHOST`/
`LOOPBACK_LITERALS`). Why this is safe under T12, whose point is that a name is not evidence of
where it leads:

- **`localhost` is never resolved.** `checkConnect` substitutes the two literals and
  `checkLookup` returns them, so no nameserver or hosts file has a say (RFC 6761 section 6.3). Rebinding
  needs an answer somebody else chose; this one is a constant, which is also why
  `connect('localhost', p)` dials only the literals the grant covers.
- **It grants what the two literal patterns would, and the person saw it:** `localhost:8080`
  names this computer as plainly as `127.0.0.1:8080` does, so the consent prompt words it as
  `your own device` and the risk table rates it broad, in whatever spelling `hostMatches` reads as
  `localhost` (`LOCALHOST`, `localhost.`, `[localhost]`), exactly as the literals are.
- **It is narrow.** Another name resolving to `127.0.0.1`, the rest of `127.0.0.0/8` and every
  `*.localhost` name stay refused. `*` still means public unicast only, and `https.connect` is
  unaffected: its patterns match names, and the certificate binds them.

**[`connect-preflight.ts`](connect-preflight.ts) canonicalises an IPv6 request but refuses a
non-canonical IPv4 one.** Why: the comment at the literal check. Both pipelines check and dial the
canonical spelling (`requested`). Patterns are not canonicalised: a manifest must declare a
literal canonically, where a person reads it (`declarableConnectHostRejection`).

**[`connect-src.ts`](connect-src.ts) derives CSP sources, purely.** How the header is assembled,
delivered and refreshed, and what each directive admits:
[`src/loader/serve/README.md`](../../loader/serve/README.md), "What the served bundle's CSP
admits". Two scope gaps no CSP construction closes:

- CSP bounds *names* and `checkConnect` bounds *resolved addresses*, so for a hostname pattern
  the two diverge exactly on DNS rebinding. That, and top-level navigation, which CSP never
  governs, are A42.
- The emitted list is the app's entire `connect-src` allowlist, so an omitted pattern is blocked,
  not uncovered. `tcp.connect: ["*:*"]` has no CSP equivalent and is reported in `omitted`, never
  widened to CSP's bare `*` (A43: widening is the bigger bug). An IPv6 literal is omitted the
  same way (`host-ipv6-literal`).

**`https.connect` feeds the reach directives** (`connect-src`, `img-src`, `font-src`,
`media-src`; A143, A192). `reachSourcesFor` reuses `connectSrcFor`'s logic and emits
scheme-qualified `https://host:port` sources, never `ws:`/`wss:`; a `*` host emits `https:`.
`tcp.connect` contributes bare `host:port` sources to `connect-src` alone.

**[`lookup.ts`](lookup.ts): why a host-only check opens nothing new** (A167, A171).
`checkLookup` matches `hostname` against the host portion of a `tcp.connect` or `udp.send`
pattern the app already holds: no port, no resolved address. Such an app can already make the
broker resolve that host by attempting a connection, since `checkConnect`'s pre-resolve gate
(`couldAnyPatternMatch`) lets a granted host, `*` or a literal through to the resolver before any
port or address is checked, and `authorisedSend` reuses `checkConnect`. So `lookup` hands back a
name-to-address mapping, never the ability to force a resolution the app lacked. A82's
reserved-port carve-out is irrelevant for the same reason: the app knows the port from its own
grant (`app.grants()`) and can replay it through `connect`.

Why `https.connect` is not in that union: `OUTBOUND_CAPABILITIES`'s doc in
[`../capabilities/net.ts`](../capabilities/net.ts). The refusal stays a uniform `'denied'`
([`handle-contracts.md`](../../../docs/architecture/handle-contracts.md) section How much failure detail
an app receives); `describeLookupDenial` of `@orivon/shim` names it for a ported app from
the app's own grants.

**[`paths.ts`](paths.ts)'s confinement verdict is platform-independent.** CI runs on Linux only,
so a verdict that depends on the host OS ships untested to Windows and macOS. The flavour comes
from the root's shape, and everything Windows-specific in a requested path is rejected on every
platform: `..\..\Windows` is a legal POSIX filename, and a security boundary cannot answer
differently depending on where the broker runs.

**[`web-context-result.ts`](web-context-result.ts) walks the value instead of trusting
`JSON.stringify`.** `executeJavaScript` returns its result through structured clone, not JSON
(measured, Electron 44): a `Date` or `Map` arrives as a real instance, `NaN` and `Infinity` as
live numbers, an `undefined`-valued key as present. A `JSON.stringify` check tests a rewritten
copy and passes the original through. A function, symbol, `bigint` or DOM object never reaches
this file: structured clone refuses it, `executeJavaScript` rejects, and
`../capabilities/web.ts` answers `'invalid'`. Depth is bounded because the script is untrusted
input to the broker's own process: a clean `'invalid'`, never a stack overflow.

**An integration's connections are checked against its granted patterns, by the code a site's are.** `connect.ts`, `connect-secure.ts` and `lookup.ts` read the patterns the principal was granted and
have no branch on who holds them: a private or loopback address is reached only when a pattern names it, a name is resolved once and every answer must pass, and only the checked list is dialled
(DNS rebinding). A refusal is `denied`, in the words a site gets, and a principal that holds no pattern reaches nothing. What an integration may reach is its declaration's `capabilities.net`, which
the person accepted at install, never a class of address of this folder's.

**[`principal.ts`](principal.ts)'s `principalKey` is the one key a grant, a handle table and a holder's data are filed under:** a
site's isolation key or an integration's principal as built, and null for an extension's principal, an `internal:` caller and a
string that only looks like a principal. The broker's `canonical`, the handle table and the ledger readers use it, so a
capability reads `ledger.currentGrant(principal, kind)` as for a site with no branch on the holder's kind. Only main builds a
principal; a frame's key that spells one is refused (T3). `isPersistableKey` is the one rule for what may be written to disk.

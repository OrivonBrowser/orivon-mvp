# Capability API specification

> **Status: specified.** Per-method build status is not tracked in this document.
> [`../planning/compatibility-matrix.md`](../planning/compatibility-matrix.md) carries it cell by
> cell, re-derived from the tree, and scores each capability in four columns because a module
> existing is not the same fact as a page being able to reach it. This document says what the
> surface *is*.
>
> Per ADR-0002 this is the highest-care artefact in the repository. The Electron shell is
> tied to one engine; **this interface is not.** Every app ever written for Orivon codes against it,
> and it must survive a change of the engine underneath.
>
> `orivonApiVersion: 0` is the API's version number, not a scope. It explicitly means unstable:
> breaking changes are permitted while it is 0. Once it reaches 1, breaking changes require a major version bump and an ADR.

## Design rules

1. **Mirror Node's API shapes, at the shim rather than underneath it.**
   > **The rule applies to the shim, not to the capability layer** (`ADR-0008`). The durable
   > interface each handle exposes is a WHATWG stream (`handle-contracts.md`), which is not a
   > Node shape. The rule's *purpose*, making `orivon-node-shim` mechanical and tier-2 porting
   > cheap (`app-compatibility.md`), is served exactly there: the shim is where the Node-shape
   > reconstruction happens, one layer above the stream interface this document's handles
   > present. Deviate only where the IPC boundary forces it.
   **Corollary, found the hard way in the spike (`gate-1b.json`): mirror the *whole* surface a
   dependency touches, not the obvious entry points.** `net.isIP` is not a socket operation and
   is easy to omit, but `bittorrent-dht`'s RPC layer calls it before every send. Its absence
   threw a `TypeError` that was caught nowhere in the dependency's own code, so the DHT bound
   its socket and then sent nothing: no error, no warning, silently inert. A shim that mirrors
   only the methods a design doc anticipated will pass every test written against that same
   anticipation and still fail in production against a dependency's actual call graph. There is
   no shortcut for this beyond reading (or running against) the real dependency source before
   calling a shim complete.
   **Related trap, same incident: a polyfilled `process.nextTick` changes error visibility.**
   Node's `nextTick` surfaces an uncaught exception to the process; a naive
   `queueMicrotask`-based polyfill does not route into the same handlers, so an exception
   thrown from inside a `nextTick` callback vanishes instead of crashing loudly. This is exactly
   backwards from what a security-relevant shim needs: a broker-side error should be *louder*
   than Node's default, not quieter. **Both traps are binding requirements; see `handle-contracts.md` section What the shim must do.**
2. **Network operations are async, with no exception. `fs` gets exactly one narrow,
   deliberate synchronous exception.**
   > **Why the exception is `fs`-only** (`ADR-0016`). The async rule is reasoned entirely from
   > `net`: Node constructs sockets synchronously, and across an IPC boundary we cannot,
   > because a dial cannot complete without a DNS round trip that has no honest synchronous
   > answer. That reasoning does not carry over to `fs`, where a local read is
   > sub-millisecond, so the boundary is drawn at the network rather than across both.

   **`net` stays exactly as before: every `orivon.net.*` entry point returns a Promise, no
   exception.** There is no `connect` event and no observable "connecting" state: the
   resolution of the acquisition promise *is* the connect event. The shim reconciles this by
   buffering.

   **`fs` gains one synchronous entry point, `readFileSync`.** Permitted because what an
   async-only `fs` costs is not speed but presence: `readFileSync`/`existsSync`-shaped calls
   are how a ported Node program reads its own configuration, typically from inside a
   dependency the porting developer does not control, and the app throws before it ever
   renders rather than merely running a few milliseconds slower. On the page the mechanism is
   the runtime's synchronous renderer-to-main channel; in a forked child's Worker of a
   cross-origin isolated app it is the Worker waiting in `Atomics.wait` on the page
   ([`src/shim/worker/sync-channel.ts`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/worker/sync-channel.ts)). An app calling `readFileSync` cannot tell which one
   answered it, and never will be able to.

   This is not a general licence to add more synchronous calls where they would be
   convenient. `readFileSync` is the one call a ported app cannot do without at startup; the
   blocking cost is bounded and visible there, and a chatty use of it is the app's own cost
   to pay, not a reason to widen the exception further.

   > **Widened at the shim, not at the contract** (`ADR-0016`'s amendments). The shim offers
   > every path-based `fs` `*Sync` call, on the page and in a Worker (a forked child or a
   > `worker_threads` thread) of a cross-origin isolated app. On the page it rides the same
   > blocking channel `readFileSync` uses, one message per call; in a Worker it rides the
   > shared-memory channel, and a Worker that blocks freezes no page. Both are a registered
   > symbol on `orivon` (`Symbol.for('orivon.synchronous')`), so `orivon.fs` itself still has
   > exactly one synchronous member and nothing was added to the contract. Every call is
   > confined, quota-checked and attributed like its async twin. A call that holds a file
   > handle across calls works in a Worker only, and a Worker with no `SharedArrayBuffer`
   > refuses every one by name.
3. **Handles, not ambient authority.** `connect()` returns a handle; later operations
   reference the handle. Capability is checked once, at acquisition. This avoids TOCTOU and
   avoids re-authorising on every call.
   **A handle must never be transferable.** `MessagePort` is a
   transferable object and `port.on('message')` carries *no sender identity*, so a transferred
   port is a bearer capability: an app could hand a live socket to any origin and the broker
   would see nothing. Handle tables are therefore **per-origin with an ownership check on every
   operation**, and the raw port never leaves the isolated world (see Throughput).
4. **Declare statically, grant dynamically.** The manifest declares what an app *may* ask
   for; the user grants what it *actually gets*. An app can never obtain a capability absent
   from its manifest, even with user consent.
5. **No capability is implicit.** Absence from the manifest means absence, not default-allow.

## Origin: the isolation key

An app's **origin** keys everything: its storage domain, its session partition, its grant
ledger entry, and its derived identity key (ADR-0003, ADR-0005).

- HTTPS-delivered apps use the **standard web origin**: scheme + host + port. Deliberately
  the web's definition, not a new one.
- IPFS- and ENS-delivered apps arrive with build step 6, which settles what they key on
  (CID, ENS name, or a web origin for the name) before the first such grant is persisted.
  *Provisional* until then
- A **document opened from this computer** is its own origin, keyed on its `file:` URL (empty
  host, no query or fragment). Its grants, saved data, `id` keys and `secrets` persist keyed to
  that path, like a website's, with no per-run salt. A moved or renamed file is asked again;
  another file saved at the same path gets what the path held.

> **This definition must be settled before the first grant is persisted.** Changing it later
> invalidates every stored grant and orphans every app's data.

## Manifest

Served alongside the app's frontend assets and fetched before first run. An unknown top-level
field is ignored, and the loader logs a warning naming it. An unknown field anywhere inside
`capabilities` rejects the manifest, and `orivonApiVersion` must match exactly.

```jsonc
{
  "orivonApiVersion": 0,
  "id": "app.orivon.torrent",        // reverse-DNS, informational; origin is the real key
  "name": "Orivon Torrent",
  "version": "0.1.0",
  "entry": "index.html",
  "assets": ["style.css", "app.js"],  // every other frontend file; omit if entry is the whole app
  // NOTE: "publisherKey" does not exist. See "Signing is not in
  // v0" below. Every app is unsigned; integrity rests on hash-pinning, with
  // the site's published hash tree (/.well-known/orivon-ddoc.json) shown as DDOC evidence.

  "capabilities": {
    "net": {
      "tcp": {
        "connect": ["*:*"],                       // host:port patterns, "*" wildcard (any port or range; "*:6697")
        "listen":  { "network": ["6881-6889"] }    // port ranges, split by who may reach them
                                                    // (ADR-0034): "local" (this device only) or
                                                    // "network" (the local network, and the
                                                    // internet if forwarded); a "network" grant
                                                    // also covers "local", so an app never needs
                                                    // both to get the wider reach
      },
      "udp": { "bind": { "network": ["6881-6889"] }, "send": ["*:*"] },
      "https": { "connect": ["*:*"] }   // TLS terminated by the broker (ADR-0017); "*:*" is
                                         // UNLIMITED HTTPS and must render as visibly wide as
                                         // tcp.connect's own "*:*" does (A100)
    },
    "fs": { "quotaBytes": 53687091200 },
    "id": { "curves": ["secp256k1"] },
    "web": {
      "contexts": ["https://www.youtube.com"],  // ADR-0019: run code as that site, in a private, empty
                                                 // session that is never displayed; exact origins only
      "embed": { "origins": ["*"] }             // ADR-0039: show a site inside the app's own page, in a
                                                 // <webview>; exact origins, "*" for any site on the web, or
                                                 // a local pattern such as "http://*.localhost:8080" for pages
                                                 // the app serves from its own listener (ADR-0047)
    },
    "media": { "camera": true, "microphone": true },  // ADR-0032; omit a flag to not ask for it
    "clipboard": { "read": true },                    // ADR-0032
    "secrets": {},                                    // ADR-0033; presence alone is the ask
    "trust": { "score": true },                       // ADR-0058; what the person's Web3 Score provider says
                                                       // about other sites
    "devices": {                                      // ADR-0068; USB HID devices, used through navigator.hid
      "hid": [{ "vendorId": 11415 }]                  // each filter needs a vendorId (0..65535); 16 filters at most
    },
    "bare": {                                         // provisional: a Pear desktop app's worker as a process,
      "worker": { "pack": "workers/", "entries": ["main.js"] }  // for a listed publisher or a loopback page only
    },
    "protocols": ["magnet"]            // shell routes magnet: links to this app
                                       // (first registrant is default; conflicts → user chooses)
  },

  "consentGranularity": "all-or-nothing",  // omitting this line has the same effect; see below.
                                            // "per-capability" lets the person accept some of the
                                            // capabilities above and refuse others.
  "crossOriginIsolated": true,             // serve the app's documents cross-origin isolated, which
                                            // turns on SharedArrayBuffer for a WebAssembly component
                                            // built with threads (ADR-0036); omit it unless needed,
                                            // since an isolated page loses window.opener from its
                                            // popups and sends no credentials with cross-origin loads
  "domain": "app.orivonstack.eth",         // the one ENS name or DNS host the app calls home; see below
  "otherDomains": ["app.orivon.eth"],      // other names that serve this same content; see below
  "support": { "issues": "https://example.com/app/issues" }  // where a person reports a problem; see below
}
```

### `consentGranularity`: who decides whole-or-part, and why it defaults closed

Whether the person is told that accepting only *part* of what an app requests (its network access
but not its filesystem access) may break it is **the app's own declaration to make**, not the browser's.
`Manifest.consentGranularity` is that declaration, `'all-or-nothing'` or `'per-capability'` (`src/contracts/manifest.ts`'s
`ConsentGranularity`).

**Both values ask with the same first-visit panel** (`ADR-0085`): one row and one switch for each capability still
to be decided, all off, and the buttons Grant all and Close. Close keeps the rows switched on, so the app may hold part
of what it declared whichever value it has, and finds out what it actually got from `orivon.app.grants()`. The value
decides one line: an **`'all-or-nothing'`** app, which says its code cannot cope with a missing capability, has the
panel add "This app asked for these together; turning one off may break it." while a switch is off, and the key popup
says the same when a switch there is turned off; a **`'per-capability'`** app, which says it can, has no such line.

**The app declares this, not Orivon**, for a concrete reason, not a preference: only the app's
own author knows which their code can survive. Code ported from Node or Electron was never
written to handle a capability being refused, since it assumes what it asked for exists, the way
Node's own `fs`/`net` do, so a person refusing one of several requested capabilities is not a
smaller version of that app working, it is a crash wearing a different shape. An app written for
Orivon from the start can check `orivon.app.grants()` on purpose and degrade a missing
capability gracefully, so its author is free to offer real per-item control instead.

**Omitting the field means `'all-or-nothing'`.** Every manifest written before this field
existed was written with no knowledge that a partial grant could ever happen, which describes a
ported app exactly, so the safe reading of silence is the one that tells the person so. The cost is a
line of warning on a panel whose switches work all the same.

**One flag for the whole manifest, not one per capability.** The question this answers, can the
app's own code cope with an incomplete grant, is a property of the app as a whole: a ported app
has no code path for a missing filesystem grant any more than for a missing network one, so
splitting the choice per capability would ask an author to answer a question their code does not
actually distinguish.

`docs/open-questions.md` A138 carries the fuller argument. The loader
parses the field (`src/loader/manifest/manifest.ts`), and the first-visit panel reads it:
`src/main/consent/install-consent-panel.ts`'s `describeInstallPanel` adds the together line only for an
`'all-or-nothing'` manifest.
Three update-time prompts (reconsent, capability-widening, rollback) do not yet honour it; see
`docs/open-questions.md` A162.

### `domain`: the one name an app calls home

`Manifest.domain` is an ENS name or a DNS host in the spelling a URL gives a host: lower case,
two labels or more, 253 characters at most, with no scheme, port, path, user, trailing dot or IP
address, never `localhost` and never under `.orivon`. A malformed value rejects the manifest;
absence is allowed. It is **self-asserted**, like `name`.

What it does: the manifest is a leaf of the content address, so a Web3 Score provider's judgement
of a CID covers the `domain` the manifest inside it names, and Orivon counts a judged level only
at the host that name gives (ADR-0056). The same files under another name, or a manifest with no
`domain`, show as unverified and still run; a name that moves to such content cannot be switched
to without the person's Trust & Force confirmation. Ports set it to the name they are published
under.

### `otherDomains`: other names that serve the same content

`Manifest.otherDomains` lists the other ENS names or DNS hosts that serve this same content, such
as `share.orivon.eth` beside the `domain` `share.orivonstack.eth` when both point at one IPNS name.
Each entry has the spelling `domain` has, so a malformed one rejects the manifest. At most 15; the
list is allowed only with `domain`; no entry repeats `domain` or another entry. Absence is allowed,
and like `domain` it is **self-asserted**.

It is not a second home. Installs, updates, grants and storage stay with `domain` and with each
origin (ADR-0056), and Orivon counts a judged level only at `domain`: the same files at a listed
name show as unverified, as at any other name. The list is for a Web3 Score provider, which reads it
to know which names to check and judge; where a judgement applies is the provider's decision, and
the manifest cannot place one (ADR-0118).

### `support`: where a problem is reported

`Manifest.support` is `{ issues }`, and `issues` is one absolute URL written with `https://`, with a host, no user name or
password, no whitespace or control character, and 2048 characters at most. The site-information panel offers it as
"Report a problem" for any site whose manifest declares it, installed or not. A malformed `support` rejects the
manifest with a reason naming `support.issues`; absence is allowed, and a key of `support` a build does not know is skipped.
`mailto:` and `http:` are not accepted. It is **self-asserted**, like `name`.

### `version`: semver, ordering, and what an unparseable one costs

`Manifest.version` is a **semver core plus optional prerelease**, build metadata stripped and
ignored (per semver, `1.2.3+a` and `1.2.3+b` are the same version and neither is a rollback of the
other). Two versions compare by release components in order (missing trailing components are
zero, so `1.2` and `1.2.0` are equal), then by prerelease per semver section 11.3-11.4 (a prerelease
sorts below its release; numeric identifiers sort below alphanumeric ones).

This is not a new rule; it transcribes what `src/broker/policy/update.ts`'s `compareVersions`
already implements, because it backs a security control: `security-model.md` T19's per-origin
**version floor**, which flags any update below the highest version ever installed, so a
validly-hash-pinned *older* bundle is never installed unnoticed (`ADR-0009`).

**A version string that does not parse as semver is treated as below the floor, and fails closed.**
"We cannot prove this is not a replayed older bundle" and "this is a replayed older bundle" must
reach the same outcome, or the floor is bypassed by publishing a version string the parser cannot
order. Consequently: **the app loader must reject a non-semver `version` at first install**, not
only on update: a publisher who ships `"2026-08-26"` needs to find out immediately, not on their
first update when every install is already stuck below an unreachable floor.

**Reaching the floor is a user decision, never a silent one** (`ADR-0013`). A below-floor
version is warned and offered as a **choice** (proceed with the older version, or keep what is
cached) the first time for a given origin, then an ongoing, non-blocking notice on every later
visit once the user has said yes once. The floor itself (`GrantLedger.versionFloor`, A57) only
ever rises, and it is what decides whether an update counts as a rollback at all. The non-semver
case above lands on the same restrictive path: a choice or a notice, never a silent
installation.

**Honesty note on P2P apps.** A torrent app genuinely needs `tcp.connect: ["*:*"]` and
`udp.send: ["*:*"]`, because DHT and peer exchange reach arbitrary hosts. That is close to
unrestricted network access, and the grant prompt must say so in plain words
(*"connect to any computer on the internet"*), not hide it behind a pattern string. This is a
real property of P2P software, and understating it would be the kind of dishonesty the trust
indicator exists to prevent. A wildcard never reaches a reserved port (A82: DNS, mail, SMB, RDP,
IRC and the like) through `*:*` or a range. `tcp.connect` and `https.connect` accept the wildcard
host paired with a port or a port range (`*:6697`, `*:8000-8999`), and `*:6697` reaches that one
reserved port because the pattern names it; `*:6660-6699` still skips 6667 and 6697. The wildcard
host still never reaches a private, loopback or link-local address, whatever the port: for
`tcp.connect` every resolved address is checked, and for `https.connect` the check covers an
address written as a literal, since it never resolves, so a public name that resolves to a local
address is not caught (A245). `udp.send`
accepts the wildcard host only as `*:*`, so a P2P program that resolves names itself names its
resolver, as in `udp.send: ["*:*", "1.1.1.1:53"]`, and a refused datagram is dropped without an
error (A87, A304).

## v0 surface

> **`TcpSocket`, `TcpServer`, `UdpSocket`, `FileHandle` and `IdentityHandle` are fully
> specified in `handle-contracts.md`**: read/write shape, event model, backpressure,
> close/half-close, error taxonomy, revocation. This document names them; that one defines
> them.

```ts
orivon.version                       // => 0

// --- app introspection ---
orivon.app.manifest()                // => Manifest
orivon.app.grants()                  // => Grant[]  (what was actually granted)
orivon.app.requestGrant(cap)         // => Promise<boolean>  (may prompt the user)
orivon.app.onOpenUrl(fn)             // => () => void  (a link the person sent to this app; manifest `protocols`)
orivon.app.requestSchemeHandler(s)   // => Promise<boolean>  (asks to be the default for a scheme; needs a click)
orivon.app.isSchemeHandler(s)        // => Promise<boolean>

// --- net ---
orivon.net.connect({ host, port, signal? }) // => Promise<TcpSocket>
                                          //   aborting `signal` before it settles abandons the
                                          //   dial and rejects 'closed' (ADR-0071); connectSecure too
orivon.net.connectSecure({ host, port, ...tls }) // => Promise<SecureTcpSocket>  TLS terminated
                                          //   in the broker (ADR-0017) under the app's own
                                          //   Node TLS options; connect()'s handle plus the
                                          //   handshake; a SEPARATE grant (https.connect)
orivon.net.listen({ port, scope })   // => Promise<TcpServer>   // .connections: ReadableStream<TcpSocket>
                                      //   scope: 'local' | 'network' (ADR-0034), default 'local'
orivon.net.listenSecure({ port, scope, ...tls }) // => Promise<SecureTcpServer>  TLS terminated in
                                      //   the broker (ADR-0120) under the app's own certificate and
                                      //   key; listen()'s grant, no capability of its own
orivon.net.udpBind({ port, scope })  // => Promise<UdpSocket>   // same scope, same default

// --- fs, rooted at the app's files directory ---
orivon.fs.readFile(path)             // => Promise<Uint8Array>  byte-oriented, no encoding option (A12)
orivon.fs.writeFile(path, data)      // => Promise<void>
orivon.fs.readFileSync(path)         // => Uint8Array  the one synchronous call (ADR-0016); genuinely blocks
orivon.fs.open(path, flags)          // => Promise<FileHandle>
orivon.fs.mkdir / readdir / stat / rm / rename
orivon.fs.userSelected(opts)         // => OS file picker; user's choice IS the consent; needs a
                                      //   user activation, and some folders are refused

// --- identity: app keys (silent, per-origin) ---
orivon.id.publicKey({ curve })       // => Promise<Uint8Array>   derived per origin, no prompt
orivon.id.sign({ curve, payload })   // => Promise<Uint8Array>

// --- identity: named identities (cross-origin BY CONSENT) ---
orivon.id.requestIdentity({ kind })  // => Promise<IdentityHandle | null> — connect prompt
// IdentityHandle.publicKey() : the SAME identity on every site the user connects it to
// IdentityHandle.signEvent(obj): STRUCTURED, never raw bytes — the broker serialises and
//   screens `kind`. Kinds 1/6/7 sign silently; 0, 3, 5, 22242 and any delegation PROMPT.

// --- secrets: one origin-bound, keyring-backed secret (ADR-0033) ---
orivon.secrets.available()           // => Promise<boolean>  false if ungranted, or the seed is session-only
orivon.secrets.encrypt(plaintext)    // => Promise<Uint8Array>  bytes in, bytes out, no encoding option
orivon.secrets.decrypt(ciphertext)   // => Promise<Uint8Array>  'invalid' for bytes this origin's key did not produce

// --- trust: what the person's Web3 Score provider says about other sites (ADR-0058) ---
orivon.trust.websiteScore(address)   // => Promise<{ provider: string | null, level: 1 | 2 | 3 | 4 | null }>
                                      //   the provider's judged Website level for the content `address`
                                      //   names; needs the `trust.score` grant

// --- bare: a Pear desktop app's worker as a process (provisional) ---
orivon.bare.versions                 // => { bare: string } | null  the pinned runtime, known when the page loads
orivon.bare.run(entry, args?)        // => Promise<BareWorker>  a process of this computer, under the pinned Bare
                                      //   runtime; needs the `bare.worker` grant, which the origin decides
orivon.bare.paths()                  // => Promise<{ root, separator }>  the real paths the shim hands the app

// --- web: other sites' documents ---
orivon.web.openContext(origin)       // => Promise<WebContext>  an empty, never-displayed document AS that
                                      //   site (ADR-0019); .evaluate(script) runs one script in it
orivon.web.setEmbedScript(source)    // => Promise<void>  the script that runs first in every page the app
                                      //   shows inside itself (ADR-0039); the pages themselves are
                                      //   <webview> elements in the app's own page, under `web.embed`
```

> **`web.embed` (ADR-0039) is granted like any other capability and used through an element,
> not a call.** An app holding it puts a `<webview>` in its page, with the element's interface as
> Electron defines it (`src`, `loadURL`, `executeJavaScript`, `insertCSS`, `findInPage`, `send`
> and `ipc-message`, muting). The shell decides what the element attaches: the page it shows runs
> in a `persist:` partition of the app's own, sandboxed, with the shell's preload, no `orivon.*`
> and no `<webview>` of its own, and it may load documents only from the granted origins.
> `setEmbedScript` above is the one `orivon.*` call the capability adds.
>
> **A shown page reaches outside itself only through the app** (ADR-0047). A window it asks for
> never opens and a download it starts is cancelled; the element fires `orivon-popup` or
> `orivon-download`, a bubbling `CustomEvent` whose `detail` names what was asked (`EmbedPopup`,
> `EmbedDownload`), and the app decides with its own grants. An app that shows pages it serves
> itself declares a local pattern, `http://*.localhost:<port>` or
> `http://*.<name>.localhost:<port>`: every origin with one label where `*` stands, admitted only
> while the app itself holds a listener on that port, so each site the app serves has an origin
> of its own and no other program's server is ever shown. `"*"` may be listed with other
> entries. A shown page's link to a scheme the browser does not know is never offered to
> another program; the element's own `will-navigate` names it. One shown page reaches its app
> with at most 20 notices a second, and the rest are dropped. A page shown from a local pattern
> is closed when the app's last listener on its port closes.

> **`trust.score` (ADR-0058) lets an app ask the person's Web3 Score provider about other
> sites.** It is granted like any other capability, on visit, under the app's
> `consentGranularity`, and the call checks what was granted, not what the manifest declares;
> ungranted, `websiteScore` rejects `denied`. `address` is what a page would open: an
> `ipfs://<cid>` address, `https://<name>.eth`, or a bare `<name>.eth`, each with an optional
> path. The answer is the provider's own judged level for that content, `1` to `4`, with the
> provider's name; the page applies the shield's display rule itself, and nothing here changes
> what Orivon shows or what a capability warning says. `level` is `null` when the person has
> chosen no provider (nothing is fetched then, and `provider` is `null` too), when the provider
> holds no evaluation of that content or does not answer, and for an address that does not name
> content. A lookup that fails resolves `null`, never an error: a provider that did not answer
> is not the page's fault. A value that is not a string rejects `invalid`; an origin asking
> faster than the broker allows rejects `limit`.
>
> **A page's questions are kept apart from the shell's own.** They share no cache with the
> shell's Web3 Score lookups or with any other origin's, so timing an answer reveals nothing
> about the sites the person has opened. The provider sees the same hash-bucket requests
> `web3-score-provider.md` describes, now also when an app asks, and the grant says so to the
> person. This bounds this build of Orivon.

> **`devices.hid` (ADR-0068) lets an app use the USB HID devices its manifest names, through the
> web-standard `navigator.hid` in its own page.** There is no `orivon.*` member: Chromium does the
> device I/O, and Orivon owns the gates. The manifest declares up to 16 filters,
> `{ vendorId, productId?, usagePage?, usage? }`, each integer 0 to 65535; `vendorId` is required,
> so there is no grant for "any HID device", and `usage` needs `usagePage`. A grant's patterns are
> one canonical string per filter, the fields it names in the order `vendor`, `product`,
> `usagePage`, `usage`, each as four lowercase hex digits (`vendor=2c97,product=4011`). The grant is
> asked on visit with the other kinds, and its row names the vendors and says each device is asked
> again. Holding it does not make a device usable: a device is offered to the app only if a filter
> matches it, and it is usable only after the person approved that specific device for that
> origin, either in a chooser when the app calls `navigator.hid.requestDevice()` or in a question in
> the app's tab ("connect this device?") when the app only calls `navigator.hid.getDevices()` and a
> matching device is plugged in. An approved device is remembered for the origin until the person
> removes it, and revoking the grant forgets them all. WebUSB and Web Serial stay unavailable, and
> so do web contexts and child hosts. An ordinary website, with no manifest and so no grant, uses
> `navigator.hid.requestDevice()` the way it does in Chrome: Orivon's chooser opens, the pick is
> the approval and is remembered for the site until removed in Settings, and the site is never
> asked at `getDevices()` time. In this build the kind is declared in the contracts and the loader
> does not accept `devices` yet, so no device is offered to any app.

> **`bare.worker` (provisional) is decided by where a page is served from, not by a question per app.** A page published
> under a key on the allow-list holds it with no question; a page on a loopback address is asked under the highest
> warning, each session and again after its last page closes, and allows with two presses; every other origin is refused `denied`. It is the one capability
> whose use runs outside the broker, so no host pattern, quota or per-grant revocation applies to the process it starts.
> Section `orivon.bare` specifies it.

> **`media.camera`, `media.microphone` and `clipboard.read` (ADR-0032) have no `orivon.*` entry
> point of their own.** They are Chromium platform permissions (`getUserMedia`,
> `navigator.clipboard.readText`/`read`), not broker calls: the manifest declares them and the
> grant ledger governs them for an app exactly as it governs any other `CapabilityKind`, but the
> app *reaches* them through the ordinary web platform API, the same way it always would on
> plain Chrome. An ordinary website, with no manifest, asks for the identical two web-platform
> APIs and gets a per-site browser prompt instead of a grant -- see `security-model.md` and
> `src/main/sessions/README.md` for the mechanism.

> **No raw signing oracle for named identities.** Signing arbitrary bytes
> silently after one connect would let a compromised client wipe the follow list
> (kind 3), delete posts (kind 5), replace the profile (kind 0), or authenticate as the user to
> relays (NIP-42, kind 22242), and `ADR-0003` excludes export/backup, so the user cannot
> rotate. `signEvent` is also what NIP-07 clients actually call.
> Decrypt (`nip04`/`nip44`), if offered at all, is a **separate grant** from signing.
> Derive a distinct secret per `(label, curve)` with length-prefixed HKDF: one scalar reused
> across two schemes voids the security argument for both.

### `connectSecure`'s TLS options

`connectSecure` takes Node's own `tls.connect` options, and `handle-contracts.md` section TcpSocket
defines the `SecureTcpSocket` it returns. By default the broker validates the certificate chain
against the runtime's built-in roots and the certificate against `host`, and checks `host`
against the `https.connect` grant by name: that verification is what binds the name to whoever
answered. An option that removes the binding (`rejectUnauthorized: false`, the app's own `ca`, a
`servername` other than `host`) makes the broker also resolve `host` once, require every answer
to pass `connect()`'s address rule (`security-model.md` T12), and dial only the address it
checked, so no option widens what a grant reaches.

```ts
/**
 * `orivon.net.connectSecure`'s argument. Every field past `port` is
 * optional and carries Node's own `tls.connect` meaning under Node's own
 * name, except `alpnProtocols` (Node's `ALPNProtocols`). PEM values are
 * strings and binary ones `Uint8Array`, and each is bounded in size: an
 * oversized or malformed option rejects the call with `'invalid'` naming it.
 * Key material serves this one connection only: it is never written to disk
 * and never logged.
 */
interface SecureConnectOptions {
  readonly host: string
  readonly port: number
  /**
   * Default true. `false` completes the handshake whatever the certificate
   * says, and the connection is then ENCRYPTED BUT UNAUTHENTICATED: anyone
   * on the network path can impersonate the server, read everything and
   * change it. That is the app's own choice, made in its own code (Electrum
   * servers, LND nodes and LAN services commonly present self-signed
   * certificates), and nothing the person granting the app was shown.
   * `SecureTcpSocket.authorized`/`authorizationError` still report what
   * verification found.
   */
  readonly rejectUnauthorized?: boolean
  /**
   * Trust anchors in PEM, one per string or several concatenated. They
   * REPLACE the runtime's built-in roots for this one connection, exactly as
   * Node's `ca` does; an app that wants both passes both.
   */
  readonly ca?: string | readonly string[]
  /** A client certificate chain in PEM, presented when the server asks for one. Paired with `key`; `pfx` is the alternative. */
  readonly cert?: string
  /** The private key for `cert`, in PEM. */
  readonly key?: string
  /** A PKCS#12 bundle holding a client certificate and its key. */
  readonly pfx?: Uint8Array
  /** Decrypts `key` or `pfx`. */
  readonly passphrase?: string
  /**
   * The name sent as SNI and verified against the certificate, when it
   * differs from `host`. Absent, it is `host` when that is a name; `''`
   * sends no SNI and verifies against `host`. Never an address literal.
   * What the connection reaches is decided by `host` alone.
   */
  readonly servername?: string
  /** Protocols offered through ALPN, most preferred first (`['h2', 'http/1.1']`). The one agreed is `SecureTcpSocket.alpnProtocol`. */
  readonly alpnProtocols?: readonly string[]
}
```

### `listenSecure`'s TLS options

`listenSecure` opens a listener as `listen` does and takes the options of Node's `tls.createServer`
that the broker honours, under Node's names except `alpnProtocols` (Node's `ALPNProtocols`).
[`ADR-0120`](../decisions/ADR-0120-an-app-serves-tls-on-its-own-listener-terminated-in-the-broker-with-its-own-certificate.md)
holds the decision. The app supplies its own certificate and key (`cert` and `key`, or `pfx`);
without one the call rejects `'invalid'`, as it does for an oversized, malformed or unknown option,
naming the option and never its value. The key crosses to the broker once, is held only in the
listener's TLS context for the listener's life, and is never written to disk, logged or reported.
The grant is `listen`'s own, `tcp.listen.local` or `tcp.listen.network` by `scope`: TLS on top
changes nothing about who can reach the port. `handle-contracts.md` section SecureTcpServer
defines what the call returns.

```ts
/**
 * `orivon.net.listenSecure`'s argument: `listen`'s `port` and `scope`, and
 * the TLS options of Node's `tls.createServer` that the broker honours...
 */
interface SecureListenOptions {
  readonly port: number
  /** `listen`'s `scope`, with its default (`'local'`) and its grant. */
  readonly scope?: BindScope
  /** The server's certificate chain in PEM. Paired with `key`; `pfx` is the alternative. */
  readonly cert?: string
  /** The private key for `cert`, in PEM. */
  readonly key?: string
  /** A PKCS#12 bundle holding the server's certificate chain and its key. */
  readonly pfx?: Uint8Array
  /** Decrypts `key` or `pfx`. */
  readonly passphrase?: string
  /** Trust anchors in PEM for the certificates CLIENTS present; they REPLACE the built-in roots, as Node's `ca` does. */
  readonly ca?: string | readonly string[]
  /** Default false. `true` asks each client for a certificate. */
  readonly requestCert?: boolean
  /**
   * Default true, meaningful only with `requestCert`: a client whose certificate fails
   * verification is refused at the handshake and never reaches the app. `false` lets it
   * through with `authorized: false` and `authorizationError` set.
   */
  readonly rejectUnauthorized?: boolean
  /** Protocols the server accepts through ALPN, most preferred first. */
  readonly alpnProtocols?: readonly string[]
}
```

Not offered in this version: several certificates chosen by SNI, replacing the certificate of a
running listener, and session-ticket and resumption options.

### `orivon.bare`: a Pear desktop app's worker as a process (provisional)

`orivon.bare` starts the Bare worker of a Pear desktop app as a process of this computer, under a Bare runtime Orivon
pins, until the WebAssembly worker replaces it.
[`ADR-TBD-a-listed-publishers-app-may-run-its-bare-worker-as-a-process`](../decisions/ADR-TBD-a-listed-publishers-app-may-run-its-bare-worker-as-a-process.md)
holds the decision and its cost. **Everything here is provisional**: the member, the `bare.worker` capability and its
three limits are called only by the Node shim, and go away on the day the WebAssembly worker is the default. An app
written for Orivon never needs it. `handle-contracts.md` section BareWorker defines the handle `run` returns.

```ts
interface OrivonBare {
  /** The pinned runtime's versions, a plain value known when the page loads; null where no runtime is pinned. */
  readonly versions: Readonly<{ bare: string }> | null
  /**
   * Start `entry`, a path relative to the worker pack and one of the manifest's `bare.worker` `entries`, under
   * the pinned runtime. `args` reach the worker as `Bare.argv.slice(2)`.
   */
  run(entry: string, args?: readonly string[]): Promise<BareWorker>
  /** The real absolute paths the shim hands the app under this grant. */
  paths(): Promise<BarePaths>
}

interface BarePaths {
  /** The real folder `orivon.fs`'s root `/` is on, for this origin. */
  readonly root: string
  /** The platform's separator, for joining paths a worker receives. */
  readonly separator: '/' | '\\'
}
```

**The origin decides the grant, and nothing else does.** The manifest declares `capabilities.bare.worker`, a pack folder
and the entries of it that may be started; whether the page holds the grant depends on where it is served from.

| Origin | What it gets |
|---|---|
| `https://<label>.ipns.orivon`, published under an IPNS key on the allow-list | The grant, with no question, on the first start and after every update of the app. The person sees a granted row in the site's permissions and may turn it off; that "off" is stored and the list never turns it back on. In a private window it is off (`'denied'`) until the person turns it on there |
| A loopback origin: `http://127.0.0.1:<port>`, `localhost`, `[::1]` | A question, whether or not the developer's key is listed, under the highest warning Orivon shows, and allowing takes two presses. A yes covers the pack folder and entries shown, and lasts until the origin's last page closes (a reload keeps it) or the session ends. A no stands until the page that asked is loaded again |
| Any other origin: an IPNS key off the list, an ENS name (even one whose content hash is a listed key), an https site, a local file | `'denied'`, with no question |

The allow-list is one file at one IPNS name compiled into the build, read again every hour; a copy that could not be
refreshed stands for 24 hours and then the feature is off until a read succeeds. The grant of a listed key is derived
from the list at each start and never stored, so a key that leaves the list loses it, and its workers stop, at the next
fresh read. A build with no list has every IPNS origin refused and loopback working.

**Gates, in this order.** Each refuses with an `OrivonError` whose message names the gate. `paths()` goes through 1,
3, 4 and, for its manifest, 5, then asks as 7 does; `run` goes through all of them.

1. The origin is one of the first two rows above and, for a listed key, the person has not turned the row off:
   otherwise `'denied'`.
2. The arguments are a list of strings without a NUL, within their limits: otherwise `'invalid'`.
3. No tunnel or proxy route applies to the app, for a listed key too: the process dials the network itself, outside the
   broker and the tunnel, so a start under one would show the person's address. Otherwise `'unavailable'`.
4. The platform is supported and the pinned runtime's size and SHA-256 verify, checked before every start: otherwise
   `'unavailable'`.
5. The manifest declares a `bare.worker` pack folder, and `entry` is one of its `entries`: otherwise `'invalid'`.
6. The app runs fewer than `LIMITS.bareWorkers` workers, those still starting included: otherwise `'unavailable'`.
7. For loopback, the person allowed it: otherwise `'denied'`. Nobody is asked about a start that an earlier gate refuses.
8. The pack passes the checks below: otherwise `'invalid'`.

The route, the grant and the listing are looked at again before the process starts, and the grant and listing once more
after it: a worker whose authority went while it started is stopped and the call refused.

**The worker pack** is a folder of the app's bundle holding `pack.json` and the files it lists:

```json
{ "format": "orivon-bare-pack/1", "files": [ { "path": "workers/main.js", "bytes": 1234, "sha256": "<hex>" } ] }
```

Orivon reads `pack.json` from the installed bundle for an IPNS origin, and over HTTP from the page's own server for a
loopback origin, and refuses a wrong `format`, a `path` that is absolute, holds `..`, a backslash or a NUL, or repeats
another, and a pack past `LIMITS.barePackMaxFiles` files or `LIMITS.barePackMaxBytes` bytes. It then reads each file,
checks its bytes and hash, and writes it as a regular file, never following a link, under
`<user data>/app-data/<origin hash>/native/<sha256 of pack.json>/`, beside the app's `files/` folder (the root of
`orivon.fs`) and never in it,
so the app's own writes cannot change a pack. A folder that is complete is reused, its files hashed again the first time
a run of Orivon uses it. Only an `entries` path inside that
folder is started. A loopback pack is never pinned: what runs is what the page's server answers at that moment.

**What the process is.** `[entry, ...args]` under the pinned runtime, never detached, with the person's own rights: the
whole disk and the whole network, no host pattern, private-range refusal or quota applying to it. Its environment is
minimal and Orivon's own, never inherited, and nothing the app can set; its working directory is in the pack. Its
connection to the page is raw bytes over file descriptor 3, and three more streams carry its standard input and output.

**`paths()` is how the page learns real names.** The shim hands an app `/orivon/app` for home, `userData` and temp;
under this grant it hands real paths instead, so that a path the page computes means the same thing to the worker, which
cannot read the page's messages to translate them. The page then learns the real name of the folder, the operating
system's user name included, only under this grant.

> **A worker is not under the broker.** This is the one capability that runs code outside every rule above. A listed
> publisher's app, and every update of it, runs a program with the person's full access and no question, and the
> allow-list's own key is the feature's single point of compromise; a loopback page is guarded by its prompt alone.
> `security-model.md` (`subprocess`, T-TBD) and `egress.md` (section The Bare worker) say what is given up. This
> bounds this build: the ADR names the day the grant is removed.

### Secure connect, and why routed `fetch` needs no capability of its own

`net.connectSecure` above is the whole of ADR-0017's capability surface. The other two parts
of that decision (the page's own `fetch()` reaching a granted host, and an app being able to
set headers a page normally cannot) are **compatibility-layer work, not a new capability**,
confirmed rather than assumed:

- The FreeTube reconnaissance (`orivon-ports`'s `docs/freetube-recon.md`) found that app's entire
  network layer is 32 ordinary `fetch(` call sites, made to work only because its Electron
  main process rewrites outgoing headers (`Origin`, `Referer`) before they leave the process.
  That rewriting has to happen somewhere trusted; it does not need a new grantable capability
  to do it, because the trust boundary it needs already exists at `net.connectSecure`, where an
  HTTP/1.1 client built over that byte-oriented socket can set any header on the request it
  constructs, the same way the shim's `http`/`https` modules do.
- Routing the page's global `fetch` to that HTTP client for granted hosts, and reconstructing
  a `Response` from what comes back, is the compatibility layer's job (the routed `fetch`),
  the same "bytes and streams underneath, familiar shapes one layer up" split
  ADR-0008 already draws for `net` and `fs`. Nothing about *routing* `fetch` or *choosing a
  header* needs the broker to know what HTTP is; it only needs to hand back a plaintext
  duplex for a hostname it has already verified, which `connectSecure` already does.

**So: no `orivon.*` entry point for `fetch` or for HTTP headers, and none is missing.** This
is a confirmed finding for Phase 1, not an oversight; see this repository's build queue,
Phase 3 items 3.3-3.4, for where the HTTP client and the `fetch` routing are actually built.

### Two kinds of identity

Per-origin keys alone **cannot support Nostr**: an npub must be the *same* across every client
site, or follows, posts and identity fragment per client, and per-origin keys would issue a
different Nostr identity to snort.social and noStrudel. So `id` yields two distinct things.

| | **App keys** | **Named identities** |
|---|---|---|
| Scope | one origin, silent | cross-origin **by design** |
| Consent | none needed, since it cannot link users across apps | connects automatically on a Web3 Score Level 4 site; elsewhere a one-click or broker grant per site, revocable. A value-bearing action always prompts |
| Backing | `derive(seed, "app", origin)` | `derive(seed, "identity", identityId)` |
| Consumer | app-internal crypto | `window.nostr` (NIP-07), future wallet connect |

**What `origin` and `identityId` are, precisely** (`ADR-0010`). Both
are frozen into a key that Orivon cannot yet export, back up or migrate (`ADR-0003`), so two
spellings of one of them are two different identities, permanently.

- **`origin`** is the *canonical* origin, as produced by `originFromSenderFrame()` in
  `src/broker/policy/origin.ts`. **Not** `URL.origin`: the two genuinely disagree, since A14
  strips a trailing DNS dot and `URL.origin` does not. And **not** the bare `originFromUrl()`
  underneath it: the frame variant denies when the committed URL and the frame's own origin
  disagree, and skipping that gives a sandboxed opaque-origin document the embedder's grants and
  identity key (T3, T13b). For a document opened from this computer the key is its `file:` URL,
  so a moved or renamed file has other keys.
- **`identityId`** is **opaque and broker-generated, never a user-typed name and never derived
  from one.** The user-visible label is stored beside the identity, not used to derive it.
  Otherwise renaming an identity, or merely changing its case, destroys the npub with nothing to
  restore from.

The connect rule for named identities, wallet accounts included, once they are built (they are
not: A111): they connect automatically only on a site at Web3 Score Level 4 (trustless); on any
other site a one-click or broker grant is asked first; a value-bearing action (a signature that
moves money, a send) always prompts, on every site.

`window.nostr` semantics, once named identities are built: injected in ordinary tabs; first
`getPublicKey()` per site connects under the rule above; after connecting, signing is silent for that site (per-event prompts would
make Nostr unusable). Presence of `window.nostr` is fingerprintable, as it is of every NIP-07
extension; the *data* is what sits behind consent (`security-model.md` T16).

### Deliberately **not** built
- **`subprocess`.** No tier-3 app is ported yet (Bisq is a later direction), so it buys nothing and costs
  the largest attack surface in the design. A ported app's child processes and native modules run
  as WebAssembly in its own tab instead, under the grants it already holds, so they need no
  capability of their own (`ADR-0040`). The one exception is `bare.worker`, provisional and decided by
  the page's origin: a Pear desktop app's Bare worker as a process (section `orivon.bare`).
- **WebUSB and Web Serial.** No ported app needs either, and a device capability is a large attack
  surface. Only `devices.hid` exists (below).
- **Raw sockets / ICMP.** No use case, and unreachable from WASM later anyway.

> **Narrower than ADR-0002.** That ADR says `subprocess` and `hid` are "not grantable to
> unsigned apps". `subprocess` is absent from the API entirely, for signed apps too, apart from `bare.worker` above. `hid` is one
> declared grant (`devices.hid`) that every app may hold, whatever its origin, because each device is
> asked again and a filter always names a vendor.

### Signing is not in v0

("v0" here is the API version number.)

`ADR-0002` posits signed and unsigned trust tiers; `ADR-0005`'s amendment keyed silent updates
on a publisher signature. **Neither is built.** Three reasons, from the audit:

1. **The tiers were already capability-identical.** Their only stated difference was
   `subprocess` and `hid`, and this spec gives neither on a tier basis: `subprocess` is absent
   for every app and `hid` is open to every app. The distinction cost real work and bought nothing.
2. **Nothing specified or scheduled the mechanism.** No signature format, no covered bytes, no
   detached-signature location, no key generation, no tooling, and no build step. As written,
   `publisherKey` was a self-asserted string inside the very document it was meant to
   authenticate, fetched from the host it was meant to defend against.
3. **It would have marked every first-party app UNSIGNED.** With no signing pipeline every
   first-party app is unsigned, and `ADR-0002` mandates unsigned apps be marked in the tab *and in
   every grant prompt*, so each would show a red UNSIGNED badge beside "connect to any computer
   on the internet."

**What ships today:** hash-pinning (TOFU on the bundle) as the integrity mechanism, with
**no UNSIGNED badge anywhere**, because "unsigned" is not a distinction when everything is.
Signing returns when a second publisher exists, which is also when prompt fatigue, its stated
justification, first becomes possible.

### Rules that apply to every app, signed included
- `fs` is confined to the app's files directory. `..` traversal is rejected. Outside access
  exists only via `fs.userSelected`.
- `fs.userSelected` opens a picker only during a user activation in the calling page (a click or
  key press a moment before, as the web's own pickers require); called without one, it rejects
  `denied` and shows nothing. The picker refuses a folder that is the browser's own data
  directory, lies inside it or contains it, a filesystem root, or the home folder itself: it says
  why, and the call resolves as a cancellation.
- `net` requires manifest-declared patterns, surfaced verbatim in the grant prompt.
- `id` app keys derive per origin silently; **named identities** are cross-origin only through
  the connect rule above. In both modes the seed is never exposed and raw key export is
  not a capability at any tier.
- `secrets` derives its own key from that same seed, per origin, with a distinct salt from `id`'s
  (`ADR-0033`); an app never holds, and cannot derive, the seed itself.
- The app's **code cache is read-only to the app** (ADR-0003). An app that could rewrite its
  own code would escape the manifest its grants were issued against.

## How a URL becomes an app

A normal page stays a normal page. An origin becomes an app when a manifest is found at
`https://<origin>/.well-known/orivon.json`, which runs the ADR-0005 flow (fetch → cache → pin).
The site's published hash tree, `/.well-known/orivon-ddoc.json`, is fetched beside the manifest
and kept with the pin as DDOC evidence; it decides nothing about the install (`ADR-0029`).
Consent is then asked once, before the app's own code runs, for the app's whole declared
capability set (`ADR-0012`).

**A `.eth` name delivers an app the same way.** `https://<name>.eth` is an origin like any other
(`ADR-0030`): a light client proves what the name's contenthash points to, the verifier fetches
that content from IPFS and hashes every block against its CID, and only then is anything served.
The manifest, the one question and the pin are unchanged, except that the manifest is read on the
first request, through the verifier, with no hint (`ADR-0074`); the pin also records the CID, which
anchors the site's DDOC off its host (`ADR-0029`).

> **Never probe automatically.** Three independent audits flagged this: an unsolicited request
> to every origin the user visits is an active, attributable *"this visitor runs Orivon"*
> signal, sent from a privacy-branded browser to an audience that reads its own traffic. That
> is strictly worse than the `window.nostr` fingerprint accepted in T16, and it costs a request
> per navigation.
>
> **Discovery is therefore:** a `<link rel="orivon-manifest">` hint in HTML already
> delivered, with zero extra requests. The well-known path is fetched *only after* seeing that hint
> in a page the browser is already loading, never speculatively.
>
> **An address the verifier serves is read without a hint** (`ADR-0074`): its manifest is a file
> of the content its name proves, read through the verifier on the first visit, not a request to a
> site's server.

> **There is no "open as app" action.** The two discovery paths above are the only triggers. A
> Web3site is not a separate category of thing a user "converts" a normal website into; it is the
> same URL, the whole time. Once a manifest is found, the browser downloads its declared files
> beside the one question it asks, with no dialog of their own, the same way an ordinary browser
> caches an ordinary page's own assets, because caching inert files is not itself a capability;
> nothing is pinned until the person grants (`ADR-0076`). `ADR-0012` carries the
> reasoning, including a known, currently-unmitigated gap (no cross-app disk quota, no cleanup
> of superseded versions, `docs/open-questions.md` A57/A58).
>
> A grant is keyed on `(origin, capability, pattern set)` rather than "the whole manifest,
> once", per `Grant`'s own doc comment (`src/contracts/manifest.ts`): the SAME hash can be
> revisited with zero prompts once its capabilities are already granted, and only a changed hash
> (a new version) or newly-requested authority ever asks again.

**The grant prompt must be origin-first.** Any origin can serve a manifest, and `name`/`id` are
self-asserted, so a hostile site can present itself as "Orivon Torrent" with an identical
prompt. Required layout: the **origin** is the largest, primary, non-app-controlled element;
the app-supplied `name` is visibly subordinate and marked as claimed by the site; an `id`
collision with an installed app is surfaced explicitly (`security-model.md` T18).

**Hosting note:** `/.well-known/` is host-scoped, so serving first-party apps from
`<account>.github.io` puts them on **one origin shared with every other repo on that account**:
one grant set, one storage domain, one derived key. First-party apps need a dedicated hostname
that serves nothing else.

Protocol routing (`"protocols": ["magnet"]`) is what lets a magnet link reach a torrent app.
It requires its own user prompt (manifest declaration alone never wins the default), and the
URI is validated against a strict grammar before it touches any other code
(`security-model.md` T23).

## Throughput

Per-message Electron IPC is too slow for torrent-rate data. Sockets therefore carry their
data over a dedicated **`MessageChannelMain` port** per handle, rather than through the main
IPC channel. Control operations (open, close, options) use normal IPC; bulk bytes use the port.

> **Security rule, not an optimisation detail: the raw port never crosses into the main
> world.** The preload holds it in the isolated world and exposes only `contextBridge` closures
> (`socket.write(buf)`, `socket.onData(cb)`). Transferring the port to the page, the obvious
> move when optimising for throughput, hands a raw socket to anything the page can reach
> (`security-model.md` T17). `contextIsolation: true` is what makes this free. **Any throughput
> measurement has to go *through this wrapper***, since that is the path the product ships.

**Throughput is not the constraint.** The wrapper moves ~310 MB/s main to renderer (measured
below) against the 1-5 MB/s 1080p needs. What decides a torrent app is whether a renderer bundle
fetches *ordinary* (non-WebRTC) torrents at all, and whether the tree stays free of native
modules; the week-0 spike measured it. If renderer-side networking cannot carry it, the fallback
is an Electron **`utilityProcess`**, not the main process.

### Measured, 2026-08-25: spike gate 0 (`planning/spike-results/gate-0.json`)

Electron 44.0.0 / Chromium 152, Linux x64, through the `contextBridge` closures rather than a
raw port, so this is the path the product can actually ship.

| | Result |
|---|---|
| Byte fidelity, renderer → main | **Exact** at 64 KB, 256 KB and 1 MB |
| Byte fidelity, main → renderer | **Exact** at all three sizes |
| Throughput, renderer → main | **1134.8 MB/s** |
| Throughput, main → renderer | **313.4 MB/s** |
| **Transferable `ArrayBuffer`, renderer → main** | **UNAVAILABLE** |

**[electron#34905](https://github.com/electron/electron/issues/34905) reproduces, and it is
worse than "can lose its payload".** Passing an `ArrayBuffer` in the transfer list of
`MessagePortMain.postMessage` renderer → main **does not throw and does not corrupt; the
message never arrives at all.** Silent, total loss, at every size tested, and an un-timed reply
promise waits on it forever.

Two consequences:

1. **Do not use transferables on this path**, and do not treat them as an optimisation held in
   reserve: they are not a fallback for a throughput shortfall. It does not matter, because
   structured clone *copies*, and copying already runs 60-200x faster than the 1-5 MB/s that
   1080p streaming needs.
2. **Any reply-carrying protocol over `MessagePortMain` needs a timeout**, because the failure
   mode of this transport is silence, not an error.

**`MessagePortMain` has no documented backpressure**, so without flow control of its own a fast
swarm would grow renderer memory without bound. `handle-contracts.md` section TcpSocket "Backpressure:
a credit window" is that flow control: a byte-credit window on top of `ReadableStream`/`WritableStream`
(`ADR-0008`), with the broker stopping the underlying OS socket read once credit is exhausted
rather than buffering in the main process.

**Media delivery.** Not MSE, and not a localhost HTTP server. Serve pieces to
`<video>` over a **range-capable custom scheme** (`protocol.handle()` returning a streaming
`Response`), or webtorrent's Service-Worker `createServer({ controller })`. Both are
renderer-local and origin-scoped, so **no other local process can reach them**, which is
stronger than guarding a localhost server with a token (T15). Chromium then provides seeking and
track selection for free. MSE is the *worse* option: it needs fMP4 the torrents do not contain, and it forces
hand-implemented seeking.

**Playback is MP4/H.264 only.** MSE cannot demux Matroska and neither can Chromium's `<video>`, so
MKV has no path at all without a remuxer, and is deferred post-launch (`libav-wasm`, pure-WASM).
Stock Electron ships H.264/AAC, so nothing extra is needed; HEVC is hardware-decode-only and is
out. The limitation is stated in-product, not hidden.

## Why this survives a change of engine

Apps call `orivon.net.connect`. Underneath, that is:

| phase | implementation |
|---|---|
| now | Node `net.Socket` in the main process |

A change of the engine underneath would not be visible to an app already written. That property,
not Electron, is what the interface is built to keep.

## Open items: provisional defaults, not yet confirmed

These are `open-questions.md` A9. Each has a default below, and the build proceeds on it unless
and until it is overruled. All three are decidable during build step 2 and cheap to change before any
third-party app exists.

### 1. Is `net.listen` grantable to unsigned apps? → **Yes, with constraints**
Listening accepts arbitrary internet input into code the user did not vet. But it is not
arbitrary code execution, and it is the same exposure as running any P2P client. Denying it
would make P2P apps second-class in developer mode, which undercuts the permissionless value
that put developer mode in `ADR-0002` in the first place.

**Default:** grantable to unsigned apps, subject to:
- a **declared port range** in the manifest, with `"*"` rejected for `listen`;
- **privileged ports (<1024) denied outright**, at every tier;
- a distinct, more serious prompt than `connect`, because the user is opening a service, not making
  an outbound call, and the wording should say so.

### 2. Grants keyed per origin, or per origin + manifest version? → **Per (origin, capability, pattern set)**
Manifest-versioning every grant is noisier than it is safe. Two *different* events are being
conflated:

| Event | Response | Comes from |
|---|---|---|
| Bundle hash changes | **Security re-consent**: "this app's code changed" | `ADR-0005`, `ADR-0006` (hash-pinning, TOFU on the bundle). The hash itself is `ADR-0009`/`bundle-hash.md`, which includes the manifest, so a manifest-only change also lands here |
| Manifest requests a capability not yet granted | **Capability prompt** for that capability only | this spec |

> **Keying on the capability *kind* alone would leave a hole.** An update changing
> `"connect": ["api.example.com:443"]` to `"connect": ["*:*"]` requests no new capability kind,
> so it would install **silently**. The user granted "talk to one host"; the app would hold
> "connect to any computer on the internet", the broadest grant a P2P app asks for.
>
> **The re-consent trigger is therefore a subset check over the granted pattern set**, not a
> kind comparison: silent only if the new manifest's patterns are a subset of what was granted.
> Additionally, record a per-origin **version floor** and flag any lower version, so a
> validly-hash-pinned *older* bundle is never installed unnoticed (`security-model.md` T19).
> Flagged, not rejected: a below-floor version is warned and offered as a choice, never silently
> blocked. See this document's `version` section.

### 3. Is `fs.quotaBytes` enforced or advisory? → **Enforced**
Advisory means a buggy or hostile app fills the user's disk, which is threat **T11** in
`security-model.md`, and a genuinely bad first-run experience for a torrent-first browser.

**Default:** enforced, cheaply. Maintain a **running per-origin byte counter**, check it on
write, and fail with a quota error when exceeded. Reconcile the counter against the directory
on startup rather than walking the tree on every operation. This is a small amount of work
and it is the difference between a disk-full bug and a disk-full incident.

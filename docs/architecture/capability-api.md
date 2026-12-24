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
  "id": "com.example.torrent",       // the package name, reverse-DNS; see below. The origin is still the isolation key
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
                                                    // internet if the router lets it in); a "network" grant
                                                    // also covers "local", so an app never needs
                                                    // both to get the wider reach
        "router":  ["49152-65151"]                 // ports on the person's router the holder may ask to be opened
                                                    // to the internet;
                                                    // listen's port grammar; it opens nothing by itself
      },
      "udp": {
        "bind": { "network": ["6881-6889"] },
        "send": ["*:*"],                 // any public address, never the person's own network
        "sendLan": ["*"]                 // the devices on the person's own network: a question of its own, see below
      },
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
    "trust": { "score": true },                       // ADR-0058; what the Web3 Score providers the person has on say
                                                       // about other sites
    "fetch": {},                                      // orivon.fetch; presence alone is the ask: read any address the
                                                       // way a tab loads it
    "integrations": { "list": true },                 // ADR-TBD-a-site-may-see-installed-integrations; which packages are installed
    "install": { "id": true },                        // the same ADR; this computer's id for this site, while usage statistics are on
    "devices": {                                      // ADR-0068; USB HID devices, used through navigator.hid
      "hid": [{ "vendorId": 11415 }]                  // each filter needs a vendorId (0..65535); 16 filters at most
    },
    "resources": { "openFiles": 200000, "threads": 1000 }, // above the safe values only the person allows it;
                                       // openFiles, programs, threads, sharedMemoryBytes; no ceiling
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
  "support": { "issues": "https://example.com/app/issues" },  // where a person reports a problem; see below
  "integrations": [{ "type": "dashboard", "id": "home", "name": "Home", "entry": "home.html" }],  // pieces the site
                                           // carries for the browser to use; see below. Absent in older Orivon: ignored
  "package": { "summary": "Torrents", "gui": "gui.html" },  // how the package is described to a person; see below
  "standards": ["BTC_NET_0_1"],            // standard codes the site expects to ask for with orivon.use (16 at most)
  "widgets": [{ "id": "price", "name": "Price", "entry": "price.html" }]  // views a dashboard may place (8 at most)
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
panel add "This Web3site asked for these together; turning one off may break it." while a switch is off, and the key popup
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

What it does: it says where the app lives, and the update work reads it (ADR-0056). It does not
bind a Web3 Score where the provider has said which names it judged: an evaluation that lists
`names` counts at those names and at the content's own address, whatever the manifest names
(`web3-score-provider.md`, [`ADR-TBD`](../decisions/ADR-TBD-a-web3-score-counts-only-at-the-names-its-evaluation-lists.md)).
For an evaluation that lists no names (provisional): the manifest is a leaf of the content address, so the judgement covers the `domain`
the manifest inside it names, and the same files under another name, or a manifest with no
`domain`, show as unverified and still run. A name that moves to content unverified this way
cannot be switched to without the person's Trust & Force confirmation. Ports set it to the name
they are published under.

### `integrations`, `standards` and `widgets`: what a site carries for the browser

`Manifest.integrations` lists the integrations a Web3site ships, `Manifest.standards` the standard codes
it expects to ask for, and `Manifest.widgets` the views it offers a dashboard. All three are optional, and
declaring any of them grants nothing and installs nothing: a person installs an integration from the site,
and every code is still asked for when `orivon.use` runs. The first-visit panel shows the codes in `standards`
beside the capability rows, a row (off to start with) for each group of each code this browser describes, drawn as
the question `orivon.use` asks is drawn. Grant all grants every row, and Close the rows switched on; a group allowed
there is remembered, as the same answer to `orivon.use` would be. A group left off is not refused: the site's own
`orivon.use` asks for it, as it would without the declaration. A code this browser does not describe has no row, and
a panel holds at most 30 rows, capabilities first, so a row that does not fit is asked at `orivon.use` too. An older Orivon ignores the fields; one that
does not know an integration's `type` skips that entry. The types, their members and their bounds are
written in [`integrations.md`](integrations.md) and declared in `src/contracts/integrations.ts`. A code in
`standards`, in an integration's `uses` or `codes` is a well-formed standard code (section `orivon.use`).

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

### `id` and `package`: the package an origin offers

The origin that offers a manifest is one **package**, and `id` is its name, written as Android writes a package name: 2 to 8
labels of lower-case letters, digits and hyphens, none starting or ending with a hyphen, at most 120 characters (`com.example.prices`).
The manifest is read whatever `id` holds. An `id` that is not such a name (a title, upper case), that starts `orivon.`
(the browser's own packages), or whose first label is a number (only an address or a port derives that) is replaced by the
origin's host written backwards: `org.uniswap.app` for `app.uniswap.org`, `eth.vitalik` for `vitalik.eth`. An origin that is
an address, a host with no dot, or a port other than the scheme's own starts that name with its port (`8080.1.0.0.127`), because
no website's reversed host starts with a number. A name equal to the origin's reversed host, or under it, is **verified** when the
origin is https; it says the name came from the origin it names and grants nothing. The origin keys storage, the session
partition, the grant ledger entry and the derived identity key whatever the name is.

On one browser a name belongs to the first origin that installs it, and only that origin installs or updates a package of the
name: another origin that declares it is refused, with words that name the holder. Every page that shows a package shows its
origin. Whether a name is unique across browsers is provisional, until a second community catalogue exists.

`Manifest.package` is `{ summary?, description?, picture?, gui?, guiHost?, homepage? }`, and at least one member when present. `summary` is
one line of 120 characters at most; `description` is plain text of 4000 characters at most, line breaks allowed; `picture` and `gui`
are paths in the bundle checked as `entry` is, the picture an image of 512 KiB at most vetted by its content as an integration's
icon is, the `gui` an HTML page shown at `orivon://integrations/GUI/<name>`; `guiHost` is the `id` of one of the manifest's page integrations (not a dashboard, not an AI agent) whose
session draws the `gui` and whose `uses` the page may call, only beside a `gui` that is no dashboard's page; a fresh manifest that names an id it does not declare, or one of a kind that cannot draw, is refused, and a name this build skipped or any name in a manifest an earlier build pinned leaves the member out alone; `homepage` is held to what `support.issues` is. A
member of the block a build does not know is skipped, and an older Orivon ignores the whole field. A change to the block on an
update asks nothing again.

### `version`: semver, ordering, and what an unparseable one costs

`Manifest.version` is a **semver core plus optional prerelease**, build metadata ignored by the
ordering (per semver, `1.2.3+a` and `1.2.3+b` are the same version and neither is a rollback of the
other). A build part must still be dot-separated `[0-9A-Za-z-]` identifiers, as semver writes it:
`1.2.3+build.7` and `1.2.3-rc.1+sha.abc-1` parse, while `1.2.3+`, `1.2.3+a..b`, `1.2.3+a b` and a
second `+` do not, so the build part cannot carry free text onto a page that prints the version.
Two versions compare by release components in order (missing trailing components are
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

### The person's own network: `udp.sendLan`

`udp.send: ["*:*"]` never reaches a device in the person's home, and a manifest can name only addresses its author knows.
An app whose peers or devices may be in the same home declares `net.udp.sendLan`, a list of **ports** and no host: `"*"`,
one port, or a range. It is a capability kind of its own, `udp.send.lan`
([`ADR-TBD`](../decisions/ADR-TBD-an-app-asks-for-the-devices-on-the-persons-own-network-as-a-question-of-its-own.md)),
asked as "Talk to the devices in your home: your router, printer, TV and anything else on the same network". The person may
allow it and refuse `udp.send`, or the reverse, and may take either back while the app runs. Neither implies the other.

| | `udp.send.lan` |
|---|---|
| Reaches | Private IPv4 (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16) and IPv6 unique-local (fc00::/7) addresses, this computer's own address on such a network included, judged for each datagram after a name is resolved |
| Never reaches | Loopback, link-local, multicast, broadcast and the broadcast address of a network the computer is on, unspecified and carrier-grade NAT addresses; ports below 1024, the reserved ports (A82) and 5351, where a router takes orders to open a port to the internet |
| Reaches nothing | While the app's traffic goes through a tunnel, or a system proxy applies |
| Also needs | A socket bound with `scope: 'network'`, so `udp.bind.network` |

The grant never makes Orivon look a name up: a name is resolved only where `udp.send` allows it, and each answer must then
pass one grant or the other. One address the manifest can name, on any port, is still written in `udp.send`, as in
`"192.168.1.20:161"`. Only UDP has this field; a TCP counterpart would be a kind of its own, asked again.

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
orivon.app.clientId()                // => Promise<string>  this computer's id for this site: 64 hex characters, the same on
                                      //   every call and in every profile, different on every other site; needs the
                                      //   `install.id` grant, and rejects `unavailable` while usage statistics are off
orivon.app.undeclaredResources       // => { openFiles, programs, threads, sharedMemoryBytes }: the safe values
orivon.site.*                        // => the same object as orivon.app

// --- integrations: what is installed in this browser (ADR-TBD-a-site-may-see-installed-integrations) ---
orivon.integrations.installed()      // => Promise<InstalledPackage[]>  one entry for each package or single integration,
                                      //   built-ins included: { package, name, version?, sha256?, types, members, source?,
                                      //   builtIn }; needs the `integrations.list` grant, and
                                      //   rejects `unavailable` in a private window
orivon.integrations.install(req)     // => Promise<'installed' | 'updated' | 'cancelled' | 'refused'>  asks the browser to add
                                      //   the package at an immutable address, in the browser's own sheet: req is
                                      //   { address, sha256: 'sha256:<hex>', package? }, where address is the address of
                                      //   content by its own identifier in any scheme an installed integration claims
                                      //   (`ipfs://<cid>`, `bzz://<reference>`), with no name, path, query or fragment;
                                      //   needs no grant (the person's answer in the sheet is the consent) but a press of the
                                      //   person's own in the tab, and is refused in a private window (ADR-TBD-a-page-may-ask-to-install-an-integration)

// --- standard codes: what the browser provides, without naming who provides it ---
orivon.use(code | codes[], opts?)    // => Promise<CodeHandle | null>, or a frozen array of them in the
                                      //   order asked; one prompt for every code in the call
orivon.pay({ amount, accepts, reference?, deadline? }) // => Promise<PaymentHandle>  (needs a click; the
                                      //   person picks the route in the browser's sheet; handle.done => receipt)

// --- net ---
orivon.net.connect({ host, port, localPort?, signal? }) // => Promise<TcpSocket>
                                          //   localPort (1024-65535) is the port to leave from;
                                          //   'denied' through a proxy or tunnel
                                          //   aborting `signal` before it settles abandons the
                                          //   dial and rejects 'closed' (ADR-0071); connectSecure too
orivon.net.connectSecure({ host, port, ...tls }) // => Promise<SecureTcpSocket>  TLS terminated
                                          //   in the broker (ADR-0017) under the app's own
                                          //   Node TLS options; connect()'s handle plus the
                                          //   handshake; a SEPARATE grant (https.connect)
orivon.net.listen({ port, scope, family, address }) // => Promise<TcpServer>   // .connections: ReadableStream<TcpSocket>
                                      //   scope: 'local' | 'network' (ADR-0034), default 'local'
orivon.net.listenSecure({ port, scope, family, address, ...tls }) // => Promise<SecureTcpServer>  TLS terminated in
                                      //   the broker (ADR-0120) under the app's own certificate and
                                      //   key; listen()'s grant, no capability of its own
orivon.net.udpBind({ port, scope, family, address }) // => Promise<UdpSocket>   // same scope, same default
                                      //   family: 'ipv4' (default) | 'ipv6' | 'both'; a datagram
                                      //   sent may carry ttl (1-255); reuseAddress shares a
                                      //   discovery port (udp.discovery)
socket.joinGroup(group, { address, source }) / leaveGroup / setMulticastInterface(address)
                                      //   / setMulticastLoopback(on)  needs udp.discovery and
                                      //   scope 'network'; multicast and broadcast sends then
                                      //   need no udp.send pattern
                                      //   sent may carry ttl (1-255)
                                      // address: one literal address to open, of the
                                      //   computer's networks ('network') or loopback
                                      //   ('local'); it decides the family
orivon.net.localAddresses()          // => Promise<LookupAddress[]>  needs tcp.listen.network or
                                      //   udp.bind.network; empty behind a proxy or tunnel

// --- fs, rooted at the app's files directory ---
orivon.fs.readFile(path)             // => Promise<Uint8Array>  byte-oriented, no encoding option (A12)
orivon.fs.writeFile(path, data)      // => Promise<void>
orivon.fs.readFileSync(path)         // => Uint8Array  the one synchronous call (ADR-0016); genuinely blocks
orivon.fs.open(path, flags)          // => Promise<FileHandle>
orivon.fs.mkdir / readdir / stat / rm / rename
                                      //   readdir(path, { kinds: true }) says what each entry is; readdir
                                      //   and stat take '.' for the files folder itself
orivon.fs.rmdir(path)                // => Promise<void>  an empty folder only
orivon.fs.utimes(path, { atimeMs, mtimeMs })  // => Promise<void>  the app's own files only
orivon.fs.chmod(path, mode)          // => Promise<void>  permission bits, the app's own files only;
                                      //   stat answers them as `mode`
orivon.fs.userSelected(opts)         // => OS file picker; user's choice IS the consent; needs a
                                      //   user activation, and some folders are refused

// --- identity: app keys (silent, per-origin) ---
orivon.id.publicKey({ curve })       // => Promise<Uint8Array>   derived per origin, no prompt
orivon.id.sign({ curve, payload })   // => Promise<Uint8Array>

// --- identity: named identities (cross-origin BY CONSENT) ---
orivon.id.requestIdentity({ kind })  // => Promise<IdentityHandle | null>; the only kind is 'nostr', an alias of the wallet code
//   NOSTR_0_1 under this origin: one ordinary question for its public-key and sign rows, the rows window.nostr
//   and orivon.use('NOSTR_0_1') read; null for another kind or when no Account answers; a decline is 'denied'
// IdentityHandle.publicKey() : the Account's Nostr key for this origin, the one window.nostr answers: shared across sites given the shared key, another on a site given its own
// IdentityHandle.signEvent(obj): STRUCTURED, never raw bytes — the Account serialises it, computes
//   the id and signs. EVERY signature asks the person, kinds 1/6/7 included; the kind only sets
//   how loud the question is (0, 3, 5, 10002, 22242, 27235 and any delegation are the loudest).

// --- secrets: one origin-bound, keyring-backed secret (ADR-0033) ---
orivon.secrets.available()           // => Promise<boolean>  false if ungranted, or the seed is session-only
orivon.secrets.encrypt(plaintext)    // => Promise<Uint8Array>  bytes in, bytes out, no encoding option
orivon.secrets.decrypt(ciphertext)   // => Promise<Uint8Array>  'invalid' for bytes this origin's key did not produce

// --- trust: what the Web3 Score providers the person has on say about other sites (ADR-0058) ---
orivon.trust.websiteScore(address)   // => Promise<{ provider: string | null, level: 1 | 2 | 3 | 4 | null }>
                                      //   the provider's judged Website level for the content `address`
                                      //   names; needs the `trust.score` grant
orivon.trust.mark(of)                // => Promise<{ graded, level?, provider?, providerMarks?, warned? }>
                                      //   what an <orivon-mark of> element would draw for `of`, in the
                                      //   one shape every provider answers in; needs the `trust.score` grant

// --- fetch: any address, read the way a tab loads it ---
orivon.fetch(input, init?)           // => Promise<Response & { url, redirected, checked }>
                                      //   a bare domain, an https:/http: address or an address on a scheme the
                                      //   browser serves, read through the browser's own pipeline with no cookies
                                      //   and no CORS check; needs the `fetch` grant (see `orivon.fetch` below)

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

> **`integrations.list` and `install.id` (ADR-TBD-a-site-may-see-installed-integrations) are two
> grants of their own, each medium risk, each a row in the site's popup that the person can switch
> off.** `orivon.integrations.installed()` answers one entry for each package or single integration
> the browser holds, built-ins included, and nothing else: no grant, setting, per-site data or order
> the person chose, and `version`, `sha256` and `source` are absent for a built-in, which moves with
> the browser. A package's `name` is the title its own manifest gave it, so a page shows it as claimed.
> `orivon.app.clientId()` answers `HMAC-SHA256(key = the install id, message = "orivon-client-id-v1"
> + NUL + the asking origin's isolation key)` as lower-case hex. The key is the install id the usage
> statistics already send, which is made from the operating system's machine ID: it belongs to this
> computer, not to a profile, so the id is the same in every profile and OS account, survives a
> reinstall, and is not changed by clearing a site's data or erasing the usage statistics. The
> statistics server, which receives the install id, can compute any site's id, to confirm that an id
> belongs to an install that sends usage statistics; a site can neither compute another site's id
> nor recover the install id. The id exists only while the person's acceptance of usage statistics
> is live: with it off, withdrawn, or in a private window the call rejects `unavailable`, and a page
> without the grant is refused `denied` first, so a site that was never granted learns nothing of
> the statistics. `orivon.integrations.installed()` is the same list for every site that holds its
> grant, so two sites can tell from it that they see the same person; in a private window, whose
> integrations are the profile's, it rejects `unavailable`. Both rows are rated 5 (medium) on the
> risk table's scale: broad is for what reaches a key or an identity a person keeps, and each of
> these is a recogniser for one site, like the camera row.

> **`orivon.integrations.install` (ADR-TBD-a-page-may-ask-to-install-an-integration) asks the browser to
> add a package and asks the person in a sheet the page cannot draw, move or press.** It takes no grant:
> the person's Add is the consent. The call is `refused`, with no sheet, unless the person's own click or
> key press in that tab is recent and unspent, the window is not private, the tab has no sheet open, the
> origin has not been turned away three times this session, the address is `ipfs://` or `bzz://` with a
> bare content address, and the files at it hash to `sha256` (and, when `package` is given, make that
> package). The files are fetched and checked exactly as for "Add from a site...". A package name belongs
> to the origin that added it first, and a newer version of what a page asked for before is an update
> that only that page may ask for, which the sheet lists as what the new version can now also do.

> **`trust.score` (ADR-0058) lets an app ask the Web3 Score providers the person has on about other
> sites.** It is granted like any other capability, on visit, under the app's
> `consentGranularity`, and the call checks what was granted, not what the manifest declares;
> ungranted, `websiteScore` rejects `denied`. `address` is what a page would open: `https://<name>`, a
> bare `<name>`, or an address of a scheme an installed protocol integration serves, each with an
> optional path. Of the first two, `<name>` is a name under a top-level domain a name resolver the person
> has on serves now (`.eth` is one); a name no resolver serves names nothing. An address of a scheme is
> read when the protocol integration in use for it names, as its `identity`, the record type of what its
> addresses serve, and the address names that content outright: the name, less a leading `0x`, is an
> identifier of that record type in a form the record fixes (`ipfs://<cid>` and `bzz://<reference>` are
> examples). The name in such an address is read as its integration spells it: another spelling of the same
> content is answered only when that integration answers it within its deadline, and a scheme it holds to one
> site's pages is read only for that site. When it does not answer, the address names nothing, as it does for a
> name the integration does not accept and for a scheme whose integration names no such record type. The answer is the provider's own judged level for that content, `1` to `4`,
> with the provider's name; the page applies the shield's display rule itself, and nothing here
> changes what Orivon shows or what a capability warning says, except that a judged level 3 or 4 is
> answered only where the shield would count it: at a name the evaluation lists or at the content's
> own address (`ipfs://` or `bzz://`, for instance), and, for an evaluation that lists no names (provisional), at the
> host the content's manifest names or anywhere for content with no manifest; otherwise `null`
> (`web3-score-provider.md`). `level` is `null` when the person has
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
>
> **`<orivon-mark>` ([`ADR-TBD`](../decisions/ADR-TBD-a-web3site-places-a-web3-mark-the-browser-draws.md)) puts the browser's Web3 mark in a page's own HTML.** An app holding
> `trust.score` writes `<orivon-mark of="ipfs://bafy...">` where it wants the mark. The browser draws
> it there, asks the person's Web3 Score providers what to show for the subject `of` names, and draws
> what the lead provider resolves (the first, in the person's order, that judged it). `of` is
> required: an address as `websiteScore` reads it, or an identifier `<type>:<value>` of a type
> `web3-score-provider.md` section Identifiers lists for a website (`cid`, `sha256`, `arw`, `btmh`,
> `btih`), at most 2048 characters. `size` is `s` or `m` (default `m`). `mark` optionally names a mark
> id (`web2`, `web25`, `web3`, or an id a provider's marks define) the page would like drawn beside the
> graded one: it is honoured only when the resolution yields exactly that mark (a matching graded id draws the resolution unchanged; a matching added id draws that added mark alone beside the graded one), and otherwise the
> element draws what the resolution yields, never the requested one. The page sets nothing else about
> the mark: its colours, label, shape, font, text fill, case and spacing are the browser's and the provider's,
> and the mark is as wide with a warning as without. The element works in a
> tab's top frame only (a frame inside a page, a `<webview>` guest and an extension's page leave it as
> written); its own content is for a browser that does not know it, and Orivon does not draw it. At
> most 64 distinct subjects of a document are resolved; an element past them draws the neutral mark. A
> change to `size` or `mark` asks nothing; a change to `of` names a new subject.
>
> **What is drawn has no rule of Orivon's own.** The graded mark follows the judged level alone, Web2
> for 1, Web2.5 for 2 and 3, Web3 for 4, Web2 included, in the provider's own look of it once the client reads its
> `marks.json`, with the mark its evaluation names beside it
> (`web3-score-provider.md` section Which mark draws a verdict). Web? is drawn only when no provider
> judged the subject: none on, no evaluation, no answer, a name that did not resolve, a level not
> counted at that address (the cases `websiteScore` answers `level: null`), or an element past the 64-subject cap or the origin's allowance; and by every element of a
> page with no live `trust.score` grant, which asks no provider and fires no event. Unprotected is
> about how a page itself was served and is never placeable. Any provider's warning that names the subject draws the red "!" on the element, Web? included, and is listed in the card; the result below says so as `warned` for a graded verdict and never for Web?. The tooltip, the accessible name and the
> card name the provider.
>
> **A granted page can read the result, in one shape.** `orivon.trust.mark(of)` and the bubbling
> `orivon-mark-change` `CustomEvent` on the element (`detail`; fired when the result first arrives
> and each time it changes) carry `{ graded: 'web3' | 'web25' | 'web2' | 'unscored', level?: 1 | 2 | 3
> | 4, provider?: string, providerMarks?: { id, label }[], warned?: true }`. The shape is the same for every provider
> and whatever its mark looks like; a provider's styling never changes it. `level` and `provider` are
> present when a provider judged the subject, and `providerMarks` lists the marks that verdict adds
> beside the graded one (an id and a plain label of at most 12 characters). `warned` is `true` only on a graded verdict
> that a provider the person uses warns about, which is when the element draws the red "!", and absent otherwise, never
> `false`. A Web? result never carries it, though a Web? element still draws the "!" for a warning, so every reason for
> Web? answers alike: a warning on a Web? could only mean a judged level not counted at the address named, and a page
> could then probe the person's name settings. The lead provider need not be the one that warns, and with mixing off only
> the first provider's warnings count. `orivon.trust.mark` answers what an element would draw and has no per-document cap,
> so for a subject past the 64-subject cap it returns `warned` where the element, drawn Web?, shows no "!". The event
> fires when only `warned` changes. `orivon.trust.mark` rejects `denied`
> with no live grant, `invalid` for a value that is not a string, and `limit` past the allowance
> `websiteScore` shares; any other failure resolves `unscored`. The provider's name is a fingerprint
> of the person's settings, as is whether a provider warns, which is why the result needs the grant.
>
> **The drawing is the browser's, and a real mark is checked by a press.** The browser draws into a
> closed shadow root on a span it makes inside the element, so a page cannot restyle or redraw the
> mark or reach its pixels through the DOM. That is hardening of the drawing, not of the result:
> the grant is the gate. A page can always hide, cover, distort or starve the mark of events through
> an ancestor, stacking, a capture-phase listener or `pointer-events`, and can draw a look-alike
> with its own CSS. A click, Enter or Space of the person on a real mark opens a card at the
> toolbar's own mark, for a resolved and a neutral element alike, naming the subject, the provider
> and the page that placed it; a script's click opens nothing. A mark that opens nothing is not
> the browser's (`security-model.md`, the T-TBD row on page-drawn Web3 marks). Top frame only and the 64-subject cap bound this build of Orivon.
>
> **An element asks as `websiteScore` does.** Its lookups share the origin's allowance and per-origin
> client with `websiteScore`, the provider sees the same hash-bucket requests, and the page's markup
> alone now triggers them, with no script call. The grant says so to the person.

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

### `orivon.site` and `orivon.app`

What Orivon runs is called a Web3site, so `orivon.site` names the object `orivon.app` is. In a page
`orivon.site === orivon.app`; either name may be used and neither is deprecated. Renaming `app` would
break every site written so far, and keeping only `app` would leave the word the product uses out of
reach of the code. Inside a Worker identity does not hold: every read of `orivon.site` or `orivon.app` is a fresh
forwarding proxy, and both reach the same page-side object.

`orivon.app.onOpenUrl` hears links by asking the shell for the next one in a loop. When the shell answers `denied` (the app may not be sent links) the loop stops, and only the next `onOpenUrl` call starts it again, so a listener registered before a grant arrives hears nothing until a new call is made.

### `orivon.use`

A site does not talk to an integration. It asks for a **standard code** and gets a handle whose functions
the browser answers from whichever integration the person chose. The code names one standard at one
version; the site never learns which integration answers.

```ts
const [btc, net] = await orivon.use(['BTC_0_1', 'BTC_NET_0_1'])  // one prompt for both codes
if (net) {
  const utxos = await net.getUTXOs(script)
}
```

**The code.** `NAME_MAJOR_MINOR`, then an optional `_PROFILE`, then an optional `@definer`:
`BTC_0_1`, `BTC_NET_0_1_READONLY`, `TRADE_0_1@bisq.eth`.

- NAME is upper case letters, digits and underscores, starting with a letter and ending before the first
  all-digit segment. MAJOR and MINOR are whole numbers from 0 to 999. PROFILE is upper case letters and
  digits.
- A new MINOR only adds functions, so a provider of `BTC_0_3` serves a site that asked for `BTC_0_1`. A new
  MAJOR may break. MAJOR 0 is provisional: any change may break, so a provider serves a MAJOR 0 code only at
  exactly the MINOR asked.
- A profile is a code with fewer functions. A provider of the full code serves a site that asked for one of
  its profiles.
- A bare code (no `@definer`) is defined only by Orivon's own registry. A code with a definer is defined only
  by an integration whose own address is that definer, so `TRADE_0_1@bisq.eth` comes only from `bisq.eth`.
- A code is at most 96 characters.

**The call.**

- `orivon.use(code)` resolves one handle, `orivon.use([a, b])` a frozen array in the order asked. At most 8
  codes in one call.
- `UseOptions.groups` narrows the request to named groups of a code's functions (for example only the read
  group). Omitted, the call asks for every group the code defines. The list applies to every code in the
  call; a name a code does not define is ignored for that code.
- `UseOptions.proof` (`'with'` or `'only'`) asks for the proof of an answer, and is honoured only for an integration's own
  `use` (integration-hosting.md, section The page-hosted API): a site's `orivon.use` ignores it and resolves as if it were
  left out, so no page learns whether the person runs a light client.
- The browser asks the person once for every code in the call, then resolves every entry. An entry is `null`
  when the person granted no group of that code, or when nothing provides it. **The page learns that only
  after the answer**: the question is drawn for every well-formed code the site has not been answered about,
  whether or not anything provides it, and the call settles on the person's answer alone, so neither the
  question's appearance nor the time to the answer says which codes a browser supports. What a row tells the
  person (who would answer it, or that nothing does yet) is drawn in the browser's panel and never reaches the
  page. A well-formed code no module defines is answered like one nobody provides: a generic row, then `null`.
- A handle is frozen, has no prototype and carries `code` plus one function per name in the groups the
  person granted, and nothing else. A function of a group the person did not grant is absent, not refused.
- Rejects `'denied'` when the person answers Not now, and when the caller is an extension's script (a frame
  of another origin has no `orivon`; a script the page itself loads acts as the page, whatever its origin).
  Rejects `'closed'` when the question ends with no answer (Escape, the tab closing, the page leaving). The question
  waits for the person for as long as they take: no time of the browser's ends it. Rejects
  `'invalid'` for a malformed code or more than 8 codes.
- A site that holds a code grant is served exactly what it serves itself, so its inline scripts, inline event handlers, `blob:` scripts and workers run as they did before. An extension with access to the site can run code in the page's world that this call counts as the page's, and use what the site was let use; the question names the extensions that reach the site (security-model T52).
- A Not now ends all asking until the page's last document closes: a later `orivon.use` resolves `null` for
  every code not already granted, whatever its spelling, with no question. A group the question offered and
  the person switched off is declined the same way, for that group alone, until the page's last document closes:
  asking for it again resolves without it, `null` when nothing else of the code is granted, and draws no question. One frame has one question open at
  a time, so an `orivon.use` that would ask while the frame's earlier question is unanswered rejects `'limit'`.
- A call on a handle rejects `'invalid'` when its arguments break the shape the standard defines, `'denied'`
  after the person revoked the grant (the handle stays, its functions fail), `'unavailable'` when the
  integration that answered has gone, cannot answer now or answers something that breaks the shape the standard
  defines (the browser then asks the next provider), and `'timeout'` when the
  deadline the browser set for that function passed. A page cannot lengthen a deadline. A function of an Account
  that declares no deadline has none: the browser sets no time for a call of it, and neither does the page's side of the call
  (it sends a call with no time only for a function its code lists as having no deadline, and the browser applies a function's
  own deadline whatever the page sent), so the call ends only when the Account answers or refuses, the page cancels it, the
  person ends it (Cancel on the sheet that shows it, which refuses it as Reject does, or taking the grant back) or the browser
  closes, and it rejects `'timeout'` only when the Account says so. An answer that comes after a Cancel is dropped.
- A function the standard declares as **streaming** returns a `CodeStream` at once, not a promise: an async
  iterable of items as the provider sends them, a `result` promise of the final value, and `cancel()`. The
  browser checks every item and the final value against the shapes the standard declares. A failure ends the
  stream: the read in progress and `result` reject with it, the iteration is over, and items already delivered
  stay delivered. A malformed item or final value is `'invalid'`; a stream that waits too long for an item, or
  runs too long, is `'timeout'`; an item or a stream past its bytes is `'limit'`. An installed integration
  that sends such an item or final value ends its stream `'unavailable'` instead, as it does for any answer of the wrong shape. `cancel()` (or leaving a
  `for await` loop) ends the iteration with no error and rejects `result` `'closed'`, and reaches the provider.
  A stream takes no input once started, and counts as one call in flight until it ends.
- A stream is read as the page reads it: the browser reads the first item when it opens the stream (a provider that fails
  before it is followed by the next one), and the provider is asked for each later item when the loop asks, so a slow
  reader holds nothing back in the browser, and `result` settles as the reads reach the end, so a page that awaits `result`
  without reading the items sees it pending. The browser ends a stream, and tells the provider, when its page leaves or
  closes, when the person takes the use back (the next read is `'denied'`) and when it has run its longest. A read of a stream
  that is over is `'closed'`.
- `orivon.use` works in a Worker as in the page, except that in this build a function that streams its result answers `'unavailable'` there.

**Limits** (`USE_LIMITS`, `./standards.js`):

| | |
|---|---|
| Codes in one `use` call | 8 |
| Arguments of one call | 1 MiB |
| Result of one call | 4 MiB |
| Time one call may take, for a function that has a deadline | 60 s |
| Calls in flight per code | 16 |
| Wait between two items of a stream | 60 s |
| Time one stream may run | 15 min |
| One item of a stream | 64 KiB |
| All a stream carries | 16 MiB |

More codes than the first row rejects `'invalid'`; arguments or a result past their byte limit reject
`'invalid'`; a call past its time rejects `'timeout'` (a function of an Account that declares no deadline has no such time); a call while 16 are in flight on that code rejects
`'limit'`. A stream is held to its own four rows instead of the time and the result of a call. A call still in
flight when its group stops being granted (the person switched it off, an Only this time grant ended with the
visit, or the site was forgotten) is withdrawn: the provider's signal fires and the call rejects `'denied'`, as
every later call of that group does.

**Scores.** `orivon.trust.websiteScore` keeps working as it is. The browser routes it as the Web3 Score code
`WEB3_SCORE_0_1`, so the providers the person has on in Integrations answer, mixed, whichever name the page uses.

### `orivon.pay`

A site that wants money does not name a wallet, a facilitator or a route. It says how much and in which ways it
can be paid, and the browser shows the person the routes that would pay it. The person picks one and the browser
does the rest.

```ts
const payment = await orivon.pay({
  amount: { value: '25.00', unit: 'USD' },
  accepts: [
    { code: 'ETH_0_1', asset: 'USDC', to: '0x12..ab' },
    { code: 'BTC_0_1', to: 'bc1q..', lightning: 'lnbc..' }
  ],
  reference: 'order-1042',
  deadline: '2026-10-18T20:00Z'
})
const receipt = await payment.done     // { accepted: 0, txid: '0x..' }
```

**The request** (`PaymentRequest`, `./pay.js`).

- `amount` is a `value` (a plain decimal string, never a number) and a `unit` the browser lists. A fiat unit is a
  price, not something received: what the site receives is always one of `accepts`.
- `accepts` lists at least one and at most 8 (`PAY_LIMITS.accepts`) ways to be paid. Each names the `code` of the
  receiving chain and the address `to` in that chain's own form, and may name an `asset` (absent: the chain's own
  coin), a `chain` (absent: its main network) and, for a Bitcoin code, a `lightning` BOLT11 invoice (`lnbc..`) that is the same
  payment by another way. When the invoice carries its own amount, `amount` still names the price and the route is
  offered only if they agree. *Provisional*: `to` is required even with `lightning`, so a Lightning-only payee
  cannot be expressed yet. There is no card entry: every entry names a code, and a card is not one.
- `reference` is the site's own label, shown to the person and read by nothing else. `deadline` is an ISO 8601 UTC
  time after which the site no longer accepts the payment: the browser offers no route it expects to finish after it
  and pays nothing once it has passed.

**The handle** (`PaymentHandle`) is returned as soon as the request is accepted for asking, before the person has
answered, so a page that is slow, timed out or closed cannot ask a second time unaware that the first sheet is still
on screen. `id` names the payment; it is unguessable and means something to the asking origin only. `status()` reads
where the payment is, `done` settles with the receipt, and `close()` releases the page's view and nothing else: it
does not withdraw a sheet that is open or stop a payment the person confirmed. After it, `done` still settles as it
would have. `closed` resolves when `close()` is called or the payment reaches `'paid'`, `'denied'` or `'failed'`, and
never rejects.

| Status | Means |
|---|---|
| `'asking'` | The sheet is open, whatever it shows: routes to pick, a notice that nothing can pay this, a private window's notice, or the signing steps of a route just confirmed |
| `'paying'` | The sheet is closed on a route the person confirmed and the payment has not completed. It can outlast the page |
| `'paid'` | Complete. `done` resolved with a `PaymentReceipt` |
| `'denied'` | The sheet closed and nothing was sent |
| `'failed'` | The person confirmed a route and the payment did not complete. Funds may have moved; the person's wallet shows where |

A `PaymentReceipt` names the entry that was paid (`accepted`, its index in `accepts`) and carries exactly one of
`txid`, the transaction that paid the site on that entry's chain, and `preimage`, the proof a Lightning payment
makes (64 lowercase hex characters).

**What a page learns, and what it does not.** Every payment that ends unpaid after its sheet was shown ends the same
way, and only when the person closes the sheet: `done` rejects `'denied'` with one message and no other field, and
`status()` reads `'asking'` until then and `'denied'` after. A Cancel, an Escape, a sheet that said nothing could
pay this and a private window all look alike. Neither the code nor the state tells the page whether the person could
pay from any asset or is in a private window; the sheet alone tells the person why. A page that could tell would
have a question worth one click each time (can this person pay 20? 21?), and would read the person's balances by
bisecting the amount.

**The call.**

- Needs a transient user activation, as `fs.userSelected` does, and the person's permission for the site to ask for
  payments, the first call from a site with no answer on record asks the person, in the panel, for the `request` group of
  `PAY_0_1` before the sheet opens. A call without a transient activation, or from a site whose permission was
  refused, rejects `'denied'` and opens no sheet. `orivon.use('PAY_0_1')` resolves `null` whatever the person
  granted: payments are asked through `orivon.pay` alone.
- Rejects `'invalid'` for a request that breaks the shape above, a unit the browser does not list, a code it has no
  address form for, an address that is not in its chain's form, or the Ethereum zero address as a payee; `'limit'` while the same tab's earlier payment still has its sheet open;
  `'unavailable'` for a caller that cannot be shown a sheet at all, decided before anything about the person is
  read.
- A payment the person confirmed that does not complete ends `'failed'`, and `done` rejects `'unreachable'` with one
  message and no `platformCode` or other field, so no engine detail names the route the person paid from.

**Where it can be called from** (*provisional*: the first ported app whose payment logic must run in a child
process settles it). `orivon.pay` works from a page and from a Worker the page itself started, a dedicated one or a
`worker_threads` thread, as `orivon.use` does. A call from an app's child process (the child host of `ADR-0046`:
fork, spawn, exec) or from a thread such a child started rejects `'unavailable'` at once, with no sheet, and borrows
no page's click. Widening this is additive.

**In this build** a page in a tab has `orivon.pay`, and the browser checks the request, the click, the site's permission, that the
page is a secure one (`https:`, a local file or this computer: a call from a plain-`http:` page to another name rejects
`'unavailable'`) and the one-sheet-per-tab rule before anything is shown.

- **The sheet** lists the routes that can pay the request from what the person's Account holds, ranked, as numbered rows. Each row
  names the path of the coins, the fee, the time and the lowest Web3 Score of its steps (or "not rated"), and opens into its steps,
  each with who holds the funds, its time limit, who can stop it and what happens if it stops. A request's `deadline` is kept: no row
  that is expected to end after it is listed, and Pay pressed once it has passed pays nothing. A route that breaks a rule the person
  set is listed last and dimmed, and "Pay without the rule this once" sets the rule aside for that payment. A private window
  shows a notice and sends nothing. A `bitcoin:` link the person clicks opens the same sheet.
- **Pay signs nothing.** The route the person picked is handed to the runner, and each step is a signature sheet of its own with its
  own Confirm and the words "Step n of m", asked for the facts of the bytes to sign. A price that changed between the sheet and Pay
  draws the sheet again.
- **The routes** are the built-in facilitators and the ones the person installed. The built-in ones are the direct transfer (Ether, the
  pinned tokens USDC, USDT, DAI and WETH on Ethereum, and Bitcoin on-chain), Uniswap (Ether, USDC or DAI into USDC, USDT or DAI), THORChain (Bitcoin for Ether or USDC, and either of them for Bitcoin) and Boltz (Bitcoin into a Lightning invoice, with the
  refund the person signs if the service does not pay). A route of several steps is planned over these and carried out step by
  step: a later step is prepared when its turn comes, from what the step before it delivered, and is not signed if that is less than
  it was prepared for. An integration of the type payment can add facilitators: the browser asks it for quotes with the pair and
  the amount alone, gives it the addresses only after Pay, and signs, sends and judges every step itself.
- **A confirmed payment goes on without the page.** It is carried out while the browser runs and taken up again at the next launch;
  a signature that has no tab to be asked on is asked over the wallet's page ("A payment in progress"), the wallet's popover lists
  "Payments in progress" with each step, what it waits for and what happens if it stops, and a swap that was locked and not paid out is
  taken back by a refund the person signs after its time limit.
- **The person's rules and order** (never custodial, a fee limit, prefer Lightning, only these facilitators, always shield through) and
  the order of the facilitators are set in Integrations under Payments.
- **The receipt** names the entry that was paid and the transaction of the step that paid the site, or the Lightning preimage, which
  the browser checks against the invoice's payment hash.

A Worker the page started has `orivon.pay` too: its call reaches the page's own `orivon.pay` when it arrives, so it needs the same
click, still recent, and the Worker's handle carries the payment's `id`, `status()`, `close()` and a `done` and `closed`
that settle in the Worker when the page's do. A payment asked for from an app's hidden child host is answered
`'unavailable'` by the browser, with no sheet and no tab's click, for the host is no tab.
A child that a page-local Worker or thread starts runs as a local Worker of it, so its `orivon.pay` reaches the page's like that Worker's own call does.

### Page doors: `window.ethereum` over the wallet codes

A dApp finds a wallet through `window.ethereum` or an EIP-6963 announce. Orivon offers both as a **page door**: a name the active Ethereum Crypto declares in `page`
(`contracts/crypto-integration.ts`), which the browser draws with no code of the Crypto in the page. It translates a wallet request into steps the browser carries out as
the page's own calls, holds no account, key, grant or chain of its own, and gives a page nothing `orivon.use` would not. The table below is what the wallet package's
door answers; another Crypto declares its own names and answers.

- **Where it exists.** In the main world of an ordinary tab's top frame, installed before the page's first script runs, while a Crypto that declares it is active. A frame
  below the top frame and an extension's own page get none. A name the window already has is not taken; the property is writable and configurable, has no `isMetaMask`.
- **A site that holds nothing** of the coin is answered by the browser from the declaration's `quiet` data, the same in a private window; the Crypto is not asked.
- **The announce.** `eip6963:announceProvider` carries `{ uuid, name: 'Orivon', icon, rdns: 'org.orivon' }` and the provider
  in a frozen `detail`, at install and on every `eip6963:requestProvider`.
- **Who asks.** A request is answered only when it comes from the page's own script (an extension's script in the same world is
  not the page, `window.orivon`'s rule). The origin is the one the browser read from the sending frame; nothing the page
  passes names one.
- **What a request means.**

| Request | Answer |
|---|---|
| `eth_chainId`, `net_version` | The chain the wallet sends on (`0x1`, `1` on mainnet; `0xaa36a7`, `11155111` on Sepolia), with no connection: what the wallet's Ethereum reads answer to `chainId`, read as the wallet and for no site |
| `eth_accounts`, `wallet_getPermissions` | The address the origin was given, or none; never a question |
| `eth_requestAccounts`, `wallet_requestPermissions` | The ordinary code question for `ETH_0_1` `addresses` and `ETH_NET_0_1_READONLY`; a decline is error 4001 |
| `wallet_revokePermissions` | Takes back every row the door asked for |
| `personal_sign`, `eth_signTypedData_v4` | Error 4100 unless the address is the one the origin was given; asks once for `ETH_0_1` `sign`; the confirmation sheet draws on every call |
| `eth_sendTransaction` | As a signature, and asks for `ETH_NET_0_1` `broadcast` in the same question; the signed bytes are sent once, and only if the page still waits |
| `wallet_switchEthereumChain` | `null` for the chain the wallet is on, which changes nothing, error 4902 for any other chain: a site never changes the wallet's network, which is the person's setting |
| `wallet_sendCalls` (EIP-5792) | A batch that does not require atomicity runs as a series of `ETH_0_1`'s `series` group: the same error 4100 for a `from` the origin was not given, one question for the `series` group, one sheet that lists every call, and every call sent after the one before is in a block. Answers `{ id }`: the id the site gave, or one the browser made. Refused before any question: atomic (5760), another chain than the wallet's (5710), a capability not marked `optional` (5700), more than eight calls (5740), a site id still in use (5720), and a call with no `to` (-32602) |
| `wallet_getCallsStatus`, `wallet_showCallsStatus` | The batch the id names, for the origin that sent it and no other (5730 for any other id): status 100 while it goes on, 200 when every call succeeded, 500 or 600 when one reverted, 600 when it stopped after calls that succeeded, 400 when it stopped with none in a block; `atomic` is false and the receipts are the node's, in the order of the calls. `wallet_showCallsStatus` is error 4200 |
| `wallet_getCapabilities` (EIP-5792) | `atomic` is `unsupported` for the chain the wallet is on, and a chain it is not on is left out; error 4100 unless the origin holds the address it asks about |
| `eth_blockNumber`, `eth_getBalance`, `eth_call`, `eth_estimateGas`, `eth_getTransactionCount`, `eth_getCode`, `eth_getTransactionReceipt`, `eth_getTransactionByHash`, `eth_getLogs`, `eth_gasPrice`, `eth_maxPriorityFeePerGas`, `eth_feeHistory`, `eth_getBlockByNumber` | Error 4100 until the origin is connected; then a read under `ETH_NET_0_1_READONLY`, answered as a node answers (a revert is error 3 with its data; a log range past the module's limit is -32005; `pending` reads as `latest`; transactions of a block are hashes) |
| `eth_sign`, `eth_signTransaction`, `wallet_addEthereumChain`, `wallet_watchAsset`, `eth_subscribe` | Error 4200 |
| any other method | Error -32601 |

- **Events.** A listener for `accountsChanged`, `chainChanged`, `connect` or `disconnect` starts a wait of at most 25 s in main (`door.wait`), asked again while a
  listener is left; main answers it when something changed, with what the Crypto's `page` reports for the site's own origin. What a page is owed is kept per tab and
  dropped when the tab goes to another document.
- **Time.** No time of the browser's ends a request: a question waits for the person, and a signature for the person and then the
  Account, for as long as each takes. The request ends when it is answered, when the page leaves, or when the person presses Cancel (or Escape) on
  the sheet while the Account works (4001, as a Reject). A read the request makes keeps the deadline of the function that reads it.
- **Errors.** A call that fails for the browser's own reason maps to the nearest EIP-1193 error: a Reject, a Cancel, a decline or a closed
  question is 4001, too many calls in flight is -32005, a provider that has gone is 4900, and anything else is -32603 with no detail.
- **No Account.** When no Account answers in the window, `eth_requestAccounts` shows a notice that says why (a private window, no
  OS keyring, no account) and answers 4001 when the person closes it. A close is
  remembered as a Not now would be: a repeated request, and any other ask of the visit, is answered at once with no notice, as in a
  window with an Account. A repeated request while the notice is open joins it.
- **Another wallet name** is another door of its Crypto, mapped onto the codes of its own coin the same way. The Bitcoin one is below.

#### `window.OrivonProviders.BitcoinProvider` over `BTC_0_1` and `BTC_NET_0_1`

A sats-connect dApp (WBIP-004) finds a Bitcoin wallet through `window.btc_providers`, a list of `{ id, name, icon }`, and resolves the
chosen `id` as a path under `window`. Orivon lists `Orivon` with the id `OrivonProviders.BitcoinProvider` in an ordinary tab's top
frame, appending to a list another script made and making it when none did. Like the Ethereum door it is data of the Bitcoin Crypto, exists before the page's first
script, in no frame below the top frame and in no extension page, has no authority of its own, and acts only as the origin the
browser read from the sending frame. It speaks JSON-RPC as the library reads it: `request(method, params)` settles `{ jsonrpc, id,
result }` or `{ jsonrpc, id, error: { code, message } }` and never rejects.

| Request | Answer |
|---|---|
| `getInfo` | The protocol version, `platform: 'web'`, the methods served; with no connection |
| `getAddresses`, `getAccounts`, `wallet_connect` | The ordinary code question for `BTC_0_1` `addresses` and `BTC_NET_0_1_READONLY`, naming both addresses; the `payment` address (the site's index on the list it chose, native SegWit by default) and the `ordinals` address (the same index on the Taproot list beside it); a purpose for another chain is left out, and a request naming nothing else is -32602 |
| `wallet_disconnect` | `null`; takes back every row the door asked for |
| `getBalance` | The confirmed and unconfirmed sats of the payment address, read through the network reads the origin was given; -32002 with no connection |
| `signMessage` | A BIP-322 signature with the payment address after the sign question and a confirmation on every call; -32002 for an address the origin was not given |
| `signPsbt` | The PSBT back with the inputs signed that the page named in `signInputs` (each an address the origin was given, spent by that input) or, when it named none, those that pay to the address the site can sign for; the other inputs lose their key origins before the signer sees them and get them back in the answer. With `broadcast: true` it also asks for `BTC_NET_0_1` `broadcast`, sends the signed transaction once, and answers its id |
| `sendTransfer` | Builds the payment from the confirmed coins of the payment address at the node's normal fee, asks for the sign and broadcast rows in one question, and answers the transaction id after a Confirm |
| any other method | Error -32601 |

- **Errors.** A Reject, a decline or a closed question is -32000, an origin with no connection is -32002, a served method asked
  for something the wallet does not do is -32001, bad parameters are -32602 and anything else is -32603 with no detail.
- **The security of a PSBT.** The Account signs every input that lists one of the person's keys, and a page writes the PSBT, so the
  Crypto signs exactly the inputs the page named and the origin was given the address of, writes the wallet's own key origin on them,
  and strips the origins of every other input. An input whose amount cannot be proven (a native SegWit input with no previous
  transaction) is refused, with the previous transaction read from the Bitcoin node when the page left it out.
- **No Account.** As the Ethereum door: a connecting request shows a notice that says why and is answered -32000 when the person closes it;
  after a close a repeat is answered -32000 at once, with no notice.

`window.nostr` (NIP-07) is the Nostr Crypto's door, mapped onto `NOSTR_0_1` under the same rules as above:

| Request | Answer |
|---|---|
| `getRelays` | An empty map, with no question |
| `getPublicKey` | The ordinary code question for `NOSTR_0_1` `public-key`; the origin's Nostr key in hexadecimal; a decline is `denied` |
| `signEvent` | At the first call, one question for the rows not held yet (`public-key` and `sign`); an event with a field NIP-01 does not know is `invalid` before any question, and a `pubkey` other than the key the origin was given is `invalid` before the confirmation sheet is drawn; the confirmation sheet draws on every call; the event comes back with `id`, `pubkey` and `sig`, held against the event asked about and its NIP-01 hash |
| `nip44.encrypt`, `nip44.decrypt` | A question for `encrypt` apart from signing; a confirmation on every call |
| `nip04.encrypt`, `nip04.decrypt` | `unavailable`, with words that name NIP-44: NIP-04 messages are not authenticated |

A Reject, a decline, a closed question and a withdrawn grant are all `denied` ("User rejected the request."). Asks are serialised
per tab and site, so a client that fires several requests at login is answered as one that waited. When no Account answers in the
window, a request that would ask shows the notice that says why instead, is `denied` when the person closes it,
and a close is remembered as a Not now would be: a repeat is `denied` at once, with no notice.

### Page doors: `window.webln` over the payment sheet

A site that offers Lightning finds a wallet through `window.webln`. Orivon offers the one method a payment needs, `sendPayment`, as a
door of the Bitcoin Crypto whose step `pay` is **`orivon.pay`'s own path**: the invoice becomes a payment the person confirms on the payment sheet, through the same gate, and
the door gives a page nothing `orivon.pay` would not.

- **Where it exists.** In the main world of an ordinary tab's top frame, installed before the page's first script runs, writable and
  configurable; a frame below the top frame and an extension's own page get none.
- **What a call means.**

| Call | Answer |
|---|---|
| `enable()` | Resolves with nothing and asks nothing; the site's right to ask for payments is asked at its first `sendPayment` |
| `sendPayment(paymentRequest)` | A payment, below; resolves `{ preimage }` |
| `getInfo`, `keysend`, `makeInvoice`, `signMessage`, `verifyMessage`, `lnurl` | Rejects `not supported`, asking and drawing nothing |

- **A payment.** The call needs the person's own click or key press in the tab, spent as `orivon.pay`'s is, and the site's
  `PAY_0_1` right to ask, asked once per site and taken back with the same switch. The Crypto reads the invoice and orders the payment, and main holds the order to the amount
  the invoice asks and draws it under the Crypto's name (`main/payments/door-pay.ts`): it must be a main-network
  BOLT 11 invoice with a signature that verifies, a payment hash, an amount in whole satoshis, and time left to cover the lockup of a
  Boltz swap to confirm; otherwise the call is rejected, before any question or sheet, with words that say which. The amount is
  written in Bitcoin to eight places, with one way to be paid: the invoice. The sheet shows that
  amount and the ways to pay it; what the invoice's description says is the page's word and is not shown.
- **The answer.** The preimage the payment ended with is returned only if its SHA-256 is the invoice's payment hash. A payment the
  person did not confirm (Cancel, Escape, no route, a site turned away, a private window, whose person is also told on the sheet or
  the notice) rejects with `The payment was not made.`, and one the person confirmed that did not complete with `The payment did not
  complete.`; neither says which route, leg or asset it was, and so neither tells a page what the person holds.
- **Long payments.** A swap can wait for a block, so the page's call starts the payment and then follows it with long polls, as
  `orivon.pay`'s handle does; the call settles when the payment does.
- **Lightning has no code of its own in this build.** The payment is asked under `PAY_0_1`, and the other methods of the standard are
  not supported because no Lightning node of the person's answers behind this browser.

### `window.orivonIntegration`: the other side of `orivon.use`

A page-hosted integration is the one that answers a code. It runs in a hidden page at its own origin,
and that page, and no other document, has `window.orivonIntegration` (`OrivonIntegrationHost`,
`./integration-host.js`). An ordinary tab, a Web3site's page and a dashboard have no such global, and
`orivon.use` never reaches the integration by name.

- `provide(code, implementation)` answers a code the integration declared, once. The functions are
  checked against the standard's module: one the module does not define, one it defines and the
  implementation lacks, or a group the core answers itself throws `'invalid'`.
- `use` is `orivon.use` on the integration's own grants (the codes in its declaration's `uses`).
- `condition(id, words?, { standing? })` says, in the integration's own words, that something it depends on has gone wrong or is well again (with `standing: true`, that it is wrong now, which reads as failing at once); it never throws and changes only what the person reads.
- `refusal(reason)` makes the error a function throws to decline a call on purpose: the asker reads `'invalid'` and the router's walk ends.
- `unavailable(words)` makes the error a function throws to fail in its own words: the asker reads `<the integration's name>: <words>`, with `words` cleaned as the words of `condition` are, and a bare `'unavailable'` when they are empty once cleaned.
- `net` (`connect`, `connectSecure`, `lookup`) exists only on a type that reaches the network.
- `provideTunnel(open)` exists only on a `tunnel` integration.

A function the integration provides is handed a context with the depth of the chain, its deadline (`Infinity` when its function declares none: never pass it to a timer), a
signal, a `use` bound to the call it serves, a `progress` and a `prove(block?)` that says the answer it is giving is proven, and the arguments the standard defines; never the site, never the request it serves.
A function the standard declares as streaming returns an async iterable (an async generator is one): each value it yields is an
item and the value it returns is the final value, and it is read one item at a time as the asker reads; the signal fires and the
iterable is given back when the stream is cancelled. A handle of the integration's own `use` (the surface's, or the context's)
gives a `CodeStream` for a function that streams, as the page's does. The
section "The page-hosted API" of [`integration-hosting.md`](integration-hosting.md) has the rules.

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
  /** `listen`'s `address`: one literal address to open. */
  readonly address?: ListenAddress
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
pins, for an app of a listed publisher that needs a real process's speed or a native add-on. Any site may ship its worker as a
WebAssembly program instead, which needs no part of this and which the Node shim starts wherever the site ships one.
[`ADR-TBD-a-listed-publishers-app-may-run-its-bare-worker-as-a-process`](../decisions/ADR-TBD-a-listed-publishers-app-may-run-its-bare-worker-as-a-process.md)
holds the decision and its cost. **Everything here is provisional**: the member, the `bare.worker` capability and its
three limits are called only by the Node shim, and go away when no listed app needs a process. An app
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
| `https://<label>.ipns.orivon`, published under an IPNS key on the allow-list | The grant, with no question, on the first start and after every update of the app. It covers only files that Orivon's own reader of `ipns` addresses read: an app kept from files that an integration the person installed served is `'denied'`. The person sees a granted row in the site's permissions and may turn it off; that "off" is stored and the list never turns it back on. In a private window it is off (`'denied'`) until the person turns it on there |
| A loopback origin: `http://127.0.0.1:<port>`, `localhost`, `[::1]` | A question, whether or not the developer's key is listed, under the highest warning Orivon shows, and allowing takes two presses. A yes covers the pack folder and entries shown, and lasts until the origin's last page closes (a reload keeps it) or the session ends. A no stands until the page that asked is loaded again |
| Any other origin: an IPNS key off the list, an ENS name (even one whose content hash is a listed key), an https site, a local file | `'denied'`, with no question |

The allow-list is one file at one IPNS name compiled into the build, read again every hour; a copy that could not be
refreshed stands for 24 hours and then the feature is off until a read succeeds. The grant of a listed key is derived
from the list at each start and never stored, so a key that leaves the list loses it, and its workers stop, at the next
fresh read. The list itself is taken only from Orivon's own reader of its address. A build with no list has every IPNS
origin refused and loopback working.

**Gates, in this order.** Each refuses with an `OrivonError` whose message names the gate. `paths()` goes through 1,
3, 4, 5 and, for its manifest, 6, then asks as 8 does; `run` goes through all of them.

1. The origin is one of the first two rows above and, for a listed key, the person has not turned the row off:
   otherwise `'denied'`.
2. The arguments are a list of strings without a NUL, within their limits: otherwise `'invalid'`.
3. For a listed key, the files kept for the app were read by Orivon's own reader of `ipns` addresses, and so was the page
   that asks when it is served live: otherwise `'denied'`, or `'unavailable'` while no files are kept yet.
4. No tunnel or proxy route applies to the app, for a listed key too: the process dials the network itself, outside the
   broker and the tunnel, so a start under one would show the person's address. Otherwise `'unavailable'`.
5. The platform is supported and the pinned runtime's size and SHA-256 verify, checked before every start: otherwise
   `'unavailable'`.
6. The manifest declares a `bare.worker` pack folder, and `entry` is one of its `entries`: otherwise `'invalid'`.
7. The app runs fewer than `LIMITS.bareWorkers` workers, those still starting included: otherwise `'unavailable'`.
8. For loopback, the person allowed it: otherwise `'denied'`. Nobody is asked about a start that an earlier gate refuses.
9. The pack passes the checks below: otherwise `'invalid'`.

Who read the files, the route, the grant and the listing are looked at again before the process starts, and the grant and listing once more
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

### Secure connect, routed `fetch`, and `orivon.fetch`

`net.connectSecure` above is the whole of ADR-0017's capability surface. The other two parts of
that decision, the page's own `fetch()` reaching a granted host and an app setting headers a page
normally cannot, are **compatibility-layer work, not a new capability**:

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

So an app's own `fetch()` to a granted host has no `orivon.*` entry point and needs no capability
beyond `https.connect`, and neither do HTTP headers. **Reading an address the way a tab loads it**
is a different request: the address is not a host the app was granted, it may be a bare domain or
a name on a scheme only the browser serves, and the answer comes from the browser's own pipeline.
That is [`orivon.fetch`](#orivonfetch), below, with a capability of its own.

### `orivon.fetch`

```ts
orivon.fetch(input, init?)   // => Promise<Response & { url, redirected, checked }>
```

`orivon.fetch` reads one address the way a tab of the calling page would load it, and answers a
web `Response`. A page's own `fetch()` cannot do this: it is checked against the other site's CORS
rules, and it reaches only what the page's origin is allowed to reach. The member needs the `fetch`
grant (below); it is not the routed `fetch` of the section above, which reaches hosts an
`https.connect` grant names.

**The input.** A string of at most 2,048 characters (a `URL` or a `Request` is not one and is `invalid`), one of:

- a bare domain: `vitalik.eth`, `example.com`;
- an `https:` or `http:` address on a name;
- an address on a scheme an installed integration serves, such as `ipfs://`, `bzz://` or `web3://`:
  which schemes exist is decided by the integrations the person has, never by a list here.

A scheme written asks that protocol. A domain with no scheme is decided as the address bar decides
it, by the person's Name resolution priority: an integration the person placed above the built-in
engine reads the name, and one placed below it does not. Text the address bar would search for is
`invalid`; the read never searches. `init` takes `method` (exactly `'GET'`, the default, or
`'HEAD'`; `'get'` is `invalid`), `signal`, and `headers`, a plain object whose only key is the
lowercase `range`: a single byte range (`bytes=0-99`, `bytes=100-`, `bytes=-500`). A `Headers`
object, a list of pairs, `Range` written with a capital and any other key are `invalid`. Only own
data properties are read: an accessor in `init` or `headers` is `invalid` and is never run.

**One pipeline.** `orivon.fetch` has no resolution, scheme, routing or verification logic of its
own. Each step calls the function a tab calls for the same step, never a copy of it:

| Step | The same function a tab calls |
|---|---|
| Typed text to an address | the address bar's parser, the gateway rule included; text it would search for is `invalid` |
| A redirect's address to the one loaded | the loader a link or a redirect goes through, with the address bar's gateway rule |
| The session, and with it the route, the tunnel or proxy, the resolvers and every session hook | the tab's session lookup, with the calling tab's own tunnel choice |
| The verifier's cache partition | the partition stamp a subresource of the calling page gets, so a page that reads its own name reads from its own partition |
| What the name decision gate, the address fence, the certificate check and the verifier's name guard refuse | nothing new: the request runs in that session, so each applies |
| The address shown | the one the address bar shows for an address on that scheme |

A later change to how a tab loads therefore reaches this member with no edit to it, and a test
holds the two to the same answers.

**What a read carries.** No cookies, sent or stored; no credentials; no referrer; no origin of the
page; no protocol scope; and no header but `range`, when the page gave one. A scheme an integration
serves only to the pages of its own scheme therefore answers `unavailable` with `platformCode`
`opens-only`, from a page of that scheme as well. The HTTP cache is not used. No CORS check is made:
a site that forbids other sites to read it is read all the same. The request never asks the person
and never shows a sheet; the grant is the decision.

**What it never reaches.** This computer, and the person's local network, whether named by a
literal in any spelling or by a name that resolves there. A written `localhost`, a literal that is
not public, credentials in the address and, for a name the built-in engine decides, a port other
than the scheme's default are `invalid`. A name that resolves to nothing and one that resolves inside both end `unavailable` with no
`platformCode`, as does a connection that ends at an inside address, so a page cannot map a
network by what is refused. What a page can still learn is which names the person's resolvers
answer; the grant's question says so.

**The `Response`.** A web `Response`, with these meanings:

- `status`, `statusText` and `headers` are as answered, except that `set-cookie`, `set-cookie2`
  and every `x-orivon-*` header are removed. `statusText` is the server's reason phrase when a
  `Response` can carry it, else empty.
- `body` is a stream the page reads at its own pace, and the browser sends no more than the page
  has taken. It is `null` for a HEAD read and for status 204, 205 and 304. `type` is `'default'`.
  The browser sends at most `LIMITS.readWindowBytes` ahead of what the page has read, so a body it
  still holds bytes of keeps its place among `LIMITS.concurrentFetches` until the page reads it to
  its end, cancels it, or drops it and it is collected; one the browser has sent whole frees its
  place unread.
- `url` is the final address in page terms: `ipfs://<cid>/p`, `https://vitalik.eth/x`, an
  integration's `fixproto://hello/`. `redirected` is true only when the read followed a redirect
  the server or the scheme's integration made; a scheme endpoint's canonicalising redirect does not
  count.
- `checked` is true only when the bytes were checked against the content address the name or the
  scheme named, by Orivon or by the reader that serves that kind of address, and no Web3 Score
  provider the person has on rates that reader Level 1. Orivon checks what its own sources read.
  For a kind of address whose reader is an integration, the reader's own check of the bytes is the
  check: it counts when nobody has rated the reader or a provider rated it Level 2 or above, and
  never when a provider rated it Level 1. Either way every
  byte the body delivers was checked before it was delivered. A check that fails before the head
  rejects the call. A file too large for the browser to hold is checked block
  by block as it streams, after the head, so a block that fails its check, or cannot be fetched,
  ends the body's stream with `reset`, never a short body that reads as whole. An integration's own
  scheme and a Web2 site are never checked: `false` says nothing was checked, never that a check
  failed.
- A path the content does not hold, under a name or a content address whose content was found, is
  an answer: status 404, no body, and `checked` true when the content was checked as above. It is
  not a rejection. A Web2 server's own 404 is
  answered as the server sent it, body included, with `checked` false.
- `clone()` keeps `status`, `statusText`, `headers` and the body, and loses `url`, `redirected` and
  `checked`: they belong to the original object alone.

**Errors.** The closed set of `errors.ts`. Each call rejects with one of these and nothing else.

| Code | When |
|---|---|
| `denied` | No live `fetch` grant. Asks nothing and carries no `platformCode`. |
| `invalid` | `input` is not a string or is longer than 2,048 characters; text the address bar would search; a value that is not an address; `file:`, `data:`, `blob:`, `javascript:`, `about:` or one of the shell's own schemes; credentials in the address; a written `localhost` or a literal that is not public; a port other than the scheme's default on a name the built-in engine decides; a bad `init` (method, key, `range`, `signal`); a name the verifier called not a valid name. |
| `unavailable` | A scheme-shaped input no installed integration serves (installing one may make it work); a page the verifier answered in place of the content, with `platformCode` the kind of page (`not-synced`, `unavailable`, `unverifiable`, `unsupported`, a `held` kind, `no-integration`, `opens-only`, or `not-found` for a name with no content to read); a name that resolves to nothing or to an inside address, and every refusal of the fences above, with no `platformCode`; a name on the integration path whose connection its front refused or could not make, with no `platformCode`; more than 20 redirects; a redirect to a scheme no installed integration serves; a call made by a caller that has a route of its own (an installed app that is routed, or a website with a tunnel entry of its own; a website routed only because the whole browser is has none); a read of an installed app's address while that app's session is not yet on its route, with no `platformCode`; any call made in a Worker, a forked child or the child host, which reads nothing. |
| `unreachable` | The connection, the TLS handshake or the name lookup failed for a public address other than such a name. `platformCode` is the network error. |
| `reset` | The peer reset the connection after the head arrived, or the body ended before its length: a block of a streamed file failed its check or could not be fetched after the head. |
| `timeout` | No head within `LIMITS.fetchHeadMs`, or a body that sent nothing for `LIMITS.fetchBodyIdleMs`. |
| `closed` | `signal` aborted, before the head or in the middle of the body, whose stream then errors with it. The closed set has no `AbortError`. |
| `limit` | More than `LIMITS.concurrentFetches` reads of the origin hold an open head or body, or the control channel refused for rate. |
| `revoked` | The grant was withdrawn while the head was pending, which rejects the call, or while a body was open, which errors the stream with it. |

**Limits** (`limits.ts`, each *provisional*): `concurrentFetches` 16, the reads of one origin with
an open head or body; `fetchHeadMs` 90 seconds, which covers the 30 seconds the browser may hold a
name for its decision and then a read through a verifier; `fetchBodyIdleMs` 300 seconds of a body
sending nothing. A run of real pages would settle the first, a cold light-client name measured
against the real networks the second, a long download behind a slow tunnel the third.

**The grant.** Declared in `capabilities` as `"fetch": {}`: presence alone is the ask, and
`FetchCapability` has no field so one can be added later without changing its type. The kind is
`fetch`, with no patterns, because it reads any address. Its risk is 5 (medium, the risk of the
web read standard code's read), below broad, so a held grant does not ask again before a server's
files load. It is asked like any other kind: on visit, under the app's `consentGranularity`, or by
`orivon.app.requestGrant('fetch')`. The settings row says "Read sites and addresses"; the question
says "Read any public site or Web3 address through your browser", does not warn, and explains that
reads leave from the person's connection with no cookies or logins, ignore the limits sites set on
being read by other sites, never reach this computer or the local network, and let the site tell
which names the person's resolvers answer. The call checks what was granted, not what the manifest
declares.

**What this build leaves out.** A call from a caller that has a route of its own answers
`unavailable`, since a read made for it through a tab's session would leave outside that route.
`orivon.fetch` is a call of the page's own: in a Worker, in a child process the page forked and in
the child host it is present but always rejects `unavailable` at once, reads nothing and carries no
`platformCode`, as `orivon.pay` does from a forked child. Methods other than GET and HEAD, and request
headers other than `range`, are not offered. The person's choice to load a held name anyway is
never applied to a read: the name answers `unavailable` with the kind `held`. A name under a domain
found for a proxy answers `unavailable` off that proxy. A port other than 80 for `http:` and 443 for
`https:` is refused on a name the built-in engine decides; on a name an integration answers, the
integration's front and the verifier decide what is accepted. These bound this build; a later build
may lift each, and none changes a type here.

### Two kinds of identity

Per-origin keys alone **cannot support Nostr**: an npub must be the *same* across every client
site, or follows, posts and identity fragment per client, and per-origin keys would issue a
different Nostr identity to snort.social and noStrudel. So `id` yields two distinct things.

| | **App keys** | **Named identities** |
|---|---|---|
| Scope | one origin, silent | cross-origin **by design** |
| Consent | none needed, since it cannot link users across apps | connects automatically on a Web3 Score Level 4 site; elsewhere a one-click or broker grant per site, revocable. A value-bearing action always prompts |
| Backing | `derive(seed, "app", origin)` | the Account's NIP-06 Nostr key (`NOSTR_0_1`), never a key derived from the app keys' seed |
| Consumer | app-internal crypto | `window.nostr` (NIP-07) and `orivon.id.requestIdentity`, which share one grant |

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
- **`identityId`**, wherever Orivon itself derives the key of a named identity (`requestIdentity`'s only kind is an Account
  key, so none does today), is **opaque and broker-generated, never a user-typed name and never derived
  from one.** The user-visible label is stored beside the identity, not used to derive it.
  Otherwise renaming an identity, or merely changing its case, destroys the npub with nothing to
  restore from.

The connect rule for named identities, wallet accounts included: they connect automatically only on a site at Web3
Score Level 4 (trustless); on any other site a one-click or broker grant is asked first; a value-bearing action (a
signature that moves money, a send) always prompts, on every site.

`window.nostr` semantics: injected in an ordinary tab's top frame; first `getPublicKey()` per site connects under the rule above and
answers the site's own Nostr key (`NOSTR_0_1`, the NIP-06 list of the Account); the first `signEvent` asks, in one question, for whichever of
that key and the right to sign the site does not hold yet, and `nip44` needs the right to encrypt apart from signing. `getRelays` answers an empty map, and `nip04`
answers `unavailable` because its messages are not authenticated. `orivon.id.requestIdentity({ kind: 'nostr' })` asks for the same
rows, so a site connected through one is connected through the other and one switch on its Uses page ends both. After connecting, every `signEvent` and
every NIP-44 encryption or decryption still asks the person, kinds 1, 6 and 7 included, because the `account` section
confirms each call whatever the module says; the kind sets only the tone of the question. A client that signs many
events therefore shows many questions. Presence of `window.nostr` is fingerprintable, as it is of every NIP-07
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
the app-supplied `name` is visibly subordinate and marked as claimed by the site; a package name another
origin already holds is refused with words that name the holder (section `id` and `package`).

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

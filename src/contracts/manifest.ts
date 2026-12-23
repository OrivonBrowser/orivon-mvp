// Transcribed from docs/architecture/capability-api.md's "Manifest" section.
//
// manifest.ts - What an app can declare
//
// The manifest is served alongside the app's frontend assets at
// /.well-known/orivon.json and fetched before first run. It DECLARES what an
// app may ask for; the user GRANTS what it actually gets. An app can never
// obtain a capability absent from its manifest, even with user consent, and
// absence means absence, not default-allow (design rules 4 and 5).
//
// NEVER PROBED AUTOMATICALLY. An unsolicited request to every origin the user
// visits is an active, attributable "this visitor runs Orivon" signal, sent
// from a privacy-branded browser. Discovery is a <link rel="orivon-manifest">
// hint in HTML already delivered -- the only trigger; there is no separate
// user action (capability-api.md's 2026-09-03 correction).

import type { DevicesCapability } from './devices.js'

/** Opaque identifier for one persisted grant. See ./capability-api.js. */
export type GrantId = string

/**
 * A host:port pattern such as `"*:*"` or `"api.example.com:443"`, or a port
 * range such as `"6881-6889"`.
 *
 * Patterns are matched against RESOLVED ADDRESSES, never against the hostname
 * the app supplied (security-model.md T12 -- a correct glob matcher fed a
 * hostname is still fully defeated by DNS rebinding).
 */
export type Pattern = string

/**
 * Whether this app's code copes with holding only part of the capabilities it
 * declares. The person chooses either way: the install question has one switch
 * per capability for every app. See `Manifest.consentGranularity`, which is
 * where the default-when-absent and the reason the app (not Orivon) declares it
 * are argued.
 */
export type ConsentGranularity =
  /**
   * The app asked for its capabilities together, and its code may break
   * without one of them. The install question and the key popup warn that
   * turning one off may break it, and a person can still keep a subset, so
   * the app can run holding part of what it declared. It finds out what it
   * holds from `orivon.app.grants()`.
   */
  | 'all-or-nothing'
  /**
   * Each declared capability is its own decision, and the app handles a
   * refused one: no warning shows when a switch is off. The app finds out
   * what it actually got from `orivon.app.grants()`, which may report less
   * than its manifest declared.
   */
  | 'per-capability'

export interface Manifest {
  /** 0 means UNSTABLE: breaking changes are permitted until it reaches 1. */
  readonly orivonApiVersion: 0
  /**
   * Reverse-DNS, and INFORMATIONAL ONLY. The origin is the real isolation key
   * -- it keys storage, the session partition, the grant ledger entry and the
   * derived identity key. An `id` collision with an installed app is surfaced
   * explicitly to the user (security-model.md T18).
   */
  readonly id: string
  /**
   * Self-asserted by the site. The grant prompt renders the ORIGIN as the
   * largest, primary, non-app-controlled element and marks this as merely
   * claimed -- any origin can serve a manifest, so a hostile site can present
   * itself as "Orivon Torrent" with an otherwise identical prompt.
   */
  readonly name: string
  /**
   * Semver core plus optional prerelease; build metadata is stripped and
   * ignored (capability-api.md's "version" section). Backs the per-origin VERSION FLOOR
   * (security-model.md T19): an update below the highest version ever
   * installed is rejected, so a validly-hash-pinned older bundle cannot be
   * replayed to suppress a fix. A version that does not parse as semver FAILS
   * CLOSED -- treated as below the floor -- so the app loader must reject one
   * at first install, not only on update.
   */
  readonly version: string
  /** Path to the app's entry HTML, relative to the manifest's own origin. */
  readonly entry: string
  /**
   * Every other frontend file the app ships, alongside `entry`. Publisher-
   * declared, never inferred (ADR-0011) -- this is the leaf set ADR-0009's
   * bundle hash is computed over. Omit when the app is `entry` alone; an
   * empty array is rejected as the same ambiguity every other optional list
   * in this file rejects it as.
   */
  readonly assets?: readonly string[]
  readonly capabilities: Capabilities
  /**
   * Whether this app's code copes with a refused capability -- see
   * `ConsentGranularity`. **The app declares this, not Orivon**, because
   * only the app's own author knows: code ported from Node or Electron was
   * never written to handle a capability being refused, so a person
   * refusing one of several requested capabilities may get an unhandled
   * crash rather than a smaller version of the app. An app written for
   * Orivon from the start can check `orivon.app.grants()` on purpose and
   * degrade a missing capability gracefully.
   *
   * The person decides in every case. The install question offers one
   * switch per capability for every app, and the key popup and Settings
   * turn each one on or off later. This field decides only whether Orivon
   * warns, while a switch is off, that the app may break (ADR-0085).
   *
   * OMITTED MEANS `'all-or-nothing'`. A manifest that does not say makes no
   * promise to cope with a partial grant, which describes a ported app
   * exactly, so silence keeps the warning.
   *
   * ONE FLAG FOR THE WHOLE MANIFEST, not one per capability: whether the
   * app's own code copes with an incomplete grant is a property of the app
   * as a whole -- a ported app has no code path for a missing filesystem
   * grant any more than for a missing network one, so a finer split would
   * ask an author to answer a question their code does not distinguish.
   */
  readonly consentGranularity?: ConsentGranularity
  /**
   * Asks for the app's documents to be served cross-origin isolated
   * (`Cross-Origin-Opener-Policy: same-origin` and
   * `Cross-Origin-Embedder-Policy: credentialless`), which is what turns on
   * `SharedArrayBuffer`, a shared `WebAssembly.Memory` and `Atomics.wait` in
   * a worker: everything a WebAssembly component built with threads needs
   * (ADR-0036). `true` is the only accepted value; omit it to not ask.
   * OPT-IN, because isolation costs the app two things the web platform
   * charges every isolated page: a window it opens can no longer reach it
   * through `window.opener` (a sign-in popup that reports back that way
   * breaks), and a cross-origin subresource loads without credentials. An
   * app that needs neither loses nothing by declaring it; one that needs
   * either must not.
   */
  readonly crossOriginIsolated?: true
  /** The one ENS name or DNS host the app calls home, in URL host spelling; a judged score counts only there (ADR-0056). */
  readonly domain?: string
  /** Other ENS names or DNS hosts, in URL host spelling, serving this same content: 15 at most, only with `domain`, none repeating it or another.
   * Not a home (installs, updates, grants and storage stay with `domain`, a judged score counts only there, ADR-0056); a Web3 Score provider reads them to check and judge (ADR-0118). */
  readonly otherDomains?: readonly string[]
  /** Where a person reports a problem with this app, on the publisher's own tracker: one absolute `https:` URL (ADR-0096). */
  readonly support?: { readonly issues: string }
}

export interface Capabilities {
  readonly net?: NetCapability
  readonly fs?: FsCapability
  readonly id?: IdCapability
  /**
   * Other sites' documents, two ways. Isolated contexts (ADR-0019): an empty
   * document at an origin the app names, for running that site's own script
   * as that site would -- with none of the person's data there, and no
   * network beyond this app's own `https.connect` grant. Embedded pages
   * (ADR-0039): a site shown inside the app's own page, in a `<webview>`
   * element the app controls. See `capability-api.ts`'s `OrivonWeb`.
   */
  readonly web?: WebCapability
  /**
   * Camera, microphone and/or screen capture (ADR-0032, ADR-0055). Presence
   * of a flag is the declaration, as with `fs` and `id`: there is no narrower
   * "how much camera" to ask for the way `net`'s patterns narrow a host.
   * `true` is the only value the loader accepts; omit a flag to not ask.
   */
  readonly media?: MediaCapability
  /** `navigator.clipboard.readText()`/`read()` (ADR-0032). Same presence-only shape as `media`. */
  readonly clipboard?: ClipboardCapability
  /** An origin-bound encrypt/decrypt pair backed by the OS keyring (ADR-0033). Presence-only: see `OrivonSecrets`. */
  readonly secrets?: SecretsCapability
  /** What the person's Web3 Score provider says about other sites (ADR-0058). Presence-only, like `media`. */
  readonly trust?: TrustCapability
  /** USB HID devices, bounded by filters; each device is still asked (ADR-0068). See `devices.ts`. */
  readonly devices?: DevicesCapability
  /**
   * How much of this computer the app needs above what any site may use
   * without asking. See `ResourcesCapability`.
   */
  readonly resources?: ResourcesCapability
  /**
   * Schemes the shell may route to this app, e.g. `["magnet"]`, delivered to
   * `orivon.app.onOpenUrl`. Declaration alone never wins the default: the
   * person chooses, per scheme, which app a link opens in. `http`, `https`,
   * `file`, `javascript` and `orivon*` are never routed. The URI is validated
   * against a strict grammar before it touches any other code (T23).
   */
  readonly protocols?: readonly string[]
}

/**
 * How many files, programs, threads and bytes of shared memory the app needs.
 * None of the four has a fixed ceiling: each takes any positive whole number.
 * Up to its safe value (`LIMITS.undeclaredResources`) an app uses a resource
 * and nobody is told; above it the manifest says the number and the person is
 * asked, as a warning.
 *
 * A grant's `patterns` for `resources` are the members ABOVE their safe value
 * only, each as `<member>:<number>` in this interface's order, such as
 * `["openFiles:200000", "threads:2000"]`. A manifest whose numbers are all at
 * or below the safe values asks for nothing: no grant, no row, no question. A
 * larger number in an update is a wider grant and is asked again; a smaller
 * one is not.
 *
 * WHAT THE BROWSER COUNTS. `openFiles` is enforced: an app holds that many
 * open `FileHandle`s and picked folders, within what the system gives the
 * browser (see `OrivonFs.open`). `programs`, `threads` and
 * `sharedMemoryBytes` are started by the page's own code, and any website may
 * start workers without asking, so the browser does NOT count them. The grant
 * is what the Node shim reads through `orivon.app.grants()` before it lets a
 * program it runs go above the safe value. The row tells the person what the
 * app says it needs; it is not a wall around the page.
 *
 * A browser that has this capability carries
 * `orivon.app.undeclaredResources`. One that does not refuses a manifest that
 * declares `resources`.
 */
export interface ResourcesCapability {
  /** Files open at once, for the whole site. */
  readonly openFiles?: number
  /** Programs running at once, for one WebAssembly program a page starts and everything it starts in turn. */
  readonly programs?: number
  /** Threads at once, for that same family of programs. */
  readonly threads?: number
  /** Bytes of shared memory at once, for that same family of programs. */
  readonly sharedMemoryBytes?: number
}

export interface NetCapability {
  readonly tcp?: TcpCapability
  readonly udp?: UdpCapability
  readonly https?: HttpsCapability
  /**
   * How many sockets this app may hold open at once -- TcpSocket, UdpSocket
   * and accepted connections combined, the same total `LIMITS.concurrentSockets`
   * bounds. A TLS-terminated socket from `net.connectSecure` counts here too:
   * it is the same handle shape, the same read/write credit windows, and the
   * same OS socket underneath -- ADR-0017 changes who does the handshake, not
   * what the socket costs.
   *
   * DECLARED BY THE APP, SHOWN AT GRANT TIME, ENFORCED BY THE BROKER, exactly
   * as `FsCapability.quotaBytes` already is (owner decision, 2026-09-06). The
   * number a person approves is the app's own stated need rather than a hidden
   * platform default, and it is the honest one to show, because this is also
   * what bounds the memory an app can pin: every open socket carries a read
   * and a write credit window (`readWindowBytes` + `writeWindowBytes`), so the
   * socket count IS the memory ceiling.
   *
   * Omitted means `LIMITS.defaultConcurrentSockets`, deliberately modest --
   * an ordinary app never reaches it, and anything that genuinely needs more
   * (a P2P app talking to a swarm) has to say so, which is the point: the
   * heavy case is always a number the user was shown. Declaring MORE than
   * `LIMITS.concurrentSockets` is not a manifest error; the broker enforces
   * the lower of the two, so the platform ceiling always wins.
   */
  readonly concurrentSockets?: number
}

export interface TcpCapability {
  /**
   * host:port patterns. `"*:*"` is permitted and is what a P2P app genuinely
   * needs -- DHT and peer exchange reach arbitrary hosts. The grant prompt
   * must say so in plain words ("connect to any computer on the internet"),
   * not hide it behind a pattern string. Understating it would be exactly the
   * dishonesty ADR-0006 exists to prevent.
   *
   * Matched against the RESOLVED address, same as every pattern in this
   * interface (T12) -- unaffected by `HttpsCapability` below, which is a
   * separate grant with a different, and differently justified, matching
   * rule.
   */
  readonly connect?: readonly Pattern[]
  /**
   * Port ranges to accept inbound connections on, split by who may reach
   * them (ADR-0034). See `BindScopes`.
   */
  readonly listen?: BindScopes
}

export interface UdpCapability {
  /**
   * Port ranges to receive datagrams on, split by who may reach them
   * (ADR-0034). Same rules as `TcpCapability.listen`.
   */
  readonly bind?: BindScopes
  /** host:port patterns, same rules as tcp.connect. */
  readonly send?: readonly Pattern[]
}

/**
 * ADR-0034. Two separately declared and granted ways to accept inbound
 * traffic on a port, because the two claims are materially different: one
 * program on this device asking to be reachable by other programs on this
 * SAME device reads nothing like a program asking to be reachable by every
 * device on the network, and the internet if the router lets it in. A
 * manifest declaring `network` also covers `local` -- the broader grant
 * subsumes the narrower one, so an app never needs both to get the wider
 * reach.
 *
 * At least one of the two must be present; an empty `BindScopes` is
 * rejected as the same ambiguity every other optional list in this file
 * rejects it as. Each list follows `TcpCapability.connect`'s existing port
 * rules: `"*"` is REJECTED, a declared range is required, and privileged
 * ports below 1024 are denied outright at every tier.
 */
export interface BindScopes {
  /**
   * Reachable only by other programs on this same computer -- other
   * Orivon apps included, since nothing here is scoped to one app's own
   * processes. Never reachable from the local network or the internet,
   * whatever the router lets in.
   */
  readonly local?: readonly Pattern[]
  /**
   * Reachable from every device on the local network, and from the
   * internet if the router lets it in. The distinct, more serious prompt
   * (capability-api.md's open item A9, point 1) names this reach in
   * plain words, the same way `tcp.connect: ["*:*"]` must.
   */
  readonly network?: readonly Pattern[]
}

/**
 * TLS terminated on the trusted side (ADR-0017): the broker performs the
 * handshake, certificate chain validation and hostname verification, using
 * the encryption stack already in the shipped runtime -- no new dependency
 * (Rule 8 unaffected). `net.connectSecure` hands the app back a
 * `SecureTcpSocket`: `net.connect`'s `TcpSocket` shape, carrying plaintext
 * bytes, plus what the handshake established (./handles.js).
 *
 * A SEPARATE GRANT FROM `TcpCapability`, deliberately -- `net.tcp.connect`'s
 * raw path is unaffected by this capability's existence. Two apps that both
 * declare network access can present very differently to the person
 * granting it: "connect to any computer on the internet" (raw TCP) reads as
 * a materially different, scarier claim than "reach any HTTPS website"
 * (this capability), and collapsing them into one grant would either
 * understate the first or overstate the second.
 */
export interface HttpsCapability {
  /**
   * host:port patterns, same syntax as `TcpCapability.connect` -- including
   * `"*:*"` for unlimited HTTPS, which a manifest may legitimately declare
   * (ADR-0017). **The prompt must render this breadth as visibly as
   * `tcp.connect: ["*:*"]` already must** (`open-questions.md` A100): the
   * widest permission in the system must not look identical to a narrow
   * one just because its name sounds tamer.
   *
   * MATCHED AGAINST THE HOSTNAME THE APP ASKED FOR, not the resolved
   * address -- the one deliberate departure from every other pattern list
   * in this file, and it is safe rather than a regression of T12.
   * `tcp.connect` matches on the resolved address because nothing else ties
   * a hostname to who actually answered; here, the broker's own certificate
   * and hostname verification already does that binding cryptographically
   * -- an attacker who controls DNS still cannot present a certificate a
   * trusted root signed for that hostname. Matching on the verified
   * hostname is what lets the grant prompt name the real site the app is
   * talking to (ADR-0017's "the trusted side sees the real hostname, so a
   * grant can name it directly").
   */
  readonly connect?: readonly Pattern[]
}

export interface FsCapability {
  /**
   * ENFORCED, not advisory (capability-api.md's open item A9, point 3). Advisory means a buggy
   * or hostile app fills the user's disk -- security-model.md T11, and a
   * genuinely bad first-run experience for a torrent-first browser. The broker
   * maintains a running per-origin byte counter, checks it on write, and
   * yields 'limit' when exceeded, reconciling against the directory on startup
   * rather than walking the tree on every operation.
   */
  readonly quotaBytes?: number
}

export interface IdCapability {
  /** Curve names the app may pass to `orivon.id.publicKey`/`sign`, e.g. `["secp256k1"]`. Omitted means none. */
  readonly curves?: readonly string[]
}

/**
 * ADR-0019 and ADR-0039. The prompt names every origin listed here, in words
 * that say what it means: "run code as www.youtube.com, in a private, empty
 * session"; "show any website inside itself, and read and change what those
 * pages show".
 */
export interface WebCapability {
  /**
   * Origins the app may open an isolated context at. Each is an EXACT
   * `https://host` or `https://host:port` origin -- no wildcard, no path, no
   * userinfo, and never an address literal outside public unicast
   * (security-model.md T12) or a `localhost` name. A grant's `patterns` for
   * `web.context` are these strings, compared exactly.
   */
  readonly contexts?: readonly string[]
  /**
   * Sites the app may show inside its own page (ADR-0039). Its own
   * capability kind, `web.embed`, granted and revoked apart from
   * `web.context`: showing a person a page and running a script as that
   * page's site are different powers, and a person may want one without the
   * other.
   */
  readonly embed?: EmbedCapability
}

/**
 * ADR-0039. An app holding a `web.embed` grant may put a `<webview>` element
 * in its page: a browser view inside its own layout, showing a site of its
 * choosing, with the element's interface as Electron defines it (`src`,
 * `loadURL`, `reload`, `executeJavaScript`, `insertCSS`, `findInPage`,
 * `send` and the `ipc-message` event, `setAudioMuted`, ...). The element is
 * the web platform's own idea of an embedded browser, older than this
 * project, and an engine beneath Orivon that lacks it would supply one to
 * keep apps written against this working (ADR-0002).
 *
 * Every page the app shows runs in a storage partition of this app's own:
 * apart from the person's ordinary browsing, apart from the app's own
 * partition, and kept across restarts, so a site the app shows can keep the
 * person signed in. The page's renderer is sandboxed, gets the shell's own
 * preload and never the app's, has no `orivon.*` and no path to the app's
 * grants, and cannot itself embed. A window it asks for never opens and a
 * download it starts is cancelled; the app is told of each
 * (`capability-api.ts`'s `EmbedPopup` and `EmbedDownload`, ADR-0047). The
 * app can read what those pages show and change it -- the element's own
 * methods already allow that -- so the prompt says exactly that, with a
 * warning, and a person who declines keeps every other grant.
 */
export interface EmbedCapability {
  /**
   * Which sites. Each entry is one of three things:
   *
   * - An exact `http://host[:port]` or `https://host[:port]` origin,
   *   compared exactly. It may be a private address or a `localhost` name,
   *   and the person granting it sees that address.
   * - `"*"`, any site on the web. It never reaches an address literal
   *   outside public unicast or a `localhost` name (security-model.md T12).
   * - A local pattern (ADR-0047): `http://*.localhost:<port>` or
   *   `http://*.<name>.localhost:<port>`. It names every origin with
   *   exactly one label where `*` stands, on that port, and is how an app
   *   shows pages it serves itself, each site at an origin of its own.
   *
   * A LOCAL PATTERN REACHES ONLY A LISTENER THIS APP ITSELF HOLDS on that
   * port (`orivon.net.listen`, from its page, a worker or a child). While
   * the app holds none there, a page under the pattern does not load, so
   * the pattern never shows another program's server. Its grammar is fixed:
   * `http` only, since nothing on this computer holds a certificate the
   * browser trusts for a `localhost` name; a port written out, from 1024
   * up; `*` as the leftmost label and the only one; and `<name>`, when
   * present, one or more labels of lowercase letters, digits and hyphens.
   *
   * Sites under one `<name>.localhost` are different origins and still the
   * same site: a cookie one of them sets for `<name>.localhost` reaches the
   * others. The bare `*.localhost` form keeps each site's cookies apart,
   * and is the one to use for sites that do not trust each other.
   *
   * `"*"` may be listed with other entries. Each adds what `"*"` does not
   * reach: an exact origin is never resolved, so it may be on this computer
   * or a private network, and a local pattern is this computer by
   * definition.
   *
   * A page the app shows may load a document, in its top frame or a frame
   * inside it, only from these origins; a subresource is the page's own
   * business. A grant's `patterns` for `web.embed` are these strings.
   */
  readonly origins: readonly string[]
}

/**
 * ADR-0032. `true` is the only accepted value for any flag -- `false` and
 * an empty object are both rejected, the same "presence, not a value, is the
 * ask" rule `Capabilities.media` documents. A grant for `media.camera`,
 * `media.microphone` or `media.screen` carries no patterns of its own (there
 * is no narrower "which camera"), so a person granting this sees exactly what
 * was declared.
 */
export interface MediaCapability {
  readonly camera?: true
  readonly microphone?: true
  /**
   * A screen, a window or a tab (ADR-0055). The app only asks for it: which
   * one is shared is chosen by the person in Orivon's picker each time, so
   * declaring this never selects a surface and never captures one unprompted.
   */
  readonly screen?: true
}

/** ADR-0032. Same `true`-only shape as `MediaCapability`. */
export interface ClipboardCapability {
  readonly read?: true
}

/**
 * ADR-0033. No fields in v0 -- presence alone is the declaration, exactly as
 * `IdCapability` above carries no field for "which app keys": there is one
 * kind of secret this capability offers, an origin-bound encrypt/decrypt
 * pair, so there is nothing narrower for a manifest to ask for yet.
 */
export interface SecretsCapability {}

export interface TrustCapability { readonly score?: true }

/**
 * One capability actually granted to one origin.
 *
 * KEYED ON (origin, capability, pattern set) -- capability-api.md's open item A9, point 2. The
 * pattern set is load-bearing and not decoration: the re-consent trigger is a
 * SUBSET CHECK over it, not a comparison of capability kinds. An update
 * changing `connect: ["api.example.com:443"]` to `connect: ["*:*"]` requests
 * no new capability KIND and would install silently under a kind comparison --
 * the user granted "talk to one host" and the app would hold "connect to any
 * computer on the internet", which is the exact grant journey 1 puts on
 * camera.
 */
export interface Grant {
  readonly id: GrantId
  /** Web origin: scheme + host + port. A local file's is its `file:` URL (empty host, no query or fragment); its grants persist like a website's. */
  readonly origin: string
  readonly capability: CapabilityKind
  /** What was granted. Empty for capabilities that carry no patterns. */
  readonly patterns: readonly Pattern[]
  readonly grantedAt: number
}

export type CapabilityKind =
  | 'tcp.connect'
  /** Reachable only from this device (ADR-0034). */
  | 'tcp.listen.local'
  /** Reachable from the local network, and the internet if the router lets it in (ADR-0034). */
  | 'tcp.listen.network'
  /** Reachable only from this device (ADR-0034). */
  | 'udp.bind.local'
  /** Reachable from the local network, and the internet if the router lets it in (ADR-0034). */
  | 'udp.bind.network'
  | 'udp.send'
  | 'https.connect'
  | 'fs'
  | 'id'
  | 'web.context'
  /** A site shown inside the app's own page (ADR-0039); its patterns are `EmbedCapability.origins`. */
  | 'web.embed'
  | 'media.camera'
  | 'media.microphone'
  | 'media.screen'
  | 'clipboard.read'
  | 'secrets'
  | 'trust.score'
  /** One HID device filter per pattern, in `devices.ts`'s canonical string (ADR-0068). */
  | 'devices.hid'
  /** More of this computer than the safe values; its patterns are `ResourcesCapability`'s members above them. */
  | 'resources'

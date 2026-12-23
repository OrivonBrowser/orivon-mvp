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

import type { BareCapability } from './bare.js'
import type { DevicesCapability } from './devices.js'
import type { EmbedCapability } from './embed.js'
import type { Integration, IntegrationWidget } from './integrations.js'
import type { StandardCode } from './standards.js'
import type { NetCapability, Pattern } from './manifest-net.js'

// The network declarations live in their own file, because this one is at the source-size limit.
export type { NetCapability, TcpCapability, UdpCapability, BindScopes, HttpsCapability, Pattern } from './manifest-net.js'

/** Opaque identifier for one persisted grant. See ./capability-api.js. */
export type GrantId = string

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
   * The package name, written as Android writes one (`com.example.prices`):
   * `PACKAGE_LIMITS.nameMinLabels` to `nameMaxLabels` labels of lower-case
   * letters, digits and hyphens, none starting or ending with a hyphen, at
   * most `PACKAGE_LIMITS.nameLength` characters. The origin that offers this
   * manifest is one package, and this is its name. On one browser a name
   * belongs to the first origin that installs it, and only that origin updates
   * it. Names that start `orivon.` are the browser's own, and an `id` that is
   * not a usable name (a display title, upper case, a reserved or an
   * address-derived name) is replaced by the origin's host, reversed
   * (`org.uniswap.app` for `app.uniswap.org`). A name equal to or under the
   * origin's reversed host is shown as verified. The name never keys anything
   * the origin keys: storage, the session partition, the grant ledger entry and
   * the derived identity key stay the origin's.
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
   * Asks for the app's documents to be served cross-origin isolated (`Cross-Origin-Opener-Policy:
   * same-origin` and `Cross-Origin-Embedder-Policy: credentialless`), which is what turns on
   * `SharedArrayBuffer`, a shared `WebAssembly.Memory` and `Atomics.wait` in a worker: everything a
   * WebAssembly component built with threads needs (ADR-0036). `true` is the only accepted value; omit it to
   * not ask. OPT-IN, because isolation costs the app two things the web platform charges every isolated page:
   * a window it opens can no longer reach it through `window.opener` (a sign-in popup that reports back that
   * way breaks), and a cross-origin subresource loads without credentials. An app that needs neither loses
   * nothing by declaring it; one that needs either must not.
   */
  readonly crossOriginIsolated?: true
  /** The one ENS name or DNS host the app calls home, in URL host spelling; a judged score counts only there (ADR-0056). */
  readonly domain?: string
  /** Other ENS names or DNS hosts, in URL host spelling, serving this same content: 15 at most, only with `domain`, none repeating it or another.
   * Not a home (installs, updates, grants and storage stay with `domain`, a judged score counts only there, ADR-0056); a Web3 Score provider reads them to check and judge (ADR-0118). */
  readonly otherDomains?: readonly string[]
  /** Where a person reports a problem with this app, on the publisher's own tracker: one absolute `https:` URL (ADR-0096). */
  readonly support?: { readonly issues: string }
  /**
   * The integrations this Web3site carries, for the browser to offer and a
   * person to add: `integrations.ts`. Declaring one grants nothing and
   * installs nothing, and an Orivon that predates the field ignores it. At
   * most `INTEGRATION_LIMITS.declarations`.
   */
  readonly integrations?: readonly Integration[]
  /** How the package this manifest names (`id`) is described to a person: `PackageInfo`. An Orivon that predates the field ignores it. */
  readonly package?: PackageInfo
  /**
   * Standard codes this site expects to ask for with `orivon.use`, so the
   * browser can show them before the first call. Every code is still asked
   * for when `orivon.use` runs, and each is checked with the grammar that
   * call checks. At most `INTEGRATION_LIMITS.standards`.
   */
  readonly standards?: readonly StandardCode[]
  /**
   * Views this site offers a dashboard to place. A widget is part of the
   * Dashboard type, not a type of its own, so any site may offer one. At most
   * `INTEGRATION_LIMITS.widgets`.
   */
  readonly widgets?: readonly IntegrationWidget[]
}

/**
 * What a person reads about a package before and after adding it. Every member
 * is self-asserted, like `Manifest.name`, and optional; the block is not empty
 * when present. Changing it on an update is not a widening and asks nothing again.
 */
export interface PackageInfo {
  /** One line of at most `PACKAGE_LIMITS.summaryLength` characters. */
  readonly summary?: string
  /** Plain text, line breaks allowed, at most `PACKAGE_LIMITS.descriptionLength` characters. */
  readonly description?: string
  /**
   * An image drawn on the package's card, as a path in the bundle: PNG, WebP or ICO, or SVG, at most
   * `PACKAGE_LIMITS.pictureBytes`. The browser vets the file by its content as it does `IntegrationBase.icon`, and draws a mark of its own when it refuses it.
   */
  readonly picture?: string
  /** The package's own page, an HTML file in the bundle: shown at `orivon://integrations/GUI/<name>`, and linked from a site as `orvint://GUI/<name>`. It may be the `entry` of one of the site's `dashboard` integrations, which the browser then opens as a tab of its own that runs as the site, and never offers as the dashboard of a new tab. With `guiHost`, a link or `window.open` the person presses on this page opens an ordinary tab, for an `https` address the drawing declaration's granted `https.connect` covers; that tab may navigate once to a loopback port the declaration listens on. */
  readonly gui?: string
  /**
   * The `id` of the declaration of this manifest whose session draws `gui`, and so whose `uses` and grants the page calls with: a `page` integration that is neither a `dashboard` nor an `ai-agent` (the person is
   * asked about each call of an agent, and a page of the package has no such question), and present only beside a `gui` that is no dashboard's page. The page gets that declaration's `orivonIntegration.use` and nothing else
   * of it (no `provide`, `net`, `secrets` or `condition`); every call it makes is that declaration's call, asked of the person and answered as one from the declaration's own page. Without it the first of the site's
   * page integrations that starts draws the page, and the page can call nothing. A manifest that names an id it does not declare, or a declaration of a kind that cannot draw, is refused; a name of a declaration
   * this Orivon skipped (a type it does not know) is left out of the block alone, as it is in a manifest an earlier build pinned.
   */
  readonly guiHost?: string
  /** One absolute `https:` URL, as `support.issues` is. */
  readonly homepage?: string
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
  /** What the Web3 Score providers the person has on say about other sites (ADR-0058). Presence-only, like `media`. */
  readonly trust?: TrustCapability
  /** Read any address the way a tab loads it, with `orivon.fetch` (`fetch.ts`). Presence-only, like `secrets`: `"fetch": {}`. */
  readonly fetch?: FetchCapability
  /** Which packages and integrations are installed in this browser (`OrivonIntegrations`, `installed.ts`). `list: true` is the only value the loader accepts, like `trust`. */
  readonly integrations?: IntegrationsCapability
  /** This computer's id for this site alone (`OrivonApp.clientId`, `app.ts`). `id: true` is the only value the loader accepts, like `trust`. */
  readonly install?: InstallCapability
  /** USB HID devices, bounded by filters; each device is still asked (ADR-0068). See `devices.ts`. */
  readonly devices?: DevicesCapability
  /** A Pear desktop app's worker started as a process (provisional): only a listed publisher's app or a loopback page may hold it. See `bare.ts`. */
  readonly bare?: BareCapability
  /**
   * Programs the person installed that the browser starts and exchanges lines of text with (`OrivonNative`, `integration-host-native.ts`). An INTEGRATION's only, and only a `network-node`
   * whose every code is Orivon's own code of an AI model (`nodeKind` `model`, no definer): a site's manifest that declares it is refused, and no site is ever granted it.
   */
  readonly native?: NativeCapability
  /**
   * Schemes the shell may route to this app, e.g. `["magnet"]`, delivered to
   * `orivon.app.onOpenUrl`. Declaration alone never wins the default: the
   * person chooses, per scheme, which app a link opens in. `http`, `https`,
   * `file`, `javascript` and `orivon*` are never routed. The URI is validated
   * against a strict grammar before it touches any other code (T23).
   */
  readonly protocols?: readonly string[]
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

/** `Capabilities.native`: 1 to 4 programs, each named once. */
export interface NativeCapability { readonly programs: readonly NativeProgram[] }

/** One program an integration may run, described whole, so that the browser starts nothing the manifest does not state. */
export interface NativeProgram {
  /** `'claude-code'`: the grant's pattern, the grammar of `IntegrationBase.id`. */
  readonly name: string
  /** `'Claude Code'`: what the person reads. Plain text of at most 60 characters. */
  readonly title: string
  /** `'claude'`: a file name, never a path; `.exe` is added on Windows. */
  readonly file: string
  /** At most 8 folders looked in before the search path, each absolute or starting with `~/`, the person's home folder. */
  readonly places?: readonly string[]
  /** Whole command lines, 1 to 8, by name: each is a fixed list of arguments, and a connect names one of them and gives none of its own. */
  readonly commands: Readonly<Record<string, readonly string[]>>
  /** Names of environment variables passed on beside the browser's own short list. */
  readonly env?: readonly string[]
  /** Files, folders or Windows registry keys whose presence refuses the start, a folder only when it holds something; `{user}` stands for the person's account name. It can only narrow. */
  readonly refuseWhile?: readonly string[]
}
export interface IntegrationsCapability { readonly list?: true }
export interface InstallCapability { readonly id?: true }

/**
 * `orivon.fetch` (`fetch.ts`). No fields in v0: presence alone is the declaration, as `SecretsCapability` above,
 * and the interface stays an object so a later option can be added without changing the type of `fetch`.
 */
export interface FetchCapability {}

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
  /** Web origin: scheme + host + port, or an integration principal (`integration:<origin>#<declarationId>`). A local file's is its `file:` URL (empty host, no query or fragment); its grants persist like a website's. */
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
  /** Open a port on the person's router to the internet, and dial from it (`TcpCapability.router`). Its patterns are port ranges. */
  | 'tcp.router'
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
  /** `orivon.fetch` (`fetch.ts`). Carries no patterns: it reads any address. */
  | 'fetch'
  | 'integrations.list'
  | 'install.id'
  /** One HID device filter per pattern, in `devices.ts`'s canonical string (ADR-0068). */
  | 'devices.hid'
  /** Run the programs `Capabilities.native` names, one program name per pattern. An integration's only. */
  | 'native.run'
  /** `orivon.bare.run` (provisional); no patterns. See `bare.ts`. */
  | 'bare.worker'

// Transcribed from docs/architecture/integrations.md, section "What a manifest may declare".
//
// integrations.ts - What a Web3site declares about the integrations it carries
//
// Held in its own file so manifest.ts stays under the source-size limit;
// `Manifest.integrations` and `Manifest.widgets` there are the members that
// point here. Declaring an integration grants nothing and installs nothing:
// the person installs it from the site, and the integration's own grants are
// asked at that moment. An Orivon that predates this file ignores the fields,
// and one that does not know a `type` skips that entry.

import type { HidDeviceFilter } from './devices.js'
import type { StandardCode } from './standards.js'

/**
 * Every kind of integration, one per row of the catalogue in
 * docs/architecture/integrations.md. A Standard boundary module's `kind`
 * (`src/standards/module-format.ts`) names the type that implements its
 * code, so each kind but `core` is one of these.
 */
export const INTEGRATION_TYPES = [
  'account',
  'crypto',
  'address-list',
  'payment',
  'network-node',
  'tunnel',
  'name-resolution',
  'data-gathering',
  'web3-score',
  'extension',
  'library',
  'standard',
  'catalogue',
  'dashboard',
  'search',
  'link-scheme',
  'ai-agent',
  'protocol'
] as const

export type IntegrationType = typeof INTEGRATION_TYPES[number]

/**
 * Bounds on what a manifest may declare. An entry past a per-entry bound (an
 * `id` or `name` too long) is skipped and logged, as an entry of an unknown
 * type is, and the rest load. More entries than `declarations`, `standards`
 * or `widgets` allows makes the loader ignore that whole field and log it.
 */
export const INTEGRATION_LIMITS = {
  /** Entries in `Manifest.integrations`. */
  declarations: 16,
  /** Bytes of the file `IntegrationBase.icon` names (64 KiB). */
  iconBytes: 65536,
  /** Characters of `IntegrationBase.id`. */
  idLength: 40,
  /** Characters of `IntegrationBase.name`. */
  nameLength: 60,
  /** Codes in `Manifest.standards`. */
  standards: 16,
  /** Entries in `Manifest.widgets`. */
  widgets: 8
} as const

/**
 * How an integration runs.
 *
 * - `page`: a hidden page of the site, at the integration's own origin,
 *   answering the browser through a channel it is handed.
 * - `component`: a hash-pinned WebAssembly component the browser runs,
 *   sealed, inside the integration's hidden host; it has no sockets of its
 *   own unless its type carries traffic and it holds that grant.
 * - `data`: no running code, a declaration or a feed the browser reads.
 *
 * The Node bridge belongs to this build's Electron shell. An integration on
 * the web platform, `window.orivon` and WebAssembly depends on nothing
 * Electron supplies, so an engine beneath Orivon without Electron can host it.
 */
export type IntegrationHosting = 'page' | 'component' | 'data'

/** A standard code an integration calls through the browser, as a site does with `orivon.use`. */
export interface IntegrationUse {
  /** A well-formed standard code: the grammar `orivon.use` checks. */
  readonly code: StandardCode
  /**
   * `true` when the integration still works without this code. Omitted, the
   * code is mandatory and the install prompt says so.
   */
  readonly optional?: boolean
  /** One line, shown beside the code in the install prompt and the integration's page. */
  readonly why: string
}

/**
 * What every integration declares, whatever its type. The `type` and the
 * members that belong to it are on the interfaces that extend this one.
 */
export interface IntegrationBase {
  /**
   * Lower-case letters, digits and hyphens, starting with a letter, at most
   * `INTEGRATION_LIMITS.idLength`. Unique within the manifest: it names this
   * entry in the grants the integration holds and in the person's order of
   * preference. The id of a `link-scheme` entry may not start with `links-`:
   * that is the start of the id the browser gives the row it makes for an app
   * the person chose. A fresh read of a manifest skips such an entry, and a
   * manifest the browser pinned may still list it: the browser neither offers
   * nor installs it.
   */
  readonly id: string
  /**
   * What the person reads, at most `INTEGRATION_LIMITS.nameLength`
   * characters. Self-asserted, like `Manifest.name`.
   */
  readonly name: string
  /** Omitted means the type's own default, listed in docs/architecture/integrations.md. */
  readonly hosting?: IntegrationHosting
  /** The hidden page of a `page` integration, or the page of a `dashboard`, as a path in the site's bundle. */
  readonly entry?: string
  /** The WebAssembly file of a `component` integration, as a path in the site's bundle. */
  readonly module?: string
  /** SHA-256 of `module` (or of the file the type names), lower-case hexadecimal. */
  readonly hash?: string
  /** The interface a `component` exports for the browser to call. */
  readonly export?: string
  /**
   * `true` when this integration may run for its own site alone, with no
   * install, while the browser has none for what the site needs.
   */
  readonly onTheFly?: boolean
  /**
   * Ask to keep running with no tab of the site open. Its own grant, asked
   * at install. `true` is the only accepted value; omit it to not ask.
   */
  readonly background?: true
  /** The standard codes this integration calls; each is a grant the person sees at install. */
  readonly uses?: readonly IntegrationUse[]
  /**
   * A page of an Account, as a path in the site's bundle, that the browser
   * draws inside the confirmation of an operation that Account signs.
   * Other integrations are not given a body, except an AI agent, whose
   * `panel` is the page it is asked through. The browser draws the frame and
   * the facts around it and the Reject and Confirm buttons; the page can
   * show device steps and options, but cannot answer.
   */
  readonly panel?: string
  /**
   * An image the browser may draw beside the integration's name, as a path
   * in the site's bundle: PNG, WebP or ICO, or SVG, at most
   * `INTEGRATION_LIMITS.iconBytes`. Self-asserted, like `name`. The browser
   * vets the file by its content and may refuse it, and then draws the
   * type's own mark. A value that is not a path inside the bundle refuses the
   * manifest, as any other path does; only a file that fails the content
   * check falls back to the type's own mark. An integration whose icon equals
   * a built-in's mark, or whose name equals a built-in's, is drawn with its
   * type's own mark instead, never with its own icon or the built-in's.
   * Changing it on an update is not a widening and asks nothing again.
   */
  readonly icon?: string
}

/** What an Account's algorithm is, in the words of the Account document. */
export interface AccountAlgorithm {
  readonly mode: string
  readonly scheme: string
  readonly capabilities: readonly string[]
}

/** Where an Account's key lives and which paths it can derive. */
export interface AccountKey {
  /** Which paths the Account can derive, in the grammar of the Account document (`m/44'/60'/0'/0/{0-*}`). */
  readonly keyList: readonly string[]
  /** Where the secret lives: on this computer, on a device, or somewhere else. */
  readonly held: 'here' | 'device' | 'elsewhere'
  /** With `held: 'elsewhere'`, the one network code the Account reaches the key through. */
  readonly transport?: StandardCode
}

/** The chain an Account signs for and the largest payload it signs. */
export interface AccountContext {
  readonly chain?: string
  readonly network?: string
  /** The largest payload, in bytes, the Account will sign. */
  readonly maxPayloadSize: number
}

/**
 * One kind of key an Account holds and what it can do with it. The words
 * for `mode`, `scheme` and `capabilities` are the Account document's.
 */
export interface AccountDescriptor {
  readonly algorithm: AccountAlgorithm
  readonly key: AccountKey
  readonly context: AccountContext
}

/** Keys held and signing done, for what the descriptors list. */
export interface AccountIntegration extends IntegrationBase {
  readonly type: 'account'
  readonly descriptors: readonly AccountDescriptor[]
  /**
   * Devices it may be offered as its own grant, each a filter written as for
   * `Capabilities.devices.hid`; each device is still asked.
   */
  readonly hid?: readonly HidDeviceFilter[]
}

/** The one implementation of each crypto code it lists (`BTC_0_1`). */
export interface CryptoIntegration extends IntegrationBase {
  readonly type: 'crypto'
  readonly codes: readonly StandardCode[]
}

/** Addresses for a crypto code, with no keys of its own. */
export interface AddressListIntegration extends IntegrationBase {
  readonly type: 'address-list'
  readonly codes: readonly StandardCode[]
}

/** The payment legs it carries, such as `atomic-swap:BTC>XMR`. */
export interface PaymentIntegration extends IntegrationBase {
  readonly type: 'payment'
  readonly legs: readonly string[]
}

/** Network codes it answers (`BTC_NET_0_1`, `IPFS_0_1`), ordered with fallback among the nodes the person has. */
export interface NetworkNodeIntegration extends IntegrationBase {
  readonly type: 'network-node'
  readonly codes: readonly StandardCode[]
  /** `true` when the node runs on this computer and can be asked about its own state. */
  readonly local?: boolean
  /** A page of the integration, as a path in the site's bundle, that lets the person run or tune the node. */
  readonly runner?: string
}

/** Carries the browser's own traffic. */
export interface TunnelIntegration extends IntegrationBase {
  readonly type: 'tunnel'
  readonly kinds: readonly ('tcp' | 'udp')[]
}

/**
 * The records of the namespaces it lists. A namespace is a dot and a label (`.sol`), or `*`: every top-level domain no
 * other group of resolvers claims. The label may be a top-level domain ICANN delegates (`.com`).
 */
export interface NameResolutionIntegration extends IntegrationBase {
  readonly type: 'name-resolution'
  readonly namespaces: readonly string[]
  /** The names codes it answers (`NAMES_0_1`, `NAMES_0_2`, `NAMES_0_3`); `NAMES_0_1` when left out. `NAMES_0_2` adds the group that changes where a name points, and `NAMES_0_3` lets it answer addresses. */
  readonly codes?: readonly StandardCode[]
}

/** The bytes of the record types it lists, such as `arw`. */
export interface DataGatheringIntegration extends IntegrationBase {
  readonly type: 'data-gathering'
  readonly records: readonly string[]
  /** An `https:` address that serves the records, when no code needs to run. */
  readonly endpoint?: string
}

/** Judgements about sites, published at an address. */
export interface Web3ScoreIntegration extends IntegrationBase {
  readonly type: 'web3-score'
  /** Where the provider's results are published: an `ipfs://` address, an ENS name or an `https:` URL. */
  readonly address: string
  /** The kinds of verdict it gives. Omitted, every kind the format defines. */
  readonly outputs?: readonly string[]
}

/** Acts on any website. `hash` is the SHA-256 of the `.crx` file. */
export interface ExtensionIntegration extends IntegrationBase {
  readonly type: 'extension'
  readonly crx: string
  readonly hash: string
}

/**
 * A shared WebAssembly module with no state and no grants of its own. Its
 * `library` id and `hash` name the one copy sites share; `IntegrationBase.id`
 * is only this entry's own name in the manifest.
 */
export interface LibraryIntegration extends IntegrationBase {
  readonly type: 'library'
  /** The shared id, `lib.<name>@<semver>` (`lib.zk-groth16@1.2.0`), the same across every site that carries the module. */
  readonly library: string
  readonly module: string
  readonly hash: string
}

/** The definition of a standard code: a Standard boundary module, as a path in the site's bundle. */
export interface StandardIntegration extends IntegrationBase {
  readonly type: 'standard'
  readonly code: StandardCode
  readonly module: string
  readonly hash: string
}

/** Suggestions for the whole browser, read from a signed feed. */
export interface CatalogueIntegration extends IntegrationBase {
  readonly type: 'catalogue'
  readonly feed: string
}

/** The new-tab page. Widgets are `Manifest.widgets`, not a type. */
export interface DashboardIntegration extends IntegrationBase {
  readonly type: 'dashboard'
}

/** An engine for the address bar. */
export interface SearchIntegration extends IntegrationBase {
  readonly type: 'search'
  /** The address a search goes to, with the query where `%s` stands. */
  readonly url: string
  /** The address that returns suggestions for a query typed so far. */
  readonly suggest?: string
}

/** Opens links of the schemes it lists (`magnet`, `nostr`). */
export interface LinkSchemeIntegration extends IntegrationBase {
  readonly type: 'link-scheme'
  readonly schemes: readonly string[]
}

/**
 * The assistant that turns what the person says into calls to standard codes.
 * One is active. It runs as a hidden page with no network of its own, so
 * everything it does outside its own storage is a call to a code in `uses`,
 * under the grants the person gave it at install: the functions of the groups
 * granted are its tools. The browser, not the agent, decides which of its
 * calls the person confirms.
 */
export interface AiAgentIntegration extends IntegrationBase {
  readonly type: 'ai-agent'
  /**
   * The page the person talks to the agent through, as a path in the site's bundle. Required: an agent the person cannot open
   * has nothing to be asked through. The browser draws the frame around it (the agent's name and site, a close and Stop) and
   * keeps the page where it can never pass for the browser's own UI. It runs in the agent's host session under the same seal,
   * so it has no network either, and it reaches the agent's `entry` with a `BroadcastChannel` and nothing else.
   */
  readonly panel: string
}

/**
 * A server a protocol integration reaches with sockets of its own, and why. The need is a grant of its own, as a code in `uses`
 * is: required, it is on from the install; `optional`, it starts off, the install question says so, and the person turns it on
 * and off on the integration's page.
 */
export interface IntegrationNet {
  /**
   * `host:port`: one lower-case host name (never a wildcard or an address) and one port, at most 120 characters in all. The
   * integration reaches this server over `https`, the name checked against its certificate, and no other.
   */
  readonly server: string
  /**
   * `true` when the integration still works without this server. Omitted, the need is required and the install question
   * says so. An optional need starts off, and accepting the install never turns it on.
   */
  readonly optional?: boolean
  /** One line of at most 160 characters, shown beside the server in the install question and the integration's page. */
  readonly why: string
}

/** Serves the pages of the address schemes it lists: `<scheme>://<name>/<path>` opens in a tab at `https://<label>.<scheme>.orivon`, every answer the integration's. */
export interface ProtocolIntegration extends IntegrationBase {
  readonly type: 'protocol'
  /**
   * The servers it reaches, which narrow its reach to them. Omitted, its sockets reach any public server, as those of every
   * other type that reaches the network, for a protocol whose peers cannot be listed. Present, even as an empty list, it
   * reaches only the servers it names that are on (none for an empty list). At most 8, each server once. A server it names
   * after an install, or an optional need that becomes required, is asked again; one it names for the first time arrives
   * off when it is optional; dropping the list is a wider reach, which is asked again too.
   */
  readonly net?: readonly IntegrationNet[]
  /** Each a lower-case letter, then lower-case letters and digits, at most 31 characters in all (it becomes a host label). */
  readonly schemes: readonly string[]
  /** A name under a top-level domain the browser serves (`.eth`) written after the scheme opens that name's own site, never asking this integration. `true` is the only accepted value. */
  readonly followsNames?: true
  /** Shown over a tab while one of its pages loads, as this integration's words under its name. */
  readonly loadingScreen?: { readonly title: string, readonly detail?: string }
}

/** One integration a Web3site carries, told apart by `type`. */
export type Integration =
  | AccountIntegration
  | CryptoIntegration
  | AddressListIntegration
  | PaymentIntegration
  | NetworkNodeIntegration
  | TunnelIntegration
  | NameResolutionIntegration
  | DataGatheringIntegration
  | Web3ScoreIntegration
  | ExtensionIntegration
  | LibraryIntegration
  | StandardIntegration
  | CatalogueIntegration
  | DashboardIntegration
  | SearchIntegration
  | LinkSchemeIntegration
  | AiAgentIntegration
  | ProtocolIntegration

/**
 * A small view any Web3site may offer for a dashboard to place. It is part
 * of the Dashboard type, not a type of its own: the site declares it, the
 * person's dashboard decides whether and where it shows.
 */
export interface IntegrationWidget {
  /** Same rules as `IntegrationBase.id`; unique among the manifest's widgets. */
  readonly id: string
  /** At most `INTEGRATION_LIMITS.nameLength` characters. */
  readonly name: string
  /** The widget's page, as a path in the site's bundle. */
  readonly entry: string
  /** CSS pixels the widget needs at least, across. */
  readonly minWidth?: number
  /** CSS pixels the widget needs at least, down. */
  readonly minHeight?: number
}

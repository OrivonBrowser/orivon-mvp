// Transcribed from docs/architecture/integrations.md's "The declaration" section.
//
// integrations.ts - What a Web3site declares about the integrations it carries
//
// Held in its own file so manifest.ts stays under the source-size limit;
// `Manifest.integrations` and `Manifest.widgets` there are the members that
// point here. Declaring an integration grants nothing and installs nothing:
// the person installs it from the site, and the integration's own grants are
// asked at that moment. An Orivon that predates this file ignores the fields,
// and one that does not know a `type` skips that entry.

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
  'link-scheme'
] as const

export type IntegrationType = typeof INTEGRATION_TYPES[number]

/** Bounds on what a manifest may declare. A declaration past one is refused whole. */
export const INTEGRATION_LIMITS = {
  /** Entries in `Manifest.integrations`. */
  declarations: 16,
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
 * - `component`: a WebAssembly component, hash-pinned, run by the browser in
 *   a process of its own.
 * - `data`: no running code, a declaration or a feed the browser reads.
 *
 * Nothing here is shaped like Electron, so every integration written now
 * runs on a platform that has none.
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
   * preference.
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
   * A page of the integration, as a path in the site's bundle, that the
   * browser draws inside the confirmation of an operation this integration
   * takes part in. The browser draws the frame and the facts around it and
   * the Confirm button; the page can show device steps and options, and can
   * reject, but cannot confirm.
   */
  readonly panel?: string
}

/**
 * One kind of key an Account holds and what it can do with it. The words
 * for `mode`, `scheme` and `capabilities` are the Account document's.
 */
export interface AccountDescriptor {
  readonly algorithm: {
    readonly mode: string
    readonly scheme: string
    readonly capabilities: readonly string[]
  }
  readonly key: {
    /** Which paths the Account can derive, in the grammar of the Account document (`m/44'/60'/0'/0/{0-*}`). */
    readonly keyList: readonly string[]
    /** Where the secret lives: on this computer, on a device, or somewhere else. */
    readonly held: 'here' | 'device' | 'elsewhere'
    /** With `held: 'elsewhere'`, the one network code the Account reaches the key through. */
    readonly transport?: StandardCode
  }
  readonly context: {
    readonly chain?: string
    readonly network?: string
    /** The largest payload, in bytes, the Account will sign. */
    readonly maxPayloadSize: number
  }
}

/** One kind of USB HID device an Account integration uses: both numbers are integers from 0 to 0xFFFF. */
export interface IntegrationHidDevice {
  readonly vendorId: number
  readonly productId?: number
}

/** Keys held and signing done, for what the descriptors list. */
export interface AccountIntegration extends IntegrationBase {
  readonly type: 'account'
  readonly descriptors: readonly AccountDescriptor[]
  /** Devices it may be offered as its own grant, bounded here; each device is still asked. */
  readonly hid?: readonly IntegrationHidDevice[]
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

/** The records of the namespaces it lists, such as `.sol`. */
export interface NameResolutionIntegration extends IntegrationBase {
  readonly type: 'name-resolution'
  readonly namespaces: readonly string[]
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
 * name is `IntegrationBase.id`, and the module is named by that id and its hash.
 */
export interface LibraryIntegration extends IntegrationBase {
  readonly type: 'library'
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

/**
 * A small view any Web3site may offer for a dashboard to place. It is part
 * of the Dashboard type, not a type of its own: the site declares it, the
 * person's dashboard decides whether and where it shows.
 */
export interface IntegrationWidget {
  /** Same rules as `IntegrationBase.id`; unique among the manifest's widgets. */
  readonly id: string
  readonly name: string
  /** The widget's page, as a path in the site's bundle. */
  readonly entry: string
  /** CSS pixels the widget needs at least, across. */
  readonly minWidth?: number
  /** CSS pixels the widget needs at least, down. */
  readonly minHeight?: number
}

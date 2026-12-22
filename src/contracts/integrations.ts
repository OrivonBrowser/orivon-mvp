// Transcribed from docs/architecture/integrations.md, section "What a manifest may declare".
//
// integrations.ts - What a Web3site declares about the integrations it carries
//
// Held in its own file so manifest.ts stays under the source-size limit;
// `Manifest.integrations` and `Manifest.widgets` there are the members that
// point here. Declaring an integration grants nothing and installs nothing:
// the person installs it from the site, and the integration's own grants are
// asked at that moment. An Orivon that predates this file ignores the fields,
// and one that does not know a `type` skips that entry. The Account type and
// its document are in ./account-descriptors.ts, the protocol type in
// ./integration-protocols.ts and the search type in ./integration-search.ts, which hold the types that grew past this file.

import type { AccountIntegration } from './account-descriptors.js'
import type { LoadRowDeclaration, ProtocolIntegration } from './integration-protocols.js'
import type { NameGateway } from './name-gateways.js'
import type { SearchIntegration } from './integration-search.js'
import type { Capabilities } from './manifest.js'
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
 * The members of `Capabilities` that reach a network: `net` (tcp, udp, https and the sockets they hold), `fetch` and `web`. An
 * integration of a type in `NETWORK_FREE_TYPES` may declare none of them.
 */
export const NETWORK_CAPABILITIES = ['net', 'fetch', 'web'] as const satisfies readonly (keyof Capabilities)[]

/** The types that hold the person's keys and addresses: they may declare no member of `NETWORK_CAPABILITIES`. Every other type may declare any member a site can. */
export const NETWORK_FREE_TYPES = ['account', 'crypto'] as const satisfies readonly IntegrationType[]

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
  /** Characters of `SearchIntegration.keyword`. */
  keywordLength: 20,
  /** Characters of `IntegrationBase.name`. */
  nameLength: 60,
  /** Codes in `Manifest.standards`. */
  standards: 16,
  /** Entries in `Manifest.widgets`. */
  widgets: 8
} as const

/**
 * Bounds on a package: the name an offering origin's manifest `id` gives it
 * and the `Manifest.package` block that describes it. A field past a bound
 * refuses the manifest, as `support.issues` does.
 */
export const PACKAGE_LIMITS = {
  /** Characters of a package name. */
  nameLength: 120,
  /** Labels (the parts between dots) of a package name, at least and at most. */
  nameMinLabels: 2,
  nameMaxLabels: 8,
  /** Characters of `PackageInfo.summary`, which is one line. */
  summaryLength: 120,
  /** Characters of `PackageInfo.description`. */
  descriptionLength: 4000,
  /** Bytes of the file `PackageInfo.picture` names (512 KiB): a banner is larger than an icon. */
  pictureBytes: 524288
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
   * What it asks for as a site does: the site manifest's own `Capabilities`, read by the same reader and held to the same limits.
   * Declaring it grants nothing. An integration of a type in `NETWORK_FREE_TYPES` (an Account, a Crypto) may declare no member of
   * `NETWORK_CAPABILITIES`. An Account asks for USB devices as `devices.hid` and for the camera as `media.camera`, as any principal
   * does, and has no microphone or screen. An Account that declares either keeps every key on this computer or on a device and uses no
   * code, so what the device or the camera shows it has no way out. Any other type may declare any member a site can.
   */
  readonly capabilities?: Capabilities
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

/** The one implementation of each crypto code it lists (`BTC_0_1`). */
export interface CryptoIntegration extends IntegrationBase {
  readonly type: 'crypto'
  readonly codes: readonly StandardCode[]
  /** The names pages find this coin under. Answered while this is the active Crypto of a code it lists. At most 4. */
  readonly page?: readonly PageDoor[]
  /** What can be held and paid with this coin. At most 64. */
  readonly assets?: readonly CoinAsset[]
}

/** One name a Crypto's coin is found under in a page. The browser draws it from this data; no code of the Crypto runs in the page. */
export interface PageDoor {
  /** `ethereum`, or a member of an object of its own (`OrivonProviders.BitcoinProvider`). A name the page's window already has is not taken. */
  readonly name: string
  /** What pages list it as: `Orivon`. Its picture is the declaration's icon. */
  readonly title: string
  /** Functions, by dotted name; each returns a promise. `nip44.encrypt` makes the object `nip44`. At most 32. */
  readonly methods: readonly string[]
  /** Functions that answer the same plain value at once (`isConnected`: true). At most 16. */
  readonly constants?: Readonly<Record<string, string | number | boolean>>
  /** Events a page may listen for; gives the object `on`, `off`, `addListener`, `removeListener`, `removeAllListeners`. At most 16. */
  readonly events?: readonly string[]
  /** How a failure reaches the page: an error with `code` and `data`, or a JSON-RPC response. */
  readonly failure: 'throws' | 'json-rpc'
  /** Tells pages it is there: an event with `{ info, provider }`, sent at load and whenever the page sends `asks`; or an entry added to a list. */
  readonly announce?: { readonly event: string, readonly asks: string, readonly rdns: string } | { readonly list: string }
  /** Requests that ask the person something. With no Account or no Crypto able to answer, these show the notice and end with `declined`; every other request ends with `absent`. At most 32. */
  readonly asks: readonly string[]
  readonly declined: PageDoorError
  readonly absent: PageDoorError
}

/** The error a page is given when a request cannot be answered. */
export interface PageDoorError {
  readonly code: string | number
  readonly message: string
}

/** A coin or token that can be held and paid with. */
export interface CoinAsset {
  readonly code: StandardCode
  /** The coin or token's symbol; on a test network the symbol, `@` and the network: `USDC@sepolia`. */
  readonly asset: string
  readonly title: string
  readonly decimals: number
  readonly test?: true
  /** What a name is asked for to be paid in it (ENSIP-9, ENSIP-11). */
  readonly coinType?: number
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
  /** `true` when the node answers only a call that serves a tunnel, by its instance on that tunnel, and is never asked one that serves none; the walk goes on to the next node. The only accepted value. */
  readonly tunnelOnly?: true
}

/** Carries the browser's own traffic. */
export interface TunnelIntegration extends IntegrationBase {
  readonly type: 'tunnel'
  readonly kinds: readonly ('tcp' | 'udp')[]
}

/**
 * What a call to a contract of a name system does, as one of a closed list. The browser words each shape itself: the headline,
 * the rows and the chips of the signing sheet are its own, and a declaration only says which shape a function is and which
 * argument plays which part. A function that fits no shape is not declared, and a shape is added by a browser release, never by
 * a declaration. Each shape names the arguments it takes and the reads it needs (`NameCallFunction.now`, `NameCallFunction.nameOf`).
 */
export type NameCallShape =
  /** Registers a name. Takes `name`. Needs `now`: the holder of the name, `name` to `address`. */
  | 'claim-name'
  /** Gives a name to an account. Takes `name` and `account`. Needs `now`: the holder, `name` to `address`. */
  | 'give-name'
  /** Changes a record of a name, or where it points. Takes `name`, optionally `key`, and `value`. Needs `now`: the record, `name` and `key` if the function has one, to the kind of `value`. */
  | 'set-record'
  /** Removes a record of a name. Takes `name` and optionally `key`. Needs `now`: the record, `name` and `key` if the function has one, to a value. */
  | 'clear-record'
  /** Lets an account change the records of a name. Takes `name` and `account`. Needs `now`: the manager, `name` to `address`. */
  | 'set-manager'
  /** Stops the manager of a name changing its records. Takes `name`. Needs `now`: the manager, `name` to `address`. */
  | 'clear-manager'
  /** Shows a name as the name of the signing address. Takes `name`. Needs `now`: the primary name, `signer` to a name. */
  | 'set-primary'
  /** Stops showing a name for the signing address. Takes no argument. Needs `now`: the primary name, `signer` to a name. */
  | 'clear-primary'
  /** Gets a name ready to become a token. Takes `name`. Needs no read. */
  | 'prepare-wrap'
  /** Makes a name a token the signer holds. Takes `name`. Needs no read. */
  | 'wrap'
  /** Turns a token back into its name. Takes `token`. Needs `nameOf`: the name a token stands for, `token` to a name. */
  | 'unwrap'

/**
 * The part one argument of a declared function plays, and how the browser reads its bytes. Every argument has exactly one part,
 * and a part is used by at most one argument of a function. The ABI type of the argument has to be the one its part is read from:
 *
 * - `name` is a `bytes32` read `as: 'label-bytes32'` (the label's bytes from the left, the rest zero) or `'namehash'` (the name's hash, as a name system's
 *   resolvers may take it), `bytes` read as `'dns-name'` (DNS wire format), or `string` read as `'name-string'` (the whole name). A hash cannot be read back
 *   into a name, so the sheet shows a name for `'namehash'` only when a candidate hashes to it: the name the call in progress was made for, which the
 *   chain that asked carries (the name a names function it serves was called with). A call whose hash no candidate matches is drawn with the hash and
 *   the caution that the browser cannot tell which name it changes; what the name holds now is still the browser's read of that hash.
 * - `key` is a `string`: the name of a record.
 * - `account` is an `address`.
 * - `token` is a `uint256`: the id of a wrapped name.
 * - `value` is read `as: 'address'` (an `address`), `'text'` (a `string`), `'contenthash'` (`bytes`) or `'bytes32'` (a `bytes32`).
 *
 * An argument of any other type (an array, a tuple, an integer that is not a token) cannot be declared.
 */
export type NameCallArg =
  | { readonly role: 'name', readonly as: 'label-bytes32' | 'namehash' | 'dns-name' | 'name-string' }
  | { readonly role: 'key' }
  | { readonly role: 'account' }
  | { readonly role: 'token' }
  | { readonly role: 'value', readonly as: 'address' | 'text' | 'contenthash' | 'bytes32' }

/**
 * A view function the browser calls itself, to read what a declared call changes. The browser passes each argument from the
 * call it is drawing (`name`, `key` and `token` as the call wrote them, `signer` as the address that signs), asks through the
 * person's own Ethereum node at the latest block, and decodes the answer strictly as `returns`. What the integration's own
 * resolver answers plays no part: the value the sheet draws as the one now is the browser's read, shown as such, and marked
 * `(not verified)` when the node cannot prove it.
 */
export interface NameCallRead {
  /** Canonical: `name(type,type)`, with no spaces and no parameter names. */
  readonly signature: string
  /** What the browser passes for each parameter of `signature`, in order. */
  readonly args: readonly ('name' | 'key' | 'signer' | 'token')[]
  /** How the answer is read. */
  readonly returns: 'address' | 'text' | 'contenthash' | 'bytes32' | 'label-bytes32' | 'dns-name' | 'name-string'
}

/** One function of a declared contract: how the browser recognises a call to it and what it says about it. */
export interface NameCallFunction {
  /** Canonical: `name(type,type)`, with no spaces and no parameter names. The browser computes the selector from it and finds the selector in the contract's code. */
  readonly signature: string
  /** What the function does, as one of the browser's shapes. */
  readonly shape: NameCallShape
  /** The part each argument plays, one per parameter of `signature`, in order. */
  readonly args: readonly NameCallArg[]
  /** The read of what the call changes, for every shape that lists one. */
  readonly now?: NameCallRead
  /** The read of the name a token stands for, for `unwrap`. */
  readonly nameOf?: NameCallRead
}

/**
 * One contract of a name system, with the functions the browser may word. The code hash and the namespace are what the browser
 * checks the contract by, not what it takes on trust: it compares the code at `address` (and, behind a proxy, at
 * `implementation`) against these hashes at install and again at every signing sheet, and a call to a contract whose code
 * changed reads as an unknown call, with a warning that the description no longer holds.
 */
export interface NameCallContract {
  /** An Ethereum chain the browser runs a node for. */
  readonly chainId: number
  /** `0x` and 40 lower-case hexadecimal digits. */
  readonly address: string
  /** `0x` and 64 lower-case hexadecimal digits: the Keccak-256 hash of the code at `address`. */
  readonly codeHash: string
  /**
   * For an ERC-1967 proxy: the implementation it points to and the hash of that code. The browser reads the proxy's
   * implementation slot and checks it against this address. Omitted for a contract that is not a proxy, which the browser
   * checks holds no proxy slot; any other kind of proxy is refused.
   */
  readonly implementation?: { readonly address: string, readonly codeHash: string }
  /** The namespace the contract's names belong to: one of the integration's own `namespaces`, and never `*`. */
  readonly namespace: string
  /** At most 16. Each is a function the browser words, and the others are not read. */
  readonly functions: readonly NameCallFunction[]
}

/**
 * The records of the namespaces it lists. A namespace is a dot and a label (`.sol`), or `*`: every top-level domain no
 * other group of resolvers claims. The label may be a top-level domain ICANN delegates (`.com`).
 */
export interface NameResolutionIntegration extends IntegrationBase {
  readonly type: 'name-resolution'
  readonly namespaces: readonly string[]
  /** The names codes it answers (`NAMES_0_1`, `NAMES_0_2`, `NAMES_0_3`, `NAMES_PAY_0_1`, `NAMES_OWNER_0_1`); `NAMES_0_1` when left out. `NAMES_0_2` adds the group that changes where a name points, `NAMES_0_3` addresses, `NAMES_PAY_0_1` which account a name is paid to and `NAMES_OWNER_0_1` which account controls it, the last two always beside one of the others. */
  readonly codes?: readonly StandardCode[]
  /**
   * The contracts of its name system, at most 4, whose calls the browser words in its own terms on the signing sheet
   * instead of 'Contract call (unknown function)'. Omitted, those calls read as any unknown call does. The browser refuses the
   * install when a declaration claims a function one of its own readers owns or one that forwards or grants authority
   * (`multicall`, `execute`, `upgradeTo`, `transferOwnership`, `grantRole`), a contract it pins for any purpose or another
   * installed integration declares, a signature that is not canonical, an argument with no part or a type outside `NameCallArg`,
   * a function that does not fit its shape, a namespace the integration does not serve, or code that does not match
   * (the hash, the proxy slots, a `DELEGATECALL`, a selector the code does not hold).
   *
   * A declaration is read only while the integration is on and answers for the name's ending, every Web3 Score provider
   * the person uses lists its hash (`sha256:` of the canonical JSON of one entry of this list) under the contract's `operation` evaluation,
   * and the code still matches. An entry that changes is another hash and reads again once the providers list
   * that one. It never changes the risk of a call: screening reads the payload without it, so a call to a contract is rated
   * as it is with no declaration. The browser draws names inside the integration's namespace only, from ASCII labels.
   */
  readonly contracts?: readonly NameCallContract[]
  /** The web hosts that serve its names, at most 4: an address under one opens as the name while the person has accepted that (`NameGateway`). */
  readonly gateways?: readonly NameGateway[]
}

/** The bytes of the record types it lists, such as `arw`. */
export interface DataGatheringIntegration extends IntegrationBase {
  readonly type: 'data-gathering'
  readonly records: readonly string[]
  /** An `https:` address that serves the records, when no code needs to run. */
  readonly endpoint?: string
  /** The rows it brings, at most `LOAD_ROW_LIMITS.rows`, ids unique, at most one row of a type without an `id`: one per `records` entry, a missing one taking every default. */
  readonly loadRows?: readonly LoadRowDeclaration[]
}

/** Judgements about sites, published at an address. */
export interface Web3ScoreIntegration extends IntegrationBase {
  readonly type: 'web3-score'
  /** Where the provider's results are published: an `ipfs://` address, a name (lower case, two labels or more, 253 characters at most, under a top-level domain that is not kept for special use or for a home network, such as `localhost`, `test` or `local`) or an `https:` URL. */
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

/** Opens links of the schemes it lists (`magnet`, `nostr`). */
export interface LinkSchemeIntegration extends IntegrationBase {
  readonly type: 'link-scheme'
  readonly schemes: readonly string[]
  /** `'payment'`: the browser asks this integration's hidden page (`entry`, required) what a link of these schemes asks to be paid (`LINK_PAYMENT_0_1`'s `read`) and opens the payment sheet on the tab the link was in. The page is never told which page held the link and signs and sends nothing: the person confirms in the sheet. Omitted: the links go to an app, as for any link scheme. */
  readonly opens?: 'payment'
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

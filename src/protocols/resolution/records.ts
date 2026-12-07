// What a name resolver returns and what a data gatherer reads: the records,
// where each one came from, and the failures both can report. Plain data, so
// it crosses a MessagePort unchanged. Rationale: README.md's Design notes.

import { lookalikeKey } from './lookalike.js'
import { MAX_STEP_BY } from './progress.js'

/**
 * A contenthash, decoded (ENSIP-7). CIDs and keys stay strings here so this
 * directory needs no IPFS library; the gatherer parses them and refuses what
 * does not parse.
 */
export type ContentPointer =
  | { readonly kind: 'ipfs', readonly cid: string }
  /** Swarm content: the root chunk's address as a CIDv1 of codec swarm-manifest over keccak-256. */
  | { readonly kind: 'swarm', readonly cid: string }
  /** An IPNS name that is a public key, as a libp2p-key CID string. Its record is signed. */
  | { readonly kind: 'ipns-key', readonly key: string }
  /** An IPNS name that is a DNS name: its last hop is a DNSLink TXT record, which DNS can forge. `target` is the one DNSLink value this record stands for, when the name's values were read already. */
  | { readonly kind: 'dnslink', readonly domain: string, readonly target?: string }
  /** A web server named by a record: `https` is checked against the site's own certificate and nothing else, `http` is not checked at all. */
  | { readonly kind: 'url', readonly scheme: 'https' | 'http', readonly url: string }
  /** An Arweave transaction id, in base64url. */
  | { readonly kind: 'arweave', readonly id: string }
  /** A torrent, by its info-hash in hex: 40 characters for version 1, 64 for version 2. */
  | { readonly kind: 'magnet', readonly infohash: string, readonly version: 1 | 2 }
  /** An EthFS file, named by the pointer of its File: `0x` and 40 hexadecimal digits, in lower case. */
  | { readonly kind: 'ethfs', readonly pointer: string }
  /** A contract that serves the name's website through web3://: its address in lower case, and the chain it is on (`eth`, `es-m` when it keeps its files in EthStorage, any other ERC-3770 name or id as written, which no row here reads). */
  | { readonly kind: 'web3', readonly address: string, readonly chain: string }
  /** A DDOC bundle, by the hash of its tree (ADR-0029). It names what a check is made against; no bytes can be fetched from it. */
  | { readonly kind: 'ddoc-root', readonly bundleHash: string }
  /** A link a name offers a person to follow. It never loads. */
  | { readonly kind: 'link', readonly url: string }
  /** A codec this build does not know: shown as unsupported, never guessed at. */
  | { readonly kind: 'unsupported', readonly protocol: string }

/**
 * The Ethereum node that answered a read, and whether it proves its answers. `provider` is the name the person sees ("Helios", "dRPC"),
 * which the page that shows a name's evidence says in words.
 */
export interface AnsweredBy {
  /** The node's identity, which a pin keeps: display names are not unique, ids are. */
  readonly id: string
  readonly provider: string
  /** Whether the node checked its answer against the consensus it follows: only then does a record count as proven. */
  readonly proven: boolean
}

/** The light client Orivon runs, which proves every answer: what a record or a pin with no `answeredBy` was read from. */
export const HELIOS: AnsweredBy = { id: 'helios', provider: 'Helios', proven: true }

/** The longest `AnsweredBy.provider` a message from the verifier host may carry. */
export const MAX_NODE_NAME = 64

/**
 * The ways `name` reads as letters and digits alone: folded for compatibility (a full-width letter is the plain one), then read as Unicode's table of look-alikes
 * reads it, as typed and in lower case because the table is case-sensitive (a capital I reads as an l), then as plain ASCII that a font draws alike is read (`lookalike.ts`:
 * l, i and 1; 0 and o; rn and m; vv and w). Spacing, punctuation, accents and the letters of another script that draw the same make no second name; a name matches when
 * any of its readings does.
 */
const comparable = (name: string): string[] => {
  const folded = name.normalize('NFKC')
  return [folded, folded.toLowerCase()].map(lookalikeKey)
}

/** Every reading of each of `names`, for `readsAs` to compare a name's readings with. */
const readingsOfAll = (names: Iterable<string>): ReadonlySet<string> => new Set([...names].flatMap(comparable))

const readsAs = (name: string, known: ReadonlySet<string>): boolean => comparable(name).some((reading) => known.has(reading))

/** What the browser calls itself, which no installed integration or package may be called. */
const BROWSER_NAME = 'orivon'

const BROWSER = readingsOfAll([BROWSER_NAME])

/** The names of the sources Orivon itself reads a record from, which no installed resolver may be shown as. */
const BUILTIN_SOURCES = readingsOfAll(['helios', BROWSER_NAME, 'orivonsensresolver', 'ens', 'dns', 'theaddress', 'fixture', 'testfixture'])

/**
 * Whether `name` reads as the browser's own, whatever its case and spelling, or the letters of another script that draw the same (`isBuiltinSourceName`'s reading of a name). An
 * integration or package so named is refused at its install: its name is drawn in the browser's own rows and sheets.
 */
export function readsAsTheBrowser (name: string): boolean {
  return readsAs(name, BROWSER)
}

/** Whether `name` would read as one of the sources Orivon itself reads records from, in "As <name> said, not proven". */
export function isBuiltinSourceName (name: string): boolean {
  return readsAs(name, BUILTIN_SOURCES)
}

/** The names the built-in resolvers' steps go by on the loading screen. */
export const RESOLVER_TITLES = { ipfs: 'IPFS', ipns: 'IPNS', swarm: 'Swarm' } as const

const BUILTIN_RESOLVER_TITLES = readingsOfAll(Object.values(RESOLVER_TITLES))

/** What follows the name of an installed resolver that would read as one of Orivon's own. */
const RESOLVER_QUALIFIER = ' (installed resolver)'

/** The longest name the registry row of an installed resolver is shown by in the words of a record's source, before the qualifier is added. */
const MAX_RESOLVER_NAME = MAX_NODE_NAME - RESOLVER_QUALIFIER.length

/** Printable text without control or format characters (bidi overrides, zero-width joiners). */
const UNSHOWABLE_TEXT = /[\p{Cc}\p{Cf}]/gu

/**
 * The name an installed resolver's answers are said to come from: its row's name, cleaned and cut to a length the verifier host
 * may carry, and qualified when it would read as one of Orivon's own sources, so a resolver called "Helios" is never shown as
 * the light client.
 */
export function integrationSourceName (name: string): string {
  const shown = name.replace(UNSHOWABLE_TEXT, '').trim().slice(0, MAX_RESOLVER_NAME).trim()
  const base = shown === '' ? 'Name resolver' : shown
  return isBuiltinSourceName(base) ? `${base}${RESOLVER_QUALIFIER}` : base
}

/**
 * The name an installed resolver's step goes by: its row's name, cleaned, and qualified when it would read as a resolver of Orivon's own (the title of a built-in
 * resolver, or a source name `isBuiltinSourceName` knows), so a step is never shown as the built-in resolver's by a resolver that took its name.
 */
export function installedResolverTitle (name: string): string {
  const shown = name.replace(UNSHOWABLE_TEXT, '').replace(/\s+/gu, ' ').trim()
  const base = shown === '' ? 'Name resolver' : shown
  if (!isBuiltinSourceName(base) && !readsAs(base, BUILTIN_RESOLVER_TITLES)) return base
  return `${base.slice(0, MAX_STEP_BY - RESOLVER_QUALIFIER.length).trim()}${RESOLVER_QUALIFIER}`
}

/** A resolver's shown name without the qualifier that marks one a person installed: for a resolver of a package the build itself carries, which is never described as an installed one. */
export const carriedResolverName = (shown: string): string => shown.endsWith(RESOLVER_QUALIFIER) ? shown.slice(0, -RESOLVER_QUALIFIER.length) : shown

const NODE_QUALIFIER = ' (installed node)'

/**
 * The name an installed Ethereum node's answers are said to come from: the name its row gives it, cleaned and cut to a length the verifier host may
 * carry, and qualified when it would read as one of Orivon's own sources, so a node called "Helios" is never shown as the light client.
 */
export function installedNodeName (name: string): string {
  const shown = name.replace(UNSHOWABLE_TEXT, '').trim().slice(0, MAX_NODE_NAME).trim()
  if (shown === '') return 'Ethereum node'
  return isBuiltinSourceName(shown) ? `${shown.slice(0, MAX_NODE_NAME - NODE_QUALIFIER.length).trim()}${NODE_QUALIFIER}` : shown
}

/** How a record reached this machine. */
export type Provenance =
  /** Read from Ethereum at `block` by `answeredBy`: proven only when that node proves. `offchain`: a CCIP-Read answer took part, checked inside the call. */
  | { readonly via: 'chain', readonly block: number, readonly offchain: boolean, readonly answeredBy: AnsweredBy }
  /** Read from DNS, unauthenticated. */
  | { readonly via: 'dns', readonly domain: string }
  /** The address itself names the content, as `ipfs://<cid>` does: nothing was looked up to reach it. */
  | { readonly via: 'address' }
  /** A test build's fixed name, never compiled into an ordinary build. `proven`: the fixture stands for a chain that proved what it holds, as a fixture that names an owner does. */
  | { readonly via: 'fixture', readonly proven?: boolean }
  /**
   * Said by an installed name resolver: `provider` is the name its registry row gives it, never a word of its reply. `proven` and `block` are its word, believed as it gave them, and the level shown beside what it
   * served is what the person judges it by. `provedBy`: the handles main gave the providers the resolver's own reads were answered through, which main named and the resolver did not, so the page can be held to what they are rated at.
   */
  | { readonly via: 'integration', readonly provider: string, readonly proven: boolean, readonly block?: number, readonly provedBy?: readonly string[] }

/**
 * The name of the Ethereum node or the installed name resolver that said where a record points without proving it, when it came from one. A record read from DNS,
 * taken from the address, or from a source that said it proved it has none.
 */
export const unprovenSourceOf = (provenance: Provenance): string | undefined =>
  provenance.via === 'chain' && !provenance.answeredBy.proven ? provenance.answeredBy.provider : provenance.via === 'integration' && !provenance.proven ? provenance.provider : undefined

/** The name of the installed name resolver that said it proved where a record points, when it came from one: its word, believed, and the level shown beside what it served is what judges it. */
export const provenResolverOf = (provenance: Provenance): string | undefined =>
  provenance.via === 'integration' && provenance.proven ? provenance.provider : undefined

/**
 * What a record is, which decides the rows that may load it. `contenthash` is the Site Owner Default: the one record a name's owner
 * set to say where the site is.
 */
export type RecordType = 'contenthash' | 'ipfs' | 'bzz' | 'arw' | 'magnet' | 'ethfs' | 'web3' | 'https' | 'http' | 'ddoc' | 'link'

const RECORD_TYPE_SET = { contenthash: true, ipfs: true, bzz: true, arw: true, magnet: true, ethfs: true, web3: true, https: true, http: true, ddoc: true, link: true } satisfies Record<RecordType, true>

/** Every record type, kept exhaustive by the compiler: a type added to the union and not to the set does not compile. */
export const RECORD_TYPES = Object.keys(RECORD_TYPE_SET) as readonly RecordType[]

/** The longest `NameRecord.key` a message from the verifier host may carry. */
export const MAX_RECORD_KEY = 64

/** The longest DNSLink value, and `DDOC=` record, read: a longer one is no record, whatever it holds. */
export const MAX_DNSLINK_VALUE = 2048

/** The form of a DNSLink value (`ContentPointer.target`): visible ASCII beginning with the slash of its namespace, at most `MAX_DNSLINK_VALUE` characters. */
export const DNSLINK_VALUE_TEXT = /^\/[\x21-\x7e]{0,2047}$/

export interface NameRecord {
  readonly type: RecordType
  /** The text key the record was read from: `content.ipfs` for an ENS text record, `dnslink` for a DNSLink value, `ddoc-txt` for a `DDOC=` TXT record. At most `MAX_RECORD_KEY` characters. */
  readonly key?: string
  readonly pointer: ContentPointer
  readonly provenance: Provenance
}

/** One hop from a name to the content's root, as evidence. */
export type PointerStep =
  /** `record`: the type of the record the pointer came from; absent means the contenthash. */
  | { readonly step: 'contenthash', readonly name: string, readonly pointer: ContentPointer, readonly provenance: Provenance, readonly record?: RecordType }
  /**
   * A signed IPNS record, its signature and validity checked, and never older than the highest sequence seen for its key. `viaSource`: an installed source
   * that runs as a page said it followed this hop, and nothing was checked; the name is the source's.
   */
  | { readonly step: 'ipns-record', readonly key: string, readonly sequence: bigint, readonly target: string, readonly viaSource?: string }
  | { readonly step: 'dnslink', readonly domain: string, readonly target: string, readonly viaSource?: string }
  /** A signed feed update, its signature checked, and never older than the highest index seen for its feed. `target` is the content's CID. */
  | { readonly step: 'swarm-feed', readonly owner: string, readonly topic: string, readonly index: bigint, readonly target: string }

/** The identifier a Web3 Score provider would assess for this content. */
export type ContentRoot =
  | {
    readonly kind: 'ipfs' | 'swarm'
    /** A CIDv1 in base32 whichever the network: for Swarm, the root chunk's address in the CID form of its reference. */
    readonly cid: string
  }
  /** A DDOC bundle's hash (ADR-0029). */
  | { readonly kind: 'ddoc', readonly bundleHash: string }

/**
 * What a source that is neither IPFS, Swarm nor DDOC says its bytes are: a score identifier, `<type>:<value>`
 * (`arw:<transaction id>`, `btmh:<multihash>`, `btih:<info-hash>`). Unchecked text here, like a CID: a
 * later check parses it and refuses what does not fit its type.
 */
export interface ContentIdentity {
  readonly identity: string
}

/** The form of `ContentIdentity.identity` a message from the verifier host may carry: printable ASCII with no whitespace, at most 128 characters (the longest form is 73). */
export const IDENTITY_TEXT = /^[\x21-\x7e]{1,128}$/

/** The one string that stands for a root: its CID, its bundle hash, or the identity a source reported. */
export function rootId (root: ContentRoot | ContentIdentity): string {
  if ('identity' in root) return root.identity
  return root.kind === 'ddoc' ? root.bundleHash : root.cid
}

/**
 * `rootId`, as a pin and the loader's requests name a root: the bare CID. A reader that read a CID reports it as the identity `cid:<cid>`, and a root of that shape is the same content as the
 * `{ kind, cid }` root a gatherer of the host reports, which the pin of an install records.
 */
export function pinnedRootId (root: ContentRoot | ContentIdentity): string {
  return 'identity' in root && root.identity.startsWith('cid:') ? root.identity.slice('cid:'.length) : rootId(root)
}

/**
 * What stands behind the bytes a source served: `verified`, every byte checked against hashes the name's proven records gave;
 * `ddoc`, checked against a DDOC bundle the name anchors; `unchecked`, nothing vouches for them (a web server's answer);
 * `unprotected`, sent over a channel anyone on the path can alter.
 */
export type SourceChecks = 'verified' | 'ddoc' | 'unchecked' | 'unprotected'

/** One source's failure to serve one record, for the surfaces that tell the person which row failed and why. */
export interface SourceFailure {
  readonly source: string
  readonly record: RecordType
  readonly failure: ResolutionFailure
  /** The source sent what failed its check, as `ResolutionError.sourceFault` says. */
  readonly sourceFault: boolean
  readonly message: string
}

/**
 * Why a name could not be loaded, in the order the error pages need:
 * `not-synced` is "cannot verify yet"; `unverifiable` (an answer failed its
 * proof or its hash) and `unavailable` (nobody answered) are "cannot
 * verify"; `not-found` and `invalid-name` are "not found"; `unsupported` is
 * a contenthash this build cannot load.
 */
export type ResolutionFailure = 'invalid-name' | 'not-found' | 'unsupported' | 'not-synced' | 'unverifiable' | 'unavailable'

export class ResolutionError extends Error {
  override readonly name = 'ResolutionError'
  /**
   * `sourceFault`: the source Orivon asked (a gateway, an IPNS source, an RPC provider) sent what failed its proof or its hash, and nothing
   * better came back. That says the source is bad, not that the content is: an app's own bytes cannot fail a hash they were named by.
   * `said`: what an error page tells the person in place of `message`, which stays the diagnostic (a resolver's id, the registry's own phrase).
   */
  constructor (readonly failure: ResolutionFailure, message: string, readonly sourceFault = false, readonly said?: string) {
    super(message)
  }
}

/**
 * Sources the person chose could not serve, and the source of the row `row` could: the error page offers to load the site through it
 * once, and nothing is sent to it until the person says so. Always an `unavailable` failure. `server` is the host of the web server
 * the row would load from, for a row that loads from one.
 */
export class SourceOffered extends ResolutionError {
  constructor (readonly row: string, message: string, readonly server?: string) {
    super('unavailable', message)
  }
}

/**
 * A source on this computer refused the connection: nothing listens at its address, which is the person's own node not running. An
 * `unavailable` failure, so the walk goes on to the next row, but not one a wait can cure: a source that is asked again after a
 * pause for a lookup it remembers as empty (`retryWhileWanted`) is not asked again for this.
 */
export class SourceNotRunning extends ResolutionError {
  constructor (message: string) {
    super('unavailable', message)
  }
}

/**
 * The walk reached a source nothing can check (the row `row`, the web server `server`) for a site the shell holds back from one while it
 * holds permissions the person has not confirmed for it: nothing was fetched, and the page says the person is being asked. Never a
 * `SourceOffered`, whose link would put an offer of that very source on the page. `node`: the source is held because the Ethereum node
 * of that name said where the name points without proving it, whatever the row and whatever its files can be checked against; with
 * `resolver`, an installed name resolver of that name said it.
 */
export class SourceHeld extends ResolutionError {
  constructor (readonly row: string, message: string, readonly server?: string, readonly node?: string, readonly resolver?: true, readonly through?: HeldThrough) {
    super('unavailable', message)
  }
}

/** Where an installed name resolver's held answer came from: `row`, the handle main gave the resolver, and `nodes`, the handles main gave the providers its own reads went through. Both are main's word, held to what it replied with. */
export interface HeldThrough {
  readonly row?: string
  readonly nodes: readonly string[]
}

/** `SourceOffered` for public gateways. Nothing builds one now: a row that is asked about is a row of an integration, offered as any row is. */
export class GatewaysOffered extends SourceOffered {
  readonly offersGateways = true
  constructor (message: string) {
    super('ipfs-gateways', message)
  }
}

/** The offer for `row`. */
export function sourceOffered (row: string, message: string, server?: string): SourceOffered {
  return new SourceOffered(row, message, server)
}

/**
 * A `not-found` or `unsupported` failure that carries the records the name has, so the page that explains it can say what the name does
 * offer: the website its owner lists, or the kind of content this build cannot load.
 */
export class RecordsNotLoaded extends ResolutionError {
  constructor (failure: 'not-found' | 'unsupported', message: string, readonly records: readonly NameRecord[]) {
    super(failure, message)
  }
}

/** The scheme has no row that answers it in this window now, or had none by the time the call reached main, or the row of a record that names it has no integration on behind it: the page says no integration is on for it. */
export class NoIntegrationNow extends ResolutionError {
  constructor (readonly scheme: string) {
    super('unavailable', `no integration is on for ${scheme}:// addresses`)
  }
}

/**
 * When every provider failed, the failure worth showing. A detected lie
 * outranks everything, because hiding it behind "unavailable" would hide an
 * attack; nobody answering is the least specific.
 */
const FAILURE_PRECEDENCE: readonly ResolutionFailure[] = ['unverifiable', 'not-synced', 'not-found', 'unsupported', 'invalid-name', 'unavailable']

export function mostSpecificFailure (failures: readonly ResolutionFailure[]): ResolutionFailure {
  return FAILURE_PRECEDENCE.find((failure) => failures.includes(failure)) ?? 'unavailable'
}

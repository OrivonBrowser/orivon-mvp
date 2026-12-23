// The two provider shapes of the canonical DNS resolution and Data gathering
// pages, as internal interfaces. Built in, not yet open to Apps; a protocol
// (../protocol.ts) groups them under the namespaces it serves.

import type { StepReport } from './progress.js'
import type { ContentIdentity, ContentRoot, NameRecord, PointerStep, RecordType, ResolutionError, SourceChecks, SourceFailure } from './records.js'
import type { EntryStat, FolderEntries } from './folder.js'

/**
 * Where a name lives: a top-level domain, `.eth`, whose names are hosts; or
 * an address scheme, `ipfs:`, whose names are whatever follows `ipfs://`.
 */
export type Namespace = `.${string}` | `${string}:`

/** What a caller may ask of one resolution besides the name. */
export interface ResolveOptions {
  /** `false`: follow no offchain (EIP-3668) lookup, so a name whose records are answered by a server its resolver names is `unavailable`. Only this value is meaningful; absent follows them. */
  readonly ccipRead?: false
  /**
   * `'page'`: the resolution is for a page the person asked to open (a tab's document, never a frame or a file), so a resolver that is asked through
   * main asks for room beside the lookups a page's own files cause. `'background'`: the resolution is for a read the shell made for no tab (a score provider's file read for an install),
   * so main makes the call as work no tab caused. Only the resolver of an installed name resolver reads it, and never says it to the integration.
   */
  readonly lane?: 'page' | 'background'
}

/** Resolves names in the namespaces it declares, to every record a gatherer can use. */
export interface NameResolver {
  readonly id: string
  /** The name its step shows on the loading screen ("ENS"), read each time a name is resolved. Absent: `id`. */
  readonly title?: string
  /** Lowercase: `['.eth']`, `['ipfs:']`. */
  readonly namespaces: readonly Namespace[]
  /**
   * An address scheme's one spelling of `name`, which becomes the host label
   * of its origin: two spellings would be two origins for one site. Throws a
   * ResolutionError `invalid-name`. Without it, the lowercased name is canonical.
   */
  canonicalName?: (name: string) => string
  /**
   * Throws a ResolutionError; an empty list means the name has no usable record. `report` says what the resolver is doing now, for the step the registry opened
   * for it: absent when nobody watches the load, and a call to it never throws. `options` narrows what the resolution may do (`ResolveOptions`).
   */
  resolve: (name: string, signal?: AbortSignal, report?: StepReport, options?: ResolveOptions) => Promise<NameRecord[]>
  /** False while the resolver has nothing to ask (no installed resolver is on for its namespace): the registry then does not count it among the resolvers that failed. Absent: always available. */
  available?: () => boolean
  /**
   * Why every name of the namespace is held while no row can answer it, when the cause is that the name resolver the build lists for it is not added yet (`NameRow.closed`): the
   * words a page says (`closed-namespace.ts`). The registry then says so, and never that no resolver is on. Absent, or undefined: the namespace is not closed.
   */
  closed?: () => string | undefined
  /**
   * For a namespace `closed` holds for only while a name resolver for it is being added: the wait for the rows of its group to change, or for `signal` to end, after which the registry looks at
   * the namespace again. Undefined, at once, for a namespace that is not closed or whose resolver was refused or given up: a name under it is refused with `closed`'s words. Absent: undefined.
   */
  awaitsOpening?: (signal: AbortSignal) => Promise<void> | undefined
  /** The id to report for the list `resolve` returned, for a resolver made of several (the built-in ones, then an installed one): the one that answered. Absent: `id`. */
  answeredBy?: (records: readonly NameRecord[]) => string
  /** The handle main gave the row of the person's order whose records `resolve` returned, for a resolver made of the rows of a group. Absent: none, or no row was behind the answer. */
  answeredByRow?: (records: readonly NameRecord[]) => string | undefined
  /**
   * The name of the Ethereum node, which does not prove its answers, whose word `outcome` is: the empty list `resolve` returned, or the `not-found` it threw. An
   * empty list or a missing name from such a node says nothing about the name, so no resolver is asked in its place. Absent, or undefined: nobody's.
   */
  unprovenAnswerBy?: (outcome: readonly NameRecord[] | ResolutionError) => string | undefined
}

/** Inclusive offsets, as an HTTP Range and src/loader/serve/range.ts's ByteRange are. */
export interface GatherRange {
  readonly start: number
  readonly end: number
}

export interface GatheredFile {
  /** The file actually served, decoded: `/docs/index.html` for a request of `/docs`, or `/docs/` when the directory has no index and the body is a listing of its entries. */
  readonly servedPath: string
  /** The whole file's size, whatever range was asked for. */
  readonly size: number
  /** Set when the path carries no extension to derive a type from: the site's root is itself a file. */
  readonly contentType?: string
  /** The body is a listing the protocol made of a directory's entries, not bytes of a file: served whole, in full or not at all, under a policy that forbids script and loads. With `servedPath` ending in `/`, a request for the form without the slash is only redirected, and `body` may be empty. */
  readonly listing?: true
  /** An answer a site's own rule or error page asks for (a redirect's 3xx, a 404, 410 or 451 with its page) instead of 200. */
  readonly status?: number
  /** Where a redirect leads: a path of this site, or the full address its rule names. With a 3xx `status`, and an empty body. */
  readonly location?: string
  /** The site's own rule chose this file for another path: the address stays as asked, so no slash redirect follows from `servedPath`. */
  readonly rewritten?: true
  /** Only bytes that were checked against their hash before being yielded, unless the site's `ddoc()` reports `unchecked`: then the bytes are the source's word. */
  readonly body: AsyncIterable<Uint8Array>
  /** The status the content answers with, for a protocol whose pages say it (a 404 page of its own, a redirect). Absent: 200. Any other than 200 is served whole, with no range. */
  readonly status?: number
  /** The headers of the answer the core let through (`serve/protocol-answer.ts`), in lower case. Absent: none. */
  readonly headers?: Readonly<Record<string, string>>
}

/**
 * DDOC as the site's own bytes have shown it so far, for as long as it
 * stays mounted: every request in its partition adds to one report.
 * `met`: every byte served was checked against the content's hashes, which
 * is how IPFS content meets DDOC by design. `failed`: a resource could not
 * be served verified from any source. Whether the name's pointers to the
 * content were proven is a separate question, answered by the site's
 * `pointers` (`pointer-chain.ts`).
 */
export type DdocReport =
  | { readonly status: 'met', readonly refusals: readonly Refusal[] }
  | { readonly status: 'failed', readonly resource: string, readonly refusals: readonly Refusal[] }
  /** The source vouches for none of its bytes (a web server's answer): nothing was checked, so nothing can be met or failed. */
  | { readonly status: 'unchecked', readonly refusals: readonly Refusal[] }

/** A source that sent bytes which failed verification. Nothing it sent was used. */
export interface Refusal {
  readonly source: string
  readonly resource: string
}

/** Where a mount's bytes came from, for the surfaces that tell the person: `reason` says why a source other than the one chosen served them (for IPFS: the person's node could not, and they said yes to public gateways for this one load). */
export interface ServedFrom {
  readonly reason?: string
  /** The load-order row that served the bytes. */
  readonly source?: string
  /** The type of the record that row loaded. */
  readonly record?: RecordType
  readonly checks?: SourceChecks
  /** Sources tried before this one that could not serve. */
  readonly failed?: readonly SourceFailure[]
  /**
   * Set by a row that reads through an integration (the `web3` row asks the one that serves `web3://` addresses): the integration's row handle, the name every screen gives it,
   * and `spelling`, the name it gave the address it read, which is the name its own page of that address is filed under. The bytes are its word, so what it is rated at is a limit on the page too.
   */
  readonly via?: { readonly id: string, readonly name: string, readonly scheme?: string, readonly spelling?: string }
  /**
   * Set by the walk of a name's record or of a typed address, never by a gatherer: the answer is verified by the identity an installed row reported for content the host did not hash, so its check is that row's word. The row's id (what the
   * providers rate it under) and the name every screen gives it: what the row is rated at limits what the answer shows, a page's trust and a read's `checked`.
   */
  readonly checkedBy?: { readonly id: string, readonly name: string }
  /**
   * Set by the walk of a name's record that names a key, for the installed reader that hashes every block of the content and reported the CID the key leads to: that CID is the reader's word alone, since nothing
   * here read the key's latest value, so the answer stays `unchecked` (it is no check of the bytes a page may rest on) and the row is named so that what it is rated at limits what a page or a pin of it shows.
   */
  readonly keyedBy?: { readonly id: string, readonly name: string }
}

/** A name's content, with every pointer to its root already followed and checked. */
export interface MountedSite {
  readonly gatherer: string
  /** Set by the registry's walk, never by a gatherer: the walk knows the row that loaded it. */
  readonly servedFrom?: ServedFrom
  /** Undefined when the source vouches for no identity of the content: never a made-up CID. */
  readonly root: ContentRoot | ContentIdentity | undefined
  readonly pointers: readonly PointerStep[]
  /**
   * Set by a row that names the state of the content its mount reads, for a root that stays the same while the content moves (a feed): it tells two mounts of one
   * root apart in the entity tag of a page, so a browser that holds the page of one never takes it for the page of the other. A row-served site that sets none is
   * told apart by mount instead (`entityTagOf`). The version is the hash of the content read now, so it is what a page's score and level are filed under (`content-evidence.ts`); the root of a feed names a pointer and is never the score's identity.
   */
  readonly version?: string
  /**
   * True once a check made after this mount found a newer version of the content than the one it was mounted from, and kept
   * it. A page load the person starts then mounts again; every other request is served from this mount for as long as the host
   * holds it as the site's entry (2 minutes), so the check does not swap a version under an open page. Once the entry is mounted
   * again, or another tab's page load of the site replaces it, an open page's later requests read the newer version.
   */
  hasNewer?: () => boolean
  /**
   * `/` and a directory serve its `index.html` (a protocol may list a directory that has none). Throws a ResolutionError; `not-found` for a missing path.
   * `report` is handed only to the read of a page the person asked to open, and says what the gatherer is doing now (blocks checked, bytes, from which source)
   * on the step that lists that read, until the read ends. A gatherer that says anything owns the step's line from its first word; one that says nothing leaves
   * the server's bytes-sent line. Absent for every other file, and for a load nobody watches. `query` is the request's query without its `?`, which only a
   * protocol whose pages depend on it reads; every other gatherer ignores it.
   * `behind` marks a read only being kept for later, which gives way at the sources to a read something waits on (`SlotClaim`); a gatherer with no queue ignores it.
   */
  open: (path: string, range?: GatherRange, signal?: AbortSignal, report?: StepReport, query?: string, behind?: boolean) => Promise<GatheredFile>
  /** The entries of the folder at `path`, each typed, which a scan of the whole content needs: `open` of a folder answers a page made for people. Offered by a protocol whose content is folders and files (IPFS). Throws a ResolutionError. */
  folder?: (path: string, signal?: AbortSignal) => Promise<FolderEntries>
  /** Whether `path` is a file or a folder, and its size, with no file read and no folder walked. Offered by the protocol that offers `folder`. Throws a ResolutionError; `not-found` for a missing path. */
  stat?: (path: string, signal?: AbortSignal) => Promise<EntryStat>
  ddoc: () => DdocReport
}

/**
 * Loads a site from a resolver's records. Mounting once per navigation is
 * what keeps every file of one page, or one bundle, under one root.
 */
export interface DataGatherer {
  readonly id: string
  /** Set by a gatherer that checks the files it serves against the tree of the name's DDOC record, which the walk then hands it beside the record it loads. */
  readonly checksDdoc?: true
  supports: (records: readonly NameRecord[]) => boolean
  /**
   * Throws a ResolutionError. `partition` names the cache the mount may
   * share with earlier ones; mounts in different partitions share nothing a
   * page could time, and a mount with none keeps nothing it fetched.
   */
  mount: (name: string, records: readonly NameRecord[], signal?: AbortSignal, partition?: string, hints?: MountHints) => Promise<MountedSite>
}

/** What the walk knows about a load that a gatherer may act on. */
export interface MountHints {
  /**
   * A different record of the same name follows this one. A gatherer may then check that this record's content is served
   * before taking it, so that one nobody serves hands the walk on to the next instead of becoming a site whose files cannot be read.
   */
  readonly fallback?: boolean
  /** Whom the mount is for when it is not a load of the name, as a progress line says it ("fetch for example.com"): a gatherer that asks a source on someone's behalf names this party. */
  readonly party?: string
  /** Says what the gatherer is doing now, for the step the walk opened for this mount: absent when nobody watches the load, and a call to it never throws. */
  readonly report?: StepReport
  /** How long the mount may wait for one piece of a source's answer when that is longer than the gatherer's own wait: the time the load was given on a route slower than a direct connection. A gatherer may only lengthen its waits by it, for the mount and for the reads of the site it makes. */
  readonly patienceMs?: number
}

// The two provider shapes of the canonical DNS resolution and Data gathering
// pages, as internal interfaces. Built in, not yet open to Apps; a protocol
// (../protocol.ts) groups them under the namespaces it serves.

import type { ContentRoot, NameRecord, PointerStep } from './records.js'

/**
 * Where a name lives: a top-level domain, `.eth`, whose names are hosts; or
 * an address scheme, `ipfs:`, whose names are whatever follows `ipfs://`.
 */
export type Namespace = `.${string}` | `${string}:`

/** Resolves names in the namespaces it declares, to every record a gatherer can use. */
export interface NameResolver {
  readonly id: string
  /** Lowercase: `['.eth']`, `['ipfs:']`. */
  readonly namespaces: readonly Namespace[]
  /**
   * An address scheme's one spelling of `name`, which becomes the host label
   * of its origin: two spellings would be two origins for one site. Throws a
   * ResolutionError `invalid-name`. Without it, the lowercased name is canonical.
   */
  canonicalName?: (name: string) => string
  /** Throws a ResolutionError; an empty list means the name has no usable record. */
  resolve: (name: string, signal?: AbortSignal) => Promise<NameRecord[]>
  /**
   * What this resolver must have before it can answer anything, waited for ahead of a load's own deadline: undefined when it
   * is ready now, and otherwise a promise that rejects with a ResolutionError when the wait ended without it.
   */
  ready?: () => Promise<void> | undefined
  /** Whether `name` is answered with none of what `ready` waits for, so a load of it waits for nothing. */
  answersAtOnce?: (name: string) => boolean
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
  /** Only bytes that were checked against their hash before being yielded. */
  readonly body: AsyncIterable<Uint8Array>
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

/** A source that sent bytes which failed verification. Nothing it sent was used. */
export interface Refusal {
  readonly source: string
  readonly resource: string
}

/** Where a mount's bytes came from, for the surfaces that tell the person: `reason` says why a source other than the one chosen served them (for IPFS: the person's node could not, and they said yes to public gateways for this one load). */
export interface ServedFrom {
  readonly kind: 'node' | 'gateways'
  readonly reason?: string
}

/** A name's content, with every pointer to its root already followed and checked. */
export interface MountedSite {
  readonly gatherer: string
  /** Set by a gatherer that reads from sources the person can choose between. */
  readonly servedFrom?: ServedFrom
  readonly root: ContentRoot
  readonly pointers: readonly PointerStep[]
  /**
   * True once a check made after this mount found a newer version of the content than the one it was mounted from, and kept
   * it. A page load the person starts then mounts again; every other request is served from this mount for as long as the host
   * holds it as the site's entry (2 minutes), so the check does not swap a version under an open page. Once the entry is mounted
   * again, or another tab's page load of the site replaces it, an open page's later requests read the newer version.
   */
  hasNewer?: () => boolean
  /** `/` and a directory serve its `index.html` (a protocol may list a directory that has none). Throws a ResolutionError; `not-found` for a missing path. */
  open: (path: string, range?: GatherRange, signal?: AbortSignal, behind?: boolean) => Promise<GatheredFile>
  ddoc: () => DdocReport
}

/**
 * Loads a site from a resolver's records. Mounting once per navigation is
 * what keeps every file of one page, or one bundle, under one root.
 */
export interface DataGatherer {
  readonly id: string
  supports: (records: readonly NameRecord[]) => boolean
  /**
   * Throws a ResolutionError. `partition` names the cache the mount may
   * share with earlier ones; mounts in different partitions share nothing a
   * page could time, and a mount with none keeps nothing it fetched.
   */
  mount: (name: string, records: readonly NameRecord[], signal?: AbortSignal, partition?: string) => Promise<MountedSite>
}

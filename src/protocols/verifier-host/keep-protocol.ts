// What the verifier host and the shell say of the files a principal's code keeps in the IPFS node: the bounds of an add, an import and a
// listing, the pins and imports the node answers with, and what it is asked to announce and to name.

import type { PunchState } from '../ipfs-node/reach.js'

/** The most bytes one add takes in. */
export const MAX_ADD_BYTES = 1024 * 1024
/** The most bytes of one CAR a folder is imported as: what one site's pins may hold in the node. */
export const MAX_IMPORT_BYTES = 32 * 1024 * 1024
/** The most pins one listing holds. */
export const MAX_PINS = 1000

/** A pin the IPFS node holds in a partition. */
export interface IpfsPin {
  readonly cid: string
  readonly blocks?: number
  readonly bytes?: number
}

/** What an import of a CAR left in the node: the root, the blocks of the DAG under it and their bytes. */
export interface IpfsImport {
  readonly cid: string
  readonly blocks: number
  readonly bytes: number
}

/** The most roots a listing of what a partition provides holds, and the most keys: the node's own caps are far below these. */
export const MAX_PROVIDED = 256
export const MAX_KEYS = 64
/** The most addresses a provided root names, and the longest: a hint is cut to these, never refused. */
export const MAX_ORIGINS = 8
export const MAX_ORIGIN = 512
/** An IPNS key's label as the node takes it. */
export const KEY_LABEL = /^[A-Za-z0-9_.-]{1,64}$/u
/** How long, in seconds, a record the node makes stays valid when the page names no lifetime: the node's own default. */
export const NAME_LIFETIME_DEFAULT_SECONDS = 48 * 60 * 60
/** The longest, in seconds, a page may ask a record to stay valid: a year. */
export const MAX_NAME_LIFETIME_SECONDS = 365 * 24 * 60 * 60

/** The most names one site has the browser put again and keep, and the most a list of what it keeps holds: what `IPFS_0_3.namePut` and `nameKept` declare. */
export const MAX_SITE_KEPT = 32
export const MAX_KEPT_LISTED = 64
/** The fewest and the most seconds between two puts of a kept record. */
export const MIN_KEEP_EVERY_SECONDS = 3600
export const MAX_KEEP_EVERY_SECONDS = 86_400
/** The most addresses `peerAddresses` lists, and the longest. */
export const MAX_PEER_ADDRESSES = 16
export const MAX_PEER_ADDRESS = 512

/** The partition name main asks the node's state under: it names no principal, so no page's code is ever in it and nothing is kept there. */
export const INTERNAL_PARTITION = 'code:orivon-internal'

/**
 * One thing asked of the node that announces or names what a partition keeps. Every one is for the partition of the principal that asked, and the
 * node refuses a root or a key that partition does not hold. A key is kept in the principal's key scope (`IpfsPublishRequest.keys`), which a
 * clear of cached data does not change.
 */
export type IpfsPageOp =
  | { readonly op: 'provide', readonly cid: string }
  | { readonly op: 'unprovide', readonly cid: string }
  | { readonly op: 'provided' }
  | { readonly op: 'key-create', readonly label: string }
  | { readonly op: 'keys' }
  | { readonly op: 'name-publish', readonly label: string, readonly cid: string, readonly lifetimeSeconds?: number }
  /** A record its key signed, put once or, with `every` (seconds), put again that often and kept. The host checks it; no key is ever handed in. */
  | { readonly op: 'name-put', readonly name: string, readonly record: Uint8Array, readonly every?: number }
  | { readonly op: 'name-kept' }
  | { readonly op: 'name-unkeep', readonly name: string }
  | { readonly op: 'peer-addresses' }

/**
 * What only the browser asks of the node, which no page reaches: how its keys are kept and what it holds, and the removal of a key. A page's call is
 * typed `IpfsPageOp` and refused at run time for any other operation, so a site can never delete a key, its own included.
 */
export type IpfsMainOp =
  | { readonly op: 'publishing' }
  | { readonly op: 'key-delete', readonly label: string }
  /** Lets go of every name the scope's site keeps, as a Delete of the site does. */
  | { readonly op: 'name-forget' }

/** What the host is asked: a page's operation (`IpfsPageOp`), or one of the browser's own (`IpfsMainOp`). */
export type IpfsPublishOp = IpfsPageOp | IpfsMainOp

/** What a Delete asks of the node for a principal it forgets: what the partition announces, withdrawing one root, and listing and removing the principal's keys. */
export type IpfsForgetOp = Extract<IpfsPublishOp, { readonly op: 'provided' | 'unprovide' | 'keys' | 'key-delete' | 'name-forget' }>

/** How a node that publishes keeps its keys: sealed under a secret, in memory for the run, or in a file it cannot open with the secret it was given. */
export const KEY_MODES = ['sealed', 'memory', 'locked'] as const
export type KeyMode = typeof KEY_MODES[number]

/** What the node's republishing has done since it started, by outcome. */
export interface IpfsRepublishes {
  readonly ok: number
  readonly 'no-peer': number
  readonly failed: number
  readonly skipped: number
}

/** What the node says of its publishing, in counts and fixed words: never a key, a content id or a name. */
export interface IpfsPublishing {
  readonly op: 'publishing'
  readonly keys: KeyMode
  /** Whether a key an earlier version left in plain is still in the node's cache. */
  readonly plainLeft: boolean
  /** The roots announced whose pin is still there, and the names whose root is. */
  readonly roots: number
  readonly names: number
  readonly republishes: IpfsRepublishes
  /** Hole punching, for a node started to punch: its state and four counts. Absent for a node that does not. */
  readonly punch?: IpfsPunching
}

/** What a node that punches says of it in counts and a fixed word: the relays it knows and holds a place on, the direct connections it opened and the attempts that ended without one. Never an address or a peer. */
export interface IpfsPunching {
  readonly state: PunchState
  readonly relaysKnown: number
  readonly relaysHeld: number
  readonly punched: number
  readonly failed: number
}

/** A root a partition provides: `announced` is when (unix ms) a peer last took the record, or null before the first. */
export interface IpfsProvided {
  readonly cid: string
  readonly announced: number | null
  /** The addresses a peer can fetch the root from, when the node says; a hint for whoever is asked to keep a copy, never needed to announce. */
  readonly origins?: readonly string[]
}

/** An IPNS key of a partition: its name, and the root, sequence and last time a peer took the record of its newest record, each null before there is one. */
export interface IpfsKey {
  readonly label: string
  readonly name: string
  readonly cid: string | null
  readonly sequence: number | null
  readonly published: number | null
}

/** A name a site keeps put again: the record's value, sequence and end (ms), the seconds between puts, and, once a peer took it, when (ms) and by how many. */
export interface IpfsKept {
  readonly name: string
  readonly value: string
  readonly sequence?: number
  readonly validUntil: number
  readonly every: number
  readonly published?: number
  readonly peers?: number
}

/** What the node answered, by the operation asked. */
export type IpfsPublished =
  | { readonly op: 'provide', readonly cid: string, readonly blocks: number, readonly bytes: number }
  | { readonly op: 'unprovide', readonly cid: string }
  | { readonly op: 'provided', readonly provided: readonly IpfsProvided[], readonly reachable: boolean, readonly punch?: PunchState }
  | { readonly op: 'key-create', readonly label: string, readonly name: string }
  | { readonly op: 'keys', readonly keys: readonly IpfsKey[] }
  | { readonly op: 'name-publish', readonly name: string, readonly cid: string, readonly sequence: number, readonly peers: number, readonly put?: 'done' | 'pending' }
  | { readonly op: 'name-put', readonly verdict: 'ok', readonly sequence?: number, readonly validUntil: number, readonly checked: 'network' | 'local', readonly put: 'done' | 'pending', readonly peers?: number }
  | { readonly op: 'name-put', readonly verdict: 'stale', readonly highest?: number }
  | { readonly op: 'name-kept', readonly kept: readonly IpfsKept[] }
  | { readonly op: 'name-unkeep', readonly kept: boolean }
  | { readonly op: 'peer-addresses', readonly peer: string, readonly addresses: readonly string[] }
  | { readonly op: 'name-forget', readonly count: number }
  | { readonly op: 'key-delete', readonly label: string }
  | IpfsPublishing

/** What the host keeps for a site, so that the profile holds it: one name, whose signed record (base64), and how often it is put again; `site` is the principal's key scope, which a clear of cached data does not change. */
export interface HeldName {
  readonly site: string
  readonly name: string
  readonly record: string
  readonly every: number
}

/** The person switched putting the names sites keep on or off: from the next put, and a node that starts puts each again only while it is on. */
export interface SiteNamesMessage { readonly type: 'ipfs-site-names', readonly on: boolean }
/** Every name sites keep, sent whenever it changes: what main saves, so that a start finds them. */
export interface NamesHeldMessage { readonly type: 'names-held', readonly held: readonly HeldName[] }

/** The person switched the keeping of the names pages read on or off: from the next read, and an off lets go of what was kept. */
export interface KeepNamesMessage { readonly type: 'ipfs-keep-names', readonly on: boolean }
/** How many IPNS names the host keeps findable for the pages that read them, sent when it changes and once when the host starts. */
export interface NamesKeptMessage { readonly type: 'names-kept', readonly count: number }

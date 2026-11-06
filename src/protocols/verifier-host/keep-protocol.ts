// What the verifier host and the shell say of the files a principal's code keeps in the IPFS node: the bounds of an add, an import and a
// listing, the pins and imports the node answers with, and what it is asked to announce and to name.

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
/** An IPNS key's label as the node takes it. */
export const KEY_LABEL = /^[A-Za-z0-9_.-]{1,64}$/u

/** One thing asked of the node that announces or names what a partition keeps. Every one is for the partition of the principal that asked, and the node refuses a root or a key that partition does not hold. */
export type IpfsPublishOp =
  | { readonly op: 'provide', readonly cid: string }
  | { readonly op: 'unprovide', readonly cid: string }
  | { readonly op: 'provided' }
  | { readonly op: 'key-create', readonly label: string }
  | { readonly op: 'keys' }
  | { readonly op: 'name-publish', readonly label: string, readonly cid: string }

/** A root a partition provides: `announced` is when (unix ms) a peer last took the record, or null before the first. */
export interface IpfsProvided {
  readonly cid: string
  readonly announced: number | null
}

/** An IPNS key of a partition: its name, and the root, sequence and last time a peer took the record of its newest record, each null before there is one. */
export interface IpfsKey {
  readonly label: string
  readonly name: string
  readonly cid: string | null
  readonly sequence: number | null
  readonly published: number | null
}

/** What the node answered, by the operation asked. */
export type IpfsPublished =
  | { readonly op: 'provide', readonly cid: string, readonly blocks: number, readonly bytes: number }
  | { readonly op: 'unprovide', readonly cid: string }
  | { readonly op: 'provided', readonly provided: readonly IpfsProvided[], readonly reachable: boolean }
  | { readonly op: 'key-create', readonly label: string, readonly name: string }
  | { readonly op: 'keys', readonly keys: readonly IpfsKey[] }
  | { readonly op: 'name-publish', readonly name: string, readonly cid: string, readonly sequence: number, readonly peers: number }

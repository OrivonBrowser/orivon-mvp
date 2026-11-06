// What the verifier host and the shell say of the files a principal's code keeps in the IPFS node: the bounds of an add, an import and a
// listing, and the pins and imports the node answers with.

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

// What a local node's page and the shell share of a kind of node: the folder the component sees as its data directory, how a kind is named, and the shape of the fetch a readiness
// poll is given. Everything else about a kind (its arguments, its config files, how it tells that it is ready) is the kind's own package's.

/** Where the component sees the data directory. */
export const GUEST_DATA_DIR = '/data'

/** What main and the kind's page both need to know of a kind. */
export interface NodeIdentity {
  /** The resources folder and the manifest's name (`resources/<name>/<name>.json`), and the key a kind is found by. */
  readonly name: string
  /** How a sentence names it after "the": `Example node`. */
  readonly noun: string
}

export type Fetcher = (url: string, signal: AbortSignal) => Promise<{ ok: boolean, json: () => Promise<unknown> }>

// What a kind of local node supplies to the shared host: its name, its
// arguments and config files, and how it tells that it is ready. Everything
// else (the pinned-file check, the confined network and files, the data
// directory, the port, the reports to main) is the same for every kind.

import type { ChainAnswer, FromNode, LocalNodeConfig, NodeSecret } from './protocol.js'

/** Where the component sees the data directory. */
export const GUEST_DATA_DIR = '/data'

/** What main and the process both need to know of a kind. */
export interface NodeIdentity {
  /** The resources folder and the manifest's name (`resources/<name>/<name>.json`), and the key the process finds the kind by. */
  readonly name: string
  /** How a sentence names it after "the": `Swarm node`. */
  readonly noun: string
}

export type Fetcher = (url: string, signal: AbortSignal) => Promise<{ ok: boolean, json: () => Promise<unknown> }>

export interface ReadinessDeps {
  /** The node's API, `http://127.0.0.1:<port>`. */
  readonly base: string
  readonly fetcher: Fetcher
  readonly post: (message: FromNode) => void
  readonly everyMs: number
}

export interface Readiness {
  /** Every line the node writes, for a kind whose log says what its API does not. */
  readonly onLog?: (line: string) => void
  /** Ends the watch. */
  readonly stop: () => void
}

/** What the host can ask of the browser for a kind's imports. */
export interface BrowserAsks {
  /** The chain, as one function of a standard code at a time (`../swarm-node/chain-mapper.ts`). A host that cannot ask answers `unavailable`. */
  readonly chain: ChainAnswer
}

export interface NodeKind extends NodeIdentity {
  /** `argv` of the component, the program name first. */
  arguments: (config: LocalNodeConfig) => string[]
  /** The one port, beyond the API port, the node may accept peers on for this start, or none: a kind that never listens for peers has no such function. */
  listenPort?: (config: LocalNodeConfig) => number | undefined
  /** The one port, on the IPv4 wildcard address, the node may dial from for this start, or none: a kind that never meets a peer by dialling at the same moment has no such function. */
  sourcePort?: (config: LocalNodeConfig) => number | undefined
  /** Makes what the node reads from its data directory (a config file, a key) for this run, with the directory made; `secret` is what main handed for this start. */
  prepare: (dataDir: string, apiPort: number, secret?: NodeSecret) => Promise<void>
  /** Posts `listening` once the API answers and `ready` once the node is usable, until stopped. */
  watchReadiness: (deps: ReadinessDeps) => Readiness
  /**
   * The imports of the component's world beyond WASI 0.2, by interface name (`orivon:node/chain`), given what the host can ask of the
   * browser. A function of them that answers later is listed in `wasi-p2/jco-output.ts` of `@orivon/shim`, so the output must lower it
   * asynchronously. Absent: the component is given the WASI host alone.
   */
  imports?: (asks: BrowserAsks) => Record<string, Record<string, unknown>>
}

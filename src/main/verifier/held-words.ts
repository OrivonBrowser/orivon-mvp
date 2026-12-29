// The words a held load is asked in: who said where the name points without proving it. An installed name resolver is named as it is shown.
// A name resolver of a package the build itself carries reads through the person's own nodes, so the question names the nodes its reads
// went through, as it named the node before such a resolver was a package, and the resolver only when no node is known or when it opens a
// connection of its own. It is never described as one the person installed.
import type { SourceHeldNotice } from '../../protocols/verifier-host/protocol.js'
import { carriedWords } from './name-evidence.js'
import type { Carried, NodeRowOf } from './name-evidence.js'

/** What a question says of the source that held the load: `node` is the name it goes by, `resolver` that it is a name resolver and `carried` that the build carries it. */
export interface HeldWords {
  readonly node?: string
  readonly resolver?: true
  readonly carried?: true
}

export interface HeldWordsDeps {
  /** What the build carries of the row behind a handle of the list of name resolvers last handed out (`Carried`). */
  readonly carried: (handle: string) => Carried
  readonly nodeRowOf: NodeRowOf
}

export type HeldSaid = Pick<SourceHeldNotice, 'node' | 'resolver' | 'resolverRow' | 'readThrough'>

export function heldWordsOf (notice: HeldSaid, deps: HeldWordsDeps): HeldWords {
  if (notice.node === undefined) return {}
  if (notice.resolver !== true) return { node: notice.node }
  const carried = notice.resolverRow === undefined ? false : deps.carried(notice.resolverRow)
  if (carried === false) return { node: notice.node, resolver: true }
  const { name, throughNodes } = carriedWords({ provider: notice.node, proven: false, ...(notice.readThrough === undefined ? {} : { provedBy: notice.readThrough }) }, carried, deps.nodeRowOf)
  return throughNodes ? { node: name } : { node: name, resolver: true, carried: true }
}

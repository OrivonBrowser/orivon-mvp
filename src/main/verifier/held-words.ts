// The words a held load is asked in: who said where the name points without proving it. An installed name resolver is named as it is shown.
// A name resolver of a package the build itself carries reads through the person's Ethereum nodes, so the question names the nodes its reads
// went through, as it named the node before such a resolver was a package, and the resolver only when no node is known. It is never described
// as one the person installed.
import { carriedResolverName } from '../../protocols/resolution/records.js'
import type { SourceHeldNotice } from '../../protocols/verifier-host/protocol.js'
import type { NodeRowOf } from './name-evidence.js'

/** What a question says of the source that held the load: `node` is the name it goes by, `resolver` that it is a name resolver and `carried` that the build carries it. */
export interface HeldWords {
  readonly node?: string
  readonly resolver?: true
  readonly carried?: true
}

export interface HeldWordsDeps {
  /** Whether the row behind a handle of the list of name resolvers last handed out is of a package the build itself carries. */
  readonly carried: (handle: string) => boolean
  readonly nodeRowOf: NodeRowOf
}

export type HeldSaid = Pick<SourceHeldNotice, 'node' | 'resolver' | 'resolverRow' | 'readThrough'>

export function heldWordsOf (notice: HeldSaid, deps: HeldWordsDeps): HeldWords {
  if (notice.node === undefined) return {}
  if (notice.resolver !== true) return { node: notice.node }
  if (notice.resolverRow === undefined || !deps.carried(notice.resolverRow)) return { node: notice.node, resolver: true }
  const nodes = new Set<string>()
  for (const handle of notice.readThrough ?? []) {
    const found = deps.nodeRowOf(handle)
    if (found !== undefined) nodes.add(found.name)
  }
  return nodes.size > 0 ? { node: [...nodes].join(' and ') } : { node: carriedResolverName(notice.node), resolver: true, carried: true }
}

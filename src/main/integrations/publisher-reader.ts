// Reads who publishes the site that offers an integration, as far as this build can tell, for the baseline an add records and the
// comparison every later check makes (`../../integrations/publisher.ts`). A `.eth` name is read through the verifier at the newest
// block the light client has verified; an address that is its own content cannot change hands; every other address is not
// observable. A read that is not proven says so and is never taken for an answer.
import type { Publisher, PublisherRead } from '../../integrations/publisher.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'

/** How long a read of the verifier may take. */
export const PUBLISHER_READ_MS = 20_000

export interface PublisherReaderDeps {
  /** One owner read through the verifier, on the route `origin` travels. */
  readonly nameOwner: (origin: string, name: string, deadlineMs: number, signal?: AbortSignal) => Promise<HostReplies['name-owner']>
  readonly deadlineMs?: number
}

export type PublisherReader = (origin: string, signal?: AbortSignal) => Promise<PublisherRead>

const FIXED = new Set(['ipfs:', 'ipns:', 'bzz:'])

const read = (publisher: Publisher, block?: number): PublisherRead => ({ ok: true, publisher, ...(block === undefined ? {} : { block }) })

/** Whether the origin is a `.eth` name: what the owner read can say anything about. */
function ethNameOf (origin: string): string | undefined {
  try {
    const url = new URL(origin)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.endsWith('.eth') ? url.hostname : undefined
  } catch {
    return undefined
  }
}

export function createPublisherReader (deps: PublisherReaderDeps): PublisherReader {
  return async (origin, signal) => {
    let protocol: string
    try {
      protocol = new URL(origin).protocol
    } catch {
      return { ok: false, reason: 'the address of the site cannot be read' }
    }
    if (FIXED.has(protocol)) return read({ kind: 'fixed' })
    const name = ethNameOf(origin)
    if (name === undefined) return read({ kind: 'unobservable' })
    try {
      const reply = await deps.nameOwner(origin, name, deps.deadlineMs ?? PUBLISHER_READ_MS, signal)
      if (!reply.ok) return { ok: false, reason: reply.reason }
      if (!reply.provenance.proven) return { ok: false, reason: `the owner of ${name} was not proven by ${reply.provenance.by}` }
      return read({ kind: 'ens', owner: reply.owner, ...(reply.ipnsKey === null ? {} : { key: reply.ipnsKey }) }, reply.provenance.block)
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }
}

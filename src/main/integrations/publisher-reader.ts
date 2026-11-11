// Reads who publishes the site that offers an integration, as far as this build can tell, for the baseline an add records and the
// comparison every later check makes (`../../integrations/publisher.ts`). A `.eth` name is read through the verifier at the newest
// block the light client has verified; an address that is its own content (an `ipfs`, `bzz` or IPNS-key origin) cannot change hands; a
// DNS name served under `ipns` is read for the IPNS key its DNSLink names, which DNS does not prove; every other address is not observable. A read of a `.eth` name that is not
// proven says so and is never taken for an answer.
import type { Publisher, PublisherRead } from '../../integrations/publisher.js'
import { parseContentPath } from '../../protocols/ipfs/names.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { MAX_IPNS_KEY } from '../../protocols/verifier-host/name-owner-protocol.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'

/** How long a read of the verifier may take. */
export const PUBLISHER_READ_MS = 20_000

export interface PublisherReaderDeps {
  /** One owner read through the verifier, on the route `origin` travels. */
  readonly nameOwner: (origin: string, name: string, deadlineMs: number, signal?: AbortSignal) => Promise<HostReplies['name-owner']>
  /** The DNSLink values of a domain, on the route `origin` travels. Absent, a DNS name is not observable. */
  readonly dnslinkValues?: (origin: string, domain: string, deadlineMs: number, signal?: AbortSignal) => Promise<HostReplies['dnslink-values']>
  readonly deadlineMs?: number
  /** Where a line about a read goes: the log, a report's neighbour. Fixed words only, never a name, an account or a key. */
  readonly note?: (line: string) => void
}

export type PublisherReader = (origin: string, signal?: AbortSignal) => Promise<PublisherRead>

/** The namespaces whose name is its own content. */
const FIXED = new Set(['ipfs:', 'bzz:'])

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

/** Where an origin served under a protocol's address leads, or undefined for any other origin. */
function servedOf (origin: string): { readonly namespace: string, readonly name: string } | undefined {
  try {
    return BUILTIN_ADDRESSES.servedName(new URL(origin).hostname)
  } catch {
    return undefined
  }
}

/** The DNS name an `ipns` origin leads to, or undefined for a key, which is its own publisher. */
function dnsNameOf (name: string): string | undefined {
  const target = parseContentPath(`/ipns/${name}`)
  return target?.kind === 'dnslink' ? target.domain : undefined
}

/** The first IPNS key a DNSLink names that a record can hold, in the order the values come (the sorted one every resolver agrees on); undefined when none names a key. */
function ipnsKeyOf (values: readonly string[]): string | undefined {
  for (const value of values) {
    const target = parseContentPath(value)
    if (target?.kind === 'ipns-key' && target.key.length <= MAX_IPNS_KEY) return target.key
  }
  return undefined
}

/** Which registry named the owner of a `.eth` name and how far up the name its entry was, in words a report can carry: none of the name, the account or the key. */
function ownerNote (name: string, answer: { readonly registry: 'v1' | 'v2', readonly entry: string }): string {
  const up = name.split('.').length - answer.entry.split('.').length
  const where = up <= 0 ? 'the name itself' : `an ancestor ${String(up)} ${up === 1 ? 'label' : 'labels'} up`
  return `[integrations] publisher of a .eth name: read from ENS${answer.registry}, the entry of ${where}`
}

export function createPublisherReader (deps: PublisherReaderDeps): PublisherReader {
  const note = deps.note ?? ((line: string) => { console.info(line) })
  /** The key a DNS name's DNSLink names, as DNS says it. A name that publishes no DNSLink, or whose lookup fails, is no answer. */
  async function dnslinkPublisher (origin: string, domain: string, signal: AbortSignal | undefined): Promise<PublisherRead> {
    if (deps.dnslinkValues === undefined) return read({ kind: 'unobservable' })
    try {
      const reply = await deps.dnslinkValues(origin, domain, deps.deadlineMs ?? PUBLISHER_READ_MS, signal)
      if (!reply.ok) return { ok: false, reason: reply.reason }
      const key = ipnsKeyOf(reply.values)
      return read(key === undefined ? { kind: 'unobservable' } : { kind: 'dnslink', key })
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }

  return async (origin, signal) => {
    try {
      new URL(origin)
    } catch {
      return { ok: false, reason: 'the address of the site cannot be read' }
    }
    const served = servedOf(origin)
    if (served !== undefined && FIXED.has(served.namespace)) return read({ kind: 'fixed' })
    if (served?.namespace === 'ipns:') {
      const domain = dnsNameOf(served.name)
      return domain === undefined ? read({ kind: 'fixed' }) : await dnslinkPublisher(origin, domain, signal)
    }
    const name = ethNameOf(origin)
    if (name === undefined) return read({ kind: 'unobservable' })
    try {
      const reply = await deps.nameOwner(origin, name, deps.deadlineMs ?? PUBLISHER_READ_MS, signal)
      if (!reply.ok) return { ok: false, reason: reply.reason }
      if (!reply.provenance.proven) return { ok: false, reason: `the owner of ${name} was not proven by ${reply.provenance.by}` }
      note(ownerNote(name, reply))
      return read({ kind: 'ens', owner: reply.owner, ...(reply.ipnsKey === null ? {} : { key: reply.ipnsKey }) }, reply.provenance.block)
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }
}

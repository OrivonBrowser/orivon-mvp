// Reads who publishes the site that offers an integration, as far as this build can tell, for the baseline an add records and the
// comparison every later check makes (`../../integrations/publisher.ts`). A name whose namespace has a resolver that answers who controls a name
// (`NAMES_OWNER_0_1`) is read through the person's name resolvers: the account that controls it and, when the name's default record is a key, that key,
// and both answers must be proven, else the read says so and is never taken for an answer. An address of a claimed scheme that is its own content (a name in the one fixed form of the claim's record type, or a key of it)
// cannot change hands; a DNS name the claim reads through DNSLink is read for the key its DNSLink names, which DNS does not prove; every other address is not observable.
import type { Publisher, PublisherRead } from '../../integrations/publisher.js'
import { canonicalOwner, isPublisher, MAX_ABOVE, MAX_OWNER } from '../../integrations/publisher.js'
import { dnslinkTypeOf, readDefault, readText } from '../../standards/record-reading.js'
import { ADDRESSES } from '../../protocols/address.js'
import { dnsNameOf } from '../../protocols/resolution/record-address.js'
import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import { MAX_POINTER_KEY } from '../../protocols/verifier-host/name-owner-protocol.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import { dnsRecordOf, fixedPointerOf, keyRecordOf } from '../../protocols/verifier-host/typed-address.js'

/** How long a read may take. */
export const PUBLISHER_READ_MS = 20_000

/** Who answered and whether its answer was proven, as a name resolver says it. */
export interface NameProvenance {
  readonly by: string
  readonly proven: boolean
  readonly block?: number
}

/** The two reads of a name a publisher is made of, asked of the first resolver of the name's namespace, on the route `origin` travels. Each says what the resolver said of its own answer. */
export interface PublisherNames {
  /** Whether a resolver the person has on answers `NAMES_OWNER_0_1` for the names of `namespace` (`.eth`): a name of any other namespace has no publisher to read. */
  readonly answersOwner: (namespace: string) => boolean
  /** `NAMES_OWNER_0_1.owner`: the account that controls `name`, or null when it has none. */
  readonly owner: (origin: string, name: string, deadlineMs: number, signal?: AbortSignal) => Promise<{ readonly owner: string | null, readonly provenance: NameProvenance }>
  /** `NAMES_0_1.resolve`: the default record of `name` (the contenthash, with its protocol), or null when it has none. */
  readonly records: (origin: string, name: string, deadlineMs: number, signal?: AbortSignal) => Promise<{ readonly ownerDefault: { readonly type: string, readonly value: string } | null, readonly provenance: NameProvenance }>
}

export interface PublisherReaderDeps {
  /** The reads of a name through the person's name resolvers. */
  readonly names: PublisherNames
  /** The DNSLink values of a domain, on the route `origin` travels. Absent, a DNS name is not observable. */
  readonly dnslinkValues?: (origin: string, domain: string, deadlineMs: number, signal?: AbortSignal) => Promise<HostReplies['dnslink-values']>
  readonly deadlineMs?: number
  /** Where a line about a read of a name goes: the log, which a report carries. It names the resolvers that answered and whether each proved its answer, never the site, an account or a key. */
  readonly note?: (line: string) => void
}

export type PublisherReader = (origin: string, signal?: AbortSignal) => Promise<PublisherRead>

const read = (publisher: Publisher, block?: number): PublisherRead => ({ ok: true, publisher, ...(block === undefined ? {} : { block }) })

/** The host of an `https` or `http` origin, which is a name when its namespace has a resolver; undefined for any other origin. */
function hostOf (origin: string): string | undefined {
  try {
    const url = new URL(origin)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.hostname : undefined
  } catch {
    return undefined
  }
}

/** The namespace of a name: its last label with the dot before it (`.eth` for `vitalik.eth`). */
const namespaceOf = (name: string): string => name.slice(name.lastIndexOf('.'))

/** The names over `name` down to the second level, that one first: `foo.eth` for `app.foo.eth`. */
function namesAbove (name: string): readonly string[] {
  const labels = name.split('.')
  const above: string[] = []
  for (let from = labels.length - 2; from > 0 && above.length < MAX_ABOVE; from--) above.push(labels.slice(from).join('.'))
  return above
}

/** Where an origin served under a protocol's address leads, or undefined for any other origin. */
function servedOf (origin: string): { readonly namespace: string, readonly name: string } | undefined {
  try {
    return ADDRESSES.servedName(new URL(origin).hostname)
  } catch {
    return undefined
  }
}

/** The claim of the scheme whose namespace is `namespace` (`<scheme>:`), or undefined for a namespace no integration claims now. */
function claimOf (namespace: string): SchemeClaim | undefined {
  return ADDRESSES.claimedSchemes().find((claim) => `${claim.scheme}:` === namespace)
}

/** The DNS name `name` is under `claim`, which is read through its DNSLink, or undefined for any other name. */
function dnsNameUnder (claim: SchemeClaim, name: string): string | undefined {
  const record = dnsRecordOf(ADDRESSES, claim, name)
  return record === undefined ? undefined : dnsNameOf(record)
}

/** Whether `name` under `claim` is its own content: a name in the one fixed form of the record type the claim's addresses are of, or a key of it. Neither can change hands. */
function isItsOwnContent (claim: SchemeClaim, name: string): boolean {
  return (claim.identity !== undefined && typeof fixedPointerOf(claim.identity, name) !== 'string') || keyRecordOf(claim, name) !== undefined
}

/** A DNSLink value as it is read for a key: the spaces around it and one slash after it are not part of the key. */
const untrimmed = (value: string): string => value.trim().replace(/\/$/, '')

/** The first key of the claim's record type that a DNSLink names, in the order the values come (the sorted one every resolver agrees on); undefined when none names a key a record can hold. */
function keyOfValues (values: readonly string[], type: string): string | undefined {
  for (const value of values) {
    const bare = untrimmed(value)
    const pointer = dnslinkTypeOf(bare) === type ? readText(type, bare) : undefined
    if (pointer?.kind === 'key' && pointer.type === type && pointer.key.length <= MAX_POINTER_KEY) return pointer.key
  }
  return undefined
}

/** The key a name's default record names, with one slash after it taken and no space around it (a default is a protocol word and a value, never repaired); undefined when the record names none, or names a DNS name. */
function defaultKeyOf (ownerDefault: { readonly type: string, readonly value: string } | null): string | undefined {
  const pointer = ownerDefault === null ? undefined : readDefault(ownerDefault.type, ownerDefault.value.replace(/\/$/, ''))
  return pointer?.kind === 'key' && pointer.key.length <= MAX_POINTER_KEY ? pointer.key : undefined
}

/** What one resolver said of an answer, in words a report can carry. `by` is the resolver's own word for itself: it keeps no control character and no more than the standard allows. */
const saidBy = (what: string, provenance: NameProvenance): string => `${what} answered by ${provenance.by.replace(/\p{C}/gu, ' ').slice(0, 80)} (${provenance.proven ? 'proven' : 'not proven'})`

export function createPublisherReader (deps: PublisherReaderDeps): PublisherReader {
  const note = deps.note ?? ((line: string) => { console.info(line) })
  /** The key a DNS name's DNSLink names, as DNS says it. A name that publishes no DNSLink, or whose lookup fails, is no answer. */
  async function dnslinkPublisher (origin: string, domain: string, type: string, signal: AbortSignal | undefined): Promise<PublisherRead> {
    if (deps.dnslinkValues === undefined) return read({ kind: 'unobservable' })
    try {
      const reply = await deps.dnslinkValues(origin, domain, deps.deadlineMs ?? PUBLISHER_READ_MS, signal)
      if (!reply.ok) return { ok: false, reason: reply.reason }
      const key = keyOfValues(reply.values, type)
      return read(key === undefined ? { kind: 'unobservable' } : { kind: 'dnslink', key })
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }

  /** The account that controls `name` and the key its default record names, each as its resolver proved it. A read that was not proven, or that failed, is no answer. One line says which resolvers answered and how it ended. */
  async function ownedBy (origin: string, name: string, signal: AbortSignal | undefined): Promise<PublisherRead> {
    const until = Date.now() + (deps.deadlineMs ?? PUBLISHER_READ_MS)
    const left = (): number => Math.max(1, until - Date.now())
    const heard: string[] = []
    const ended = (result: PublisherRead, why?: string): PublisherRead => {
      note(`[integrations] publisher read of a name: ${heard.length === 0 ? 'no resolver answered' : heard.join(', ')}${why === undefined ? '' : `; no publisher taken, ${why}`}`)
      return result
    }
    try {
      const owner = await deps.names.owner(origin, name, left(), signal)
      heard.push(saidBy('owner', owner.provenance))
      if (!owner.provenance.proven) return ended({ ok: false, reason: `the owner of ${name} was not proven by ${owner.provenance.by}` }, 'the owner was not proven')
      if (owner.owner === null) return ended({ ok: false, reason: `${name} has no owner` }, 'the name has no owner')
      // Whoever holds a name over this one decides what this one answers, so each is read and compared too.
      const above: Array<string | null> = []
      const aboveBlocks: Array<number | undefined> = []
      for (const parent of namesAbove(name)) {
        const held = await deps.names.owner(origin, parent, left(), signal)
        heard.push(saidBy('owner above', held.provenance))
        if (!held.provenance.proven) return ended({ ok: false, reason: `the owner of ${parent} was not proven by ${held.provenance.by}` }, 'an owner above was not proven')
        above.push(held.owner === null ? null : canonicalOwner(held.owner))
        aboveBlocks.push(held.provenance.block)
      }
      const records = await deps.names.records(origin, name, left(), signal)
      heard.push(saidBy('records', records.provenance))
      if (!records.provenance.proven) return ended({ ok: false, reason: `the records of ${name} were not proven by ${records.provenance.by}` }, 'the records were not proven')
      const key = defaultKeyOf(records.ownerDefault)
      // The router has already held the answer to the standard's shape (an owner of at most 90 characters); what is left is that the record this read makes is one the store takes back.
      const publisher: unknown = { kind: 'owner', owner: canonicalOwner(owner.owner), ...(key === undefined ? {} : { key }), ...(above.length === 0 ? {} : { above }) }
      if (!isPublisher(publisher)) return ended({ ok: false, reason: `the owner of ${name} cannot be recorded: an account is 1 to ${String(MAX_OWNER)} characters` }, 'the owner cannot be recorded')
      const blocks = [owner.provenance.block, records.provenance.block, ...aboveBlocks].filter((block): block is number => block !== undefined)
      return ended(read(publisher, blocks.length === 0 ? undefined : Math.min(...blocks)))
    } catch (error) {
      return ended({ ok: false, reason: error instanceof Error ? error.message : String(error) }, 'a read failed')
    }
  }

  return async (origin, signal) => {
    try {
      new URL(origin)
    } catch {
      return { ok: false, reason: 'the address of the site cannot be read' }
    }
    const served = servedOf(origin)
    const claim = served === undefined ? undefined : claimOf(served.namespace)
    if (served !== undefined && claim !== undefined) {
      const domain = dnsNameUnder(claim, served.name)
      if (domain !== undefined && claim.identity !== undefined) return await dnslinkPublisher(origin, domain, claim.identity, signal)
      if (isItsOwnContent(claim, served.name)) return read({ kind: 'fixed' })
    }
    const name = hostOf(origin)
    if (name === undefined || !deps.names.answersOwner(namespaceOf(name))) return read({ kind: 'unobservable' })
    return await ownedBy(origin, name, signal)
  }
}

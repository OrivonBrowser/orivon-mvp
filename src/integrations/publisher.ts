// Who publishes a site's integrations, as far as this browser can tell, and what a change of publisher does. A baseline is read
// when an integration is added and is the only thing a later read is compared with: the site's own pin moves with every update the
// person accepts, so it cannot say who the publisher was.

/**
 * What stands for the publisher of a name. `owner`: the account that controls the name, as the namespace's first name resolver says it
 * (`NAMES_OWNER_0_1`), and, when the name's default record is an IPNS key, that key; both answers were proven. `dnslink`: the IPNS key
 * the DNSLink of a DNS name names, as DNS says it; nobody proves a DNS answer, so it is a baseline to notice a change against and
 * no more. `fixed`: an address that is its own content, so nobody can publish under it later. `unobservable`: an https or http
 * address, or a DNS name whose DNSLink names no IPNS key, whose publisher this build cannot read, so nothing is compared.
 */
export type Publisher =
  | { readonly kind: 'owner', readonly owner: string, readonly key?: string }
  | { readonly kind: 'dnslink', readonly key: string }
  | { readonly kind: 'fixed' }
  | { readonly kind: 'unobservable' }

/** What a read of the publisher came to. `block` is the block it was proven at, when the read was of a chain. */
export type PublisherRead =
  | { readonly ok: true, readonly publisher: Publisher, readonly block?: number }
  | { readonly ok: false, readonly reason: string }

/** `same`: nothing changed. `changed`: another account or key. `unrecorded`: the integration was added with no baseline. `unread`: no proven read could be taken, which says nothing either way. */
export type PublisherVerdict = 'same' | 'changed' | 'unrecorded' | 'unread'

/** Why an integration was stopped. */
export type StopReason = 'new-publisher' | 'not-recorded'

/** An integration that waits for the person: when it was stopped, and what the read that stopped it saw. */
export interface PublisherStop {
  readonly reason: StopReason
  /** Milliseconds since the epoch. */
  readonly at: number
  readonly seen?: Publisher
}

/** What the health card says of a stopped integration, after "Needs your OK: ". */
export const STOP_WORDS: Readonly<Record<StopReason, string>> = {
  'new-publisher': 'new publisher',
  'not-recorded': 'publisher not recorded'
}

/** An account as `NAMES_OWNER_0_1` answers it: the text its namespace writes an account as, in lower case, of at most 90 characters. */
const OWNER = /^[a-z0-9]{1,90}$/
const IPNS_KEY = /^[A-Za-z0-9._-]{1,128}$/

/** Whether `value` is a publisher as this module writes one: a lower-case account, a key of bounded text, or a kind with nothing more. */
export function isPublisher (value: unknown): value is Publisher {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
  if (record['kind'] === 'fixed' || record['kind'] === 'unobservable') return keys.length === 1
  if (record['kind'] === 'dnslink') return keys.length === 2 && typeof record['key'] === 'string' && IPNS_KEY.test(record['key'])
  if (record['kind'] !== 'owner') return false
  const { owner, key } = record
  if (keys.some((name) => name !== 'kind' && name !== 'owner' && name !== 'key')) return false
  return typeof owner === 'string' && OWNER.test(owner) && (key === undefined || (typeof key === 'string' && IPNS_KEY.test(key)))
}

/** The publisher a stored value stands for, or undefined when it is none: a record written when an account's publisher was kind `ens` reads as `owner`. */
export function publisherOf (value: unknown): Publisher | undefined {
  const stored = typeof value === 'object' && value !== null && (value as { readonly kind?: unknown }).kind === 'ens' ? { ...value, kind: 'owner' } : value
  return isPublisher(stored) ? stored : undefined
}

const SAME_KEY = (baseline: Publisher, read: Publisher): boolean => baseline.kind === 'owner' && read.kind === 'owner' && baseline.key === read.key

/**
 * Whether the publisher read now is the one recorded. A baseline of another kind than the read is a change; a read that could not be
 * proven is neither. Only an account or a key that differs is a change: the content behind a name moves with every update.
 */
export function judgePublisher (baseline: Publisher | undefined, read: PublisherRead): PublisherVerdict {
  if (baseline === undefined) return 'unrecorded'
  if (!read.ok) return 'unread'
  const now = read.publisher
  if (baseline.kind !== now.kind) return 'changed'
  if (baseline.kind === 'owner' && now.kind === 'owner') return baseline.owner === now.owner && SAME_KEY(baseline, now) ? 'same' : 'changed'
  if (baseline.kind === 'dnslink' && now.kind === 'dnslink') return baseline.key === now.key ? 'same' : 'changed'
  return 'same'
}

const shortOf = (text: string): string => text.length <= 14 ? text : `${text.slice(0, 8)}…${text.slice(-4)}`

/** A publisher the way the person is told it, in a sentence that begins with a noun. */
export function publisherWords (publisher: Publisher): string {
  if (publisher.kind === 'fixed') return 'an address that is its own content'
  if (publisher.kind === 'unobservable') return 'a site whose publisher this browser cannot read'
  if (publisher.kind === 'dnslink') return `the key ${shortOf(publisher.key)} that its DNS record names, which DNS does not prove`
  return `the account ${shortOf(publisher.owner)}${publisher.key === undefined ? '' : ` with the key ${shortOf(publisher.key)}`}`
}

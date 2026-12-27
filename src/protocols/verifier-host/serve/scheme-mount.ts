// A host under a scheme an integration claims, mounted through that scheme's row instead of a name resolver and a walk of the load order: the
// one place `Sites` learns what a claimed host is, and the record such a mount becomes.

import type { WalkTime } from '../../resolution/timing.js'
import type { LoadRow } from '../../resolution/load-order.js'
import type { LoadProgress } from '../../resolution/progress.js'
import { NO_PROGRESS } from '../../resolution/progress.js'
import type { MountedSite, ServedFrom } from '../../resolution/providers.js'
import type { NameRecord } from '../../resolution/records.js'
import type { ProtocolAddresses } from '../../address.js'
import type { LoadChoice } from '../protocol.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import type { SiteRecord } from './sites.js'

/**
 * What a website's load of a typed address hands the mounter of a scheme whose protocol brought rows, so the address is read through the person's rows as a name's record is: the order they
 * keep, the row the site's own choice puts first, when the load's time runs out, and the person's yes to a row on Ask (`consent` takes it, once).
 */
export interface SchemeWalk {
  readonly order: readonly LoadRow[]
  readonly prefer?: string
  readonly deadlineAt: number
  /** Asked instead of `deadlineAt` where the load's time can grow while a source is working. */
  readonly time?: WalkTime
  readonly consent: (row: string) => boolean
}

/** What `Sites` mounts a claimed scheme's host with: the row's answers as a site (`SchemeAnswerer.mount`). */
export interface SchemeMounter {
  mount: (scheme: string, name: string, partition: string | undefined, signal: AbortSignal | undefined, progress: LoadProgress | undefined, scope?: string) => Promise<MountedSite>
  /** The same for an address a website's load asked for, which names no row: read through the rows its protocol brought, in the order of the walk it is given. Absent: `mount`. */
  through?: (scheme: string, name: string, partition: string | undefined, signal: AbortSignal | undefined, progress: LoadProgress | undefined, scope: string | undefined, walk: SchemeWalk) => Promise<MountedSite>
}

/**
 * What the host reads of a DNS name for a load of a claimed scheme `scheme`: the records the name publishes, one per usable DNSLink value in the order the values sort and the name's own DDOC
 * record after them, which the walk tries in turn. It throws what the lookup says (`unavailable` when DNS fails, `not-found` when the name publishes no value) and reads nothing for a load the
 * integration of `scheme` may not serve.
 */
export type DnsRecordsOf = (domain: string, signal: AbortSignal, scheme: string) => Promise<NameRecord[]>

export interface SchemeHost {
  readonly scheme: string
  /** The name the host's label holds. */
  readonly name: string
  readonly claim: SchemeClaim
}

/** The scheme, name and claim of `host` when it is `<label>.<scheme>.orivon` of a scheme an integration claims now. */
export function schemeHostOf (addresses: Pick<ProtocolAddresses, 'integrationHost'>, host: string): SchemeHost | undefined {
  const found = addresses.integrationHost(host)
  return found?.name === undefined || found.claim === undefined ? undefined : { scheme: found.scheme, name: found.name, claim: found.claim }
}

/**
 * The mount of `at` as a record. The bytes are the row's word and no hash covers them, which `checks: 'unchecked'` says to every surface that
 * reads it; the row's handle is what names it, and its words are the integration's own (`SchemeClaim.by`). The one exception is the walk of a typed
 * address (`throughRows`), which names the row that checked the page against the address (`ServedFrom.checkedBy`), or the row whose word the key an address names was read through
 * (`ServedFrom.keyedBy`, the page still `unchecked`): a word of `verified` with no such row is not taken, since nothing then limits what the page shows to what that row is rated at.
 */
export function schemeRecord (site: MountedSite, at: SchemeHost, mountedAt: number, progress: LoadProgress): SiteRecord {
  const walked = site.servedFrom
  const servedFrom: ServedFrom = walked?.checks === 'verified' && walked.checkedBy !== undefined
    ? { source: at.claim.by.row, ...(walked.record === undefined ? {} : { record: walked.record }), checks: 'verified', checkedBy: walked.checkedBy }
    : walked?.checks === 'unchecked' && walked.keyedBy !== undefined
      ? { source: at.claim.by.row, ...(walked.record === undefined ? {} : { record: walked.record }), checks: 'unchecked', keyedBy: walked.keyedBy }
      : { source: at.claim.by.row, checks: 'unchecked' }
  return { site: { ...site, servedFrom }, resolver: at.claim.by.row, mountedAt, candidates: [], recordTypes: [], ...(progress !== NO_PROGRESS && { progress }) }
}

/** What `mountClaimed` is given of the load that asks for the host: the person's choice for the site, the order and deadline of the walk, the person's yes to a row on Ask (`consent`), the mount's own end, and the steps to list. */
export interface ClaimedLoad {
  readonly partition: string | undefined
  readonly choice: LoadChoice
  readonly order: readonly LoadRow[]
  readonly deadlineAt: number
  readonly time?: WalkTime
  readonly consent: (row: string) => boolean
  readonly stopped: AbortSignal
  readonly progress: LoadProgress
  readonly now: () => number
}

/**
 * The record of a host `at` under a scheme an integration claims: mounted through the scheme's row, or through the person's rows where its protocol brought some, in the order of
 * the table's walk as a name's record is. A page an integration serves is never held back.
 */
export async function mountClaimed (schemes: SchemeMounter, at: SchemeHost, load: ClaimedLoad): Promise<SiteRecord> {
  const { partition, choice, stopped, progress } = load
  const mounted = schemes.through === undefined
    ? await schemes.mount(at.scheme, at.name, partition, stopped, progress, choice.scope)
    : await schemes.through(at.scheme, at.name, partition, stopped, progress, choice.scope, { order: load.order, deadlineAt: load.deadlineAt, ...(load.time !== undefined && { time: load.time }), consent: load.consent, ...(choice.from !== undefined && { prefer: choice.from }) })
  return schemeRecord(mounted, at, load.now(), progress)
}

/** Whether `host` is the scheme's endpoint (`<scheme>.orivon`) or a name under one of `schemes`: what a change of those claims makes the host forget. */
export function hostIsUnder (host: string, schemes: ReadonlySet<string>): boolean {
  const labels = host.toLowerCase().split('.')
  const scheme = labels[labels.length - 2]
  return (labels.length === 2 || labels.length === 3) && labels[labels.length - 1] === 'orivon' && scheme !== undefined && schemes.has(scheme)
}

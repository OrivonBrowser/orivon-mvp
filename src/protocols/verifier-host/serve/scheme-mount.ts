// A host under a scheme an integration claims, mounted through that scheme's row instead of a name resolver and a walk of the load order: the
// one place `Sites` learns what a claimed host is, and the record such a mount becomes.

import type { WalkTime } from '../../resolution/timing.js'
import type { LoadRow } from '../../resolution/load-order.js'
import type { LoadProgress } from '../../resolution/progress.js'
import { NO_PROGRESS } from '../../resolution/progress.js'
import type { MountedSite, ServedFrom } from '../../resolution/providers.js'
import { SourceHeld } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { HeldTransport } from '../../resolution/walk.js'
import type { ProtocolAddresses } from '../../address.js'
import type { LoadChoice } from '../protocol.js'
import { integrationLabel } from '../../scheme-claims.js'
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
 * The hold on a claimed host whose site holds a broad grant the person has not confirmed for a source nothing checks. A row's bytes travel over
 * https and no hash covers them, so the hold over https is the one that stops them; main stamps it only while the integration is not judged Web3
 * (`createUncheckedSource.holds`), and names the integration where a server would be. Where the scheme is read through its protocol's rows the hold waits for the
 * mount (`schemeRecord`), since a row that checks the page against its address serves bytes something checks, for as long as its word counts (`wordLiftsHold`).
 */
export function schemeHold (at: SchemeHost, held: readonly HeldTransport[] | undefined): SourceHeld | undefined {
  if (held?.includes('https') !== true) return undefined
  const who = integrationLabel(at.claim.by)
  return new SourceHeld(at.claim.by.row, `${at.scheme}://${at.name} holds permissions it was given while its files were checked, and ${who} serves bytes nothing checks, so the page is held back until the person answers`, who)
}

/** Whether the word of the reader behind `row` counts as the check of the bytes it served: `ReaderWordAsker.countsNow`'s question to main, made fail closed (`failingClosed`). */
export type WordCounts = (row: string, signal?: AbortSignal) => Promise<boolean>

/**
 * The row whose word stands behind the bytes of `served`: the one that checked them against the address (`checks: 'verified'`), or the one that read the key an address names, which checked the key's signature
 * and every block (`keyedBy`). None for a page nothing checked.
 */
export function readerBehind (served: ServedFrom | undefined): { readonly id: string, readonly name: string } | undefined {
  return served?.checks === 'verified' ? served.checkedBy : served?.checks === 'unchecked' ? served.keyedBy : undefined
}

/**
 * Whether the row whose word stands behind `site` lifts `held` (`readerBehind`), and only while main says that row's word counts (`counts`, the
 * question the server asks for the word a document loads under, so a reader the person's Web3 Score providers rate Level 1 lifts nothing). Asked only when a hold is on and there is such a row. A host given no
 * way to ask, an ask that failed and a mount stopped meanwhile are a word that does not count.
 */
export async function wordLiftsHold (held: SourceHeld | undefined, site: MountedSite, counts: WordCounts | undefined, signal: AbortSignal): Promise<boolean> {
  const checker = readerBehind(site.servedFrom)?.id
  return held !== undefined && checker !== undefined && counts !== undefined && await counts(checker, signal)
}

/**
 * The mount of `at` as a record. The bytes are the row's word and no hash covers them, which `checks: 'unchecked'` says to every surface that
 * reads it; the row's handle is what names it, and its words are the integration's own (`SchemeClaim.by`). The one exception is the walk of a typed
 * address (`throughRows`), which names the row that checked the page against the address (`ServedFrom.checkedBy`), or the row whose word the key an address names was read through
 * (`ServedFrom.keyedBy`, the page still `unchecked`): a word of `verified` with no such row is not taken, since nothing then limits what the page shows to what that row is rated at. A `held` hold is thrown unless
 * the mount was checked by a row whose word counts (`wordCounts`, from `wordLiftsHold`; absent it does not): a page nothing checked and one a reader rated too low checked are held alike.
 */
export function schemeRecord (site: MountedSite, at: SchemeHost, mountedAt: number, progress: LoadProgress, held?: SourceHeld, wordCounts = false): SiteRecord {
  const walked = site.servedFrom
  const servedFrom: ServedFrom = walked?.checks === 'verified' && walked.checkedBy !== undefined
    ? { source: at.claim.by.row, ...(walked.record === undefined ? {} : { record: walked.record }), checks: 'verified', checkedBy: walked.checkedBy }
    : walked?.checks === 'unchecked' && walked.keyedBy !== undefined
      ? { source: at.claim.by.row, ...(walked.record === undefined ? {} : { record: walked.record }), checks: 'unchecked', keyedBy: walked.keyedBy }
      : { source: at.claim.by.row, checks: 'unchecked' }
  const reader = readerBehind(servedFrom)
  if (held !== undefined && !(reader !== undefined && wordCounts)) throw reader === undefined ? held : heldForWord(held, `${at.scheme}://${at.name}`, reader.name)
  return { site: { ...site, servedFrom }, resolver: at.claim.by.row, mountedAt, candidates: [], recordTypes: [], ...(progress !== NO_PROGRESS && { progress }) }
}

/** What `mountClaimed` is given of the load that asks for the host: the person's choice for the site, the order and deadline of the walk, the person's yes to a row on Ask (`consent`), the mount's own end, the steps to list and main's word on a reader (`counts`). */
export interface ClaimedLoad {
  readonly partition: string | undefined
  readonly choice: LoadChoice
  readonly order: readonly LoadRow[]
  readonly deadlineAt: number
  readonly time?: WalkTime
  readonly consent: (row: string) => boolean
  readonly stopped: AbortSignal
  readonly progress: LoadProgress
  readonly counts: WordCounts | undefined
  readonly now: () => number
}

/**
 * The record of a host `at` under a scheme an integration claims: held back when the shell says to and nothing checks the bytes (`schemeHold`), else mounted through the scheme's row, or through the person's rows where its protocol brought some,
 * in the order of the table's walk as a name's record is, and lifted of the hold only by a row that checked the page while its word counts (`wordLiftsHold`).
 */
export async function mountClaimed (schemes: SchemeMounter, at: SchemeHost, load: ClaimedLoad): Promise<SiteRecord> {
  const { partition, choice, stopped, progress } = load
  const held = schemeHold(at, choice.holdUnchecked)
  if (held !== undefined && schemes.through === undefined) throw held
  const mounted = schemes.through === undefined
    ? await schemes.mount(at.scheme, at.name, partition, stopped, progress, choice.scope)
    : await schemes.through(at.scheme, at.name, partition, stopped, progress, choice.scope, { order: load.order, deadlineAt: load.deadlineAt, ...(load.time !== undefined && { time: load.time }), consent: load.consent, ...(choice.from !== undefined && { prefer: choice.from }) })
  return schemeRecord(mounted, at, load.now(), progress, held, await wordLiftsHold(held, mounted, load.counts, stopped))
}

/** The hold of a page a row checked whose word does not count: the same hold, naming the row that checked the page (`checkedBy`) and saying its rating is what keeps the hold up. `shown` is the page as the person knows it. */
function heldForWord (held: SourceHeld, shown: string, checkedBy: string): SourceHeld {
  return new SourceHeld(held.row, `${shown} holds permissions it was given while its files were checked, and the check ${checkedBy} made of the page is rated too low to count, so the page is held back until the person answers`, held.server)
}

/**
 * The hold a document is thrown again, once the row that checked its page no longer has a word that counts (`wordCounts` false, as main answered the server for this document): a mount keeps its record
 * while it is fresh and while it is served as it is proved again, and nothing in it says how the reader is rated now. It holds a page a row checked and named (`checkedBy`), with a hold on (`holdUnchecked`):
 * the page of a claimed scheme's own mount over https, as `schemeRecord` does, and a page the name's walk mounted (a name's page, or a typed DNS name's) over the transport of the row that served it.
 */
export function reheldOnWord (addresses: Pick<ProtocolAddresses, 'integrationHost'>, host: string, site: MountedSite, holdUnchecked: readonly HeldTransport[] | undefined): SourceHeld | undefined {
  const served = site.servedFrom
  const reader = readerBehind(served)
  if (served?.source === undefined || reader === undefined) return undefined
  const at = schemeHostOf(addresses, host)
  if (at !== undefined && served.via === undefined) {
    // A page of another row than the scheme's is refused by the server itself.
    if (served.source !== at.claim.by.row) return undefined
    const held = schemeHold(at, holdUnchecked)
    return held === undefined ? undefined : heldForWord(held, `${at.scheme}://${at.name}`, reader.name)
  }
  if (holdUnchecked?.includes(served.source === 'http' ? 'http' : 'https') !== true) return undefined
  return heldForWord(new SourceHeld(served.source, ''), at === undefined ? host : `${at.scheme}://${at.name}`, reader.name)
}

/** Whether `host` is the scheme's endpoint (`<scheme>.orivon`) or a name under one of `schemes`: what a change of those claims makes the host forget. */
export function hostIsUnder (host: string, schemes: ReadonlySet<string>): boolean {
  const labels = host.toLowerCase().split('.')
  const scheme = labels[labels.length - 2]
  return (labels.length === 2 || labels.length === 3) && labels[labels.length - 1] === 'orivon' && scheme !== undefined && schemes.has(scheme)
}

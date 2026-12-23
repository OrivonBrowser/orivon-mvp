// The one way the host serves an address scheme an integration claims: it asks the row, through main, and checks what comes back. There is no
// answerer in the host and no row it takes a shortcut to: a row the browser ships and one a site offered are asked alike (`protocol-asker.ts`).
// A refusal or a problem the row words is carried on the error as the row's own words, which the error pages show as the integration's.

import { randomBytes } from 'node:crypto'
import { CHECK_WORDS } from '../resolution/load-order.js'
import { MAX_STEP_BY, openStep } from '../resolution/progress.js'
import type { LoadProgress, StepReport } from '../resolution/progress.js'
import { NoIntegrationNow, ResolutionError } from '../resolution/records.js'
import type { MountedSite } from '../resolution/providers.js'
import type { SlotClaim } from '../resolution/slots.js'
import { integrationLabel } from '../scheme-claims.js'
import type { SchemeClaim } from '../scheme-claims.js'
import { BEHIND_READ_BYTES, CallTurns, RowBusy } from './call-turns.js'
import { askedWhileArriving } from './moving-call.js'
import { ProtocolCallFailed } from './protocol-asker.js'
import type { ProtocolAsker } from './protocol-asker.js'
import { pageOriginOf, partitionOnRoute, partitionStoreKey } from './partition-key.js'
import { CANONICAL_DEADLINE_MS, PROTOCOL_CANONICAL_NAME, PROTOCOL_WRITTEN_NAME, clipMessage } from './protocol.js'
import type { FetchRoute, ProtocolCall } from './protocol.js'
import { canonicalOf, mountOf } from './serve/protocol-answer.js'
import type { MountAnswer } from './serve/protocol-answer.js'
import { createProtocolSite } from './serve/protocol-site.js'
import type { ProtocolRead, SiteBudget } from './serve/protocol-site.js'
import { BufferBudget } from './serve/buffer-budget.js'
import { callDeadlineMs, mountCeilingMs } from './pace.js'
import { DIRECT_ROUTE } from '../route-pace.js'
import type { RoutePace } from '../route-pace.js'

/** What a mount and a read are waited on, written for a direct connection: a call on a route waits as long as the route's pace stretches them to (`callDeadlineMs`), and a direct one exactly this. */
const MOUNT_DEADLINE_MS = 30_000
/** A read no page step shows still asks for its lines, which say whether its bytes are arriving. */
const NO_STEP: StepReport = () => {}
const READ_DEADLINE_MS = 30_000

export { NoIntegrationNow }

/** The scheme is served for the pages of one site and this load is in no scope of it, or main no longer knows the scope: the page says where the scheme opens from. */
export class OpensOnlyFrom extends ResolutionError {
  constructor (readonly scheme: string, readonly site: string) {
    super('unavailable', `${scheme}:// addresses open only from ${site}`)
  }
}

/** What the browser's words call the integration behind `claim`: from its site when one offered it. A step is named in the room a step has. */
const nameOf = (claim: SchemeClaim): string => integrationLabel(claim.by)
const stepNameOf = (claim: SchemeClaim): string => integrationLabel(claim.by, MAX_STEP_BY)

const unavailable = (message: string, said?: string): ResolutionError => new ResolutionError('unavailable', clipMessage(message), false, said)
const fault = (message: string): ResolutionError => new ResolutionError('unverifiable', clipMessage(message), true)

/** The browser refused a read for a mount it does not hold: it let go of the mounts made in a space it retired (a Delete of the site, a Clear), and the mount can be made again. `refusal` is what the read is refused with when it cannot. */
class MountEnded extends Error {
  constructor (readonly refusal: Error) {
    super(refusal.message)
  }
}

/**
 * Runs `call`, one the host makes to a row that main carries to the integration, as the load that is running asking the tunnel the load leaves by (`TunnelLatch.carrying`),
 * and gives its answer back. The answer is the row's word and proves nothing came back through the tunnel.
 */
export type CallCarrier = <T>(call: () => Promise<T>) => Promise<T>

export interface SchemeAnswererDeps {
  readonly asker: ProtocolAsker
  /** The claim of `scheme` now, with the handle of the row that answers it. */
  readonly claimOf: (scheme: string) => SchemeClaim | undefined
  /** The profile's salt, with which the key of a profile space is made. Absent: one for this run, so no key outlives it. */
  readonly salt?: string
  /** An address of a scheme the browser serves as the URL it is served at (`ProtocolAddresses.servedUrl`). */
  readonly served: (address: string) => string | undefined
  /** What the bytes of an answer held whole, and of the chunks kept for the next request, are charged to: the server's, so the one limit on what a partition holds covers them. */
  readonly budget?: SiteBudget
  /** The pace of the route a call is answered on (`pace.ts`): the host's own for `'direct'`, a tunnel's meter for a tunnel. Absent: every route is as fast as a direct connection. */
  readonly paceOf?: (route: FetchRoute) => RoutePace
}

export interface SchemeAnswerer {
  /**
   * The one spelling the row gives `written`, as the host label of its origin will be made from. `partition` is the page the request was stamped for: the call
   * is counted in that profile space, so a page that asks for many spellings fills its own queue and no other page's; the row is told a key that is new each time.
   * Without one the call is counted in the space shared by every request no page was stamped on. `via` names the integration to ask in place of the scheme's own claim: the one that declared the load row the call is made for.
   * `route` is the tunnel the page's profile has on by itself (absent: none): the integration is asked on that route. Throws a `ResolutionError`: `invalid-name` carrying the row's refusal.
   */
  canonical: (scheme: string, written: string, signal?: AbortSignal, scope?: string, partition?: string, via?: SchemeClaim, route?: FetchRoute) => Promise<string>
  /**
   * What the row reads for the address `name`, which is a label host's name, as a site: the name is first held to the row's own spelling of it, so one
   * site has one origin. `progress` lists the two steps on the loading screen, under the integration's name. `scope` is the token the shell stamped on the load, for a scheme
   * a site serves for its own pages. `route` is how the site's profile reaches the network (absent: directly): the row is told another key for the same
   * profile space on each route, so it cannot tell that a site read through a tunnel is the one it saw read directly, and every call of the load names the tunnel, so main asks the row's
   * instance on it. `carrier`: how the calls that serve the site's content
   * ask the tunnel the route leaves by, when it is one: the row's requests are carried by main, which the host's own fetches to that tunnel's latch do not see. `step`: the report of a loading
   * step the caller has already listed, where `progress` is absent; the mount's lines are shown on it. Throws a `ResolutionError`.
   */
  mount: (scheme: string, name: string, partition: string | undefined, signal: AbortSignal | undefined, progress: LoadProgress | undefined, scope?: string, route?: FetchRoute, via?: SchemeClaim, carrier?: CallCarrier, step?: StepReport) => Promise<MountedSite>
}

/** Whom a call is for, in the one spelling a metering key and a progress line may carry. */
const loadOf = (scheme: string, name: string): string => `load of ${scheme}://${name.toLowerCase().replace(/[^a-z0-9.-]/g, '-').slice(0, 253) || 'site'}`

/** What a call is made for: the profile space whose share it is counted in, the key the row is told of that space, the scope the shell stamped on the load, and the tunnel the load is made in. */
interface Load {
  readonly space: string
  readonly key: string
  readonly scope: string | undefined
  /** The route of the page's profile: every call of one load, the reads of its mount among them, is made on it. */
  readonly route: FetchRoute
  /** The origin of the page the load is for, when its partition names one: main stamps it with the generation of the site, so a Delete gives the next load another space. */
  readonly origin?: string
  /** The mount has no partition (the shell's own read, or a page's read that no space was named for): its key is new for it alone, so main hands no sender a space for it. */
  readonly unspaced?: true
}

/** The share of every load that has no profile space, and the one of the spellings asked for a request no page was stamped on. */
const NO_SPACE = ''
const SPELLINGS = '\nspellings'
/** Whether the profile space is one that many pages share, so that its calls are not "for this page". */
const sharedSpace = (space: string): boolean => space === NO_SPACE || space === SPELLINGS

export function createSchemeAnswerer ({ asker, claimOf, salt: given, served, budget: shared, paceOf }: SchemeAnswererDeps): SchemeAnswerer {
  const salt = given ?? randomBytes(32).toString('hex')
  const budget = shared ?? new BufferBudget()
  const turns = new CallTurns()
  const mountMs = (route: FetchRoute): number => callDeadlineMs(paceOf?.(route) ?? DIRECT_ROUTE, MOUNT_DEADLINE_MS, true)
  const readMs = (route: FetchRoute): number => callDeadlineMs(paceOf?.(route) ?? DIRECT_ROUTE, READ_DEADLINE_MS)

  const ask = async (claim: SchemeClaim, call: ProtocolCall, load: Load, party: string, deadlineMs: number, signal: AbortSignal | undefined, report?: StepReport, waitsAs?: SlotClaim): Promise<unknown> => {
    // A scheme held for one site's pages has no row for a load the shell did not put in a scope of it: nothing is asked.
    if (claim.onlyFrom !== undefined && load.scope === undefined) throw new OpensOnlyFrom(claim.scheme, claim.onlyFrom)
    // The deadline runs from now, not from the turn: a call that waits it out in the queue is never asked, and one that is asked is given what is left.
    const asked = Date.now()
    const expired = new AbortController()
    const timer = setTimeout(() => { expired.abort() }, deadlineMs)
    timer.unref()
    // A call that finds its turn free starts inside `run`, before `queued` is set, and has waited for nothing.
    let queued = false
    try {
      const turn = turns.run(claim.by.row, load.space, async ({ givesWay }) => {
        expired.signal.throwIfAborted()
        const left = queued ? deadlineMs - (Date.now() - asked) : deadlineMs
        // A read kept for later asks for less while a page of the space reads. The read's key at the site is the length it was made for, so what comes back is held and shared under that key, short as it is.
        const sent = givesWay && call.fn === 'read' && call.length > BEHIND_READ_BYTES ? { ...call, length: BEHIND_READ_BYTES } : call
        return await asker.ask({ row: claim.by.row, scheme: claim.scheme, call: sent, onBehalfOf: party, partition: load.key, ...(load.origin === undefined || call.fn !== 'mount' ? {} : { origin: load.origin }), ...(load.unspaced === true && call.fn === 'mount' ? { unspaced: true as const } : {}), deadlineMs: Math.max(1, left), ...(load.scope === undefined ? {} : { scope: load.scope }), ...(load.route === 'direct' ? {} : { route: load.route }), ...(report === undefined ? {} : { report }) }, signal)
      }, signal === undefined ? expired.signal : AbortSignal.any([signal, expired.signal]), waitsAs)
      queued = true
      return await turn
    } catch (error) {
      if (error instanceof ProtocolCallFailed) {
        switch (error.code) {
          case 'denied': {
            const refusal = claim.onlyFrom === undefined ? new NoIntegrationNow(claim.scheme) : new OpensOnlyFrom(claim.scheme, claim.onlyFrom)
            throw call.fn === 'read' ? new MountEnded(refusal) : refusal
          }
          case 'invalid': throw fault(`${nameOf(claim)} answered a call in a way the browser refuses`)
          case 'timeout': throw unavailable(`${nameOf(claim)} did not answer in time`)
          default: throw unavailable(`${nameOf(claim)} could not answer (${error.code})`)
        }
      }
      if (error instanceof RowBusy) throw unavailable(`${nameOf(claim)} is answering as many calls ${sharedSpace(load.space) ? '' : 'for this page '}as it can`)
      if (expired.signal.aborted && signal?.aborted !== true) throw unavailable(`${nameOf(claim)} did not answer in time`)
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  const canonicalFor = async (claim: SchemeClaim, written: string, load: Load, signal: AbortSignal | undefined): Promise<string> => {
    // Main refuses a call whose name is not in the shape a row is asked about, and a host that sent one would be taken for broken: an address like that is no address.
    if (!PROTOCOL_WRITTEN_NAME.test(written)) throw new ResolutionError('invalid-name', clipMessage(`${claim.scheme}://${written.slice(0, 80)} is not an address ${nameOf(claim)} can be asked about`))
    const answer = canonicalOf(await ask(claim, { fn: 'canonical', name: written }, load, loadOf(claim.scheme, written), CANONICAL_DEADLINE_MS, signal))
    if ('refusal' in answer) throw new ResolutionError('invalid-name', clipMessage(`${nameOf(claim)} refused ${claim.scheme}://${written.slice(0, 80)}`), false, answer.refusal)
    return answer.name
  }

  const problemOf = (claim: SchemeClaim, answer: Extract<MountAnswer, { problem: unknown }>, name: string): ResolutionError => {
    const where = `${claim.scheme}://${name}`
    switch (answer.problem) {
      case 'not-found': return new ResolutionError('not-found', clipMessage(`${nameOf(claim)} has nothing at ${where}`), false, answer.detail)
      case 'unavailable': return unavailable(`${nameOf(claim)} cannot load ${where} right now`, answer.detail)
      case 'unsupported': return new ResolutionError('unsupported', clipMessage(`${nameOf(claim)} does not load ${where}`), false, answer.detail)
      case 'refused': return new ResolutionError('unsupported', clipMessage(`${nameOf(claim)} refused to load ${where}`), false, answer.detail)
      // The source's own bytes failed their check: it is the source that is at fault, as for any block that fails its hash.
      case 'unverifiable': return new ResolutionError('unverifiable', clipMessage(`${nameOf(claim)} read bytes of ${where} that fail their check`), true, answer.detail)
    }
  }

  return {
    async canonical (scheme, written, signal, scope, partition, via, route = 'direct') {
      const claim = via ?? claimOf(scheme)
      if (claim === undefined) throw new NoIntegrationNow(scheme)
      // A name that is asked only to find its spelling keeps nothing: it is counted in its page's space, and told a key no other call has.
      return await canonicalFor(claim, written, { space: partition === undefined ? SPELLINGS : partitionStoreKey(salt, partition), key: randomBytes(32).toString('base64url'), scope, route }, signal)
    },
    async mount (scheme, name, partition, signal, progress, scope, route = 'direct', via, carrier, step) {
      const claim = via ?? claimOf(scheme)
      if (claim === undefined) throw new NoIntegrationNow(scheme)
      // A mount with no partition keeps nothing: a key that is new every time lets the row file nothing under one it has seen. Two reads have none: the shell's own read of a site whose entry holds nothing it may serve, and a page's read of another site that no space was named for; main hands the row a throwaway space for either, and no sender is told of it.
      const key = partition === undefined ? randomBytes(32).toString('base64url') : partitionStoreKey(salt, partitionOnRoute(route, partition))
      // A code read's partition already names its generation (`code:<principal>#<generation>`); a page's is its origin, which main stamps.
      const origin = pageOriginOf(partition)
      const load: Load = { space: partition === undefined ? NO_SPACE : key, key, scope, route, ...(origin === undefined ? {} : { origin }), ...(partition === undefined ? { unspaced: true as const } : {}) }
      if (!PROTOCOL_CANONICAL_NAME.test(name)) throw new ResolutionError('invalid-name', clipMessage(`${scheme}://${name.slice(0, 80)} is not an address ${nameOf(claim)} can be asked about`))
      const party = loadOf(scheme, name)
      const checking = openStep(progress, { stage: 'name', by: stepNameOf(claim), label: 'Checking the address' })
      try {
        const canonical = await canonicalFor(claim, name, load, signal)
        if (canonical !== name) throw new ResolutionError('invalid-name', clipMessage(`${scheme}://${name} is not the spelling ${nameOf(claim)} gives this address, which is ${scheme}://${canonical}`))
        checking?.done(name)
      } catch (error) {
        checking?.failed(error instanceof Error ? error.message : 'could not be checked')
        throw error
      }
      const loading = openStep(progress, { stage: 'content', by: stepNameOf(claim), label: 'Loading the content' })
      try {
        const mounted = async (): Promise<unknown> => await askedWhileArriving({ call: async (report) => await ask(claim, { fn: 'mount', name, partition: key }, load, party, mountMs(route), signal, report), callMs: mountMs(route), signal, report: loading?.report ?? step })
        const answer = mountOf(carrier === undefined ? await mounted() : await carrier(mounted))
        if ('problem' in answer) throw problemOf(claim, answer, name)
        // The mount a read names is the row's, and the row ends the mounts of a space the browser retires (a Delete of the site, a Clear), while this site stays cached here for a later load of the same address.
        // A read main refuses for a mount it no longer holds is one of a space the browser retired: the mount is made again once, under the space main hands the load now, and the read is asked again, if the row says the same content (`identity`) at the same `version`: the page's files come from one version.
        let held = answer.mountId
        let remaking: Promise<void> | undefined
        const remake = async (gone: string): Promise<void> => {
          if (held !== gone) return
          remaking ??= (async () => {
            const again = mountOf(carrier === undefined ? await ask(claim, { fn: 'mount', name, partition: key }, load, party, mountMs(route), signal) : await carrier(async () => await ask(claim, { fn: 'mount', name, partition: key }, load, party, mountMs(route), signal)))
            if ('problem' in again) throw problemOf(claim, again, name)
            if (again.identity !== answer.identity || again.version !== answer.version) throw unavailable(`${nameOf(claim)} reads another content at ${claim.scheme}://${name} than it did`)
            held = again.mountId
          })().finally(() => { remaking = undefined })
          await remaking
        }
        const site = createProtocolSite(answer, {
          row: claim.by.row,
          served,
          budget,
          partition,
          ...(signal === undefined ? {} : { signal }),
          read: async (call: ProtocolRead, readSignal, readReport, waits) => {
            const read = async (): Promise<unknown> => await askedWhileArriving({ call: async (report) => await ask(claim, { fn: 'read', mountId: held, ...call }, load, party, readMs(route), readSignal, report, waits), callMs: readMs(route), signal: readSignal, report: readReport ?? NO_STEP, limitMs: mountCeilingMs(load.route !== 'direct') })
            const carried = async (): Promise<unknown> => carrier === undefined ? await read() : await carrier(read)
            const used = held
            try {
              return await carried()
            } catch (error) {
              if (!(error instanceof MountEnded)) throw error
              await remake(used)
              try {
                return await carried()
              } catch (again) {
                throw again instanceof MountEnded ? again.refusal : again
              }
            }
          }
        })
        loading?.done(CHECK_WORDS.unchecked.words)
        return site
      } catch (error) {
        loading?.failed(error instanceof Error ? error.message : 'could not be loaded')
        throw error
      }
    }
  }
}

// Announcing a folder a site keeps, and naming it. The order of the checks is the point, because an announce cannot be taken back: there must be a
// way for visitors to reach this computer (the router's port, or a relay), the folder and the key must be the caller's own, the check before
// publishing must pass, the person must have said yes, the port is opened only then, and only then is the node asked to announce. A step that says no ends the call with nothing announced, and so does a failure anywhere before the last. A verdict
// reaches the caller as the function's value, never as an error that varies by reason (the errors contract); what the caller may not ask is
// `invalid`, as for a folder it never imported.

import type { AnsweredByMode } from '../../standards/agent-modes.js'
import { canonicalCid } from '../../protocols/ipfs/names.js'
import { KEY_LABEL } from '../../protocols/verifier-host/keep-protocol.js'
import { NO_WAY_WORDS, PAUSED_WORDS, lacksWords } from '../../protocols/verifier-host/keep-words.js'
import { punchFailureOf, reachOf } from '../../protocols/ipfs-node/reach.js'
import type { NodeReach, Reach } from '../../protocols/ipfs-node/reach.js'
import type { IpfsKey, IpfsProvided, IpfsPageOp, IpfsPublished } from '../../protocols/verifier-host/keep-protocol.js'
import type { PinReading } from './pin-port.js'
import type { PreviewOpener } from '../preview/preview-ports.js'
import type { GateContext, PublishVerdict } from '../publish-scan/gate.js'
import type { FindingKind } from '../publish-scan/types.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { VerifierRequests } from '../verifier/verifier-requests.js'
import type { AnnounceStats, VerdictKind } from './stats.js'
import { keepAfterAnnounce, pinsOf, releaseAfterWithdraw } from './pin-after-announce.js'
import type { PinningSide } from './pin-after-announce.js'
import { lifetimeAsked } from './name-lifetime.js'
import { createNameKeeping } from './name-keeping.js'
import type { NameKeeping } from './name-keeping.js'
import { sendBack } from './reach-source.js'
import type { ReachSource } from './reach-source.js'
import { createReachWatch } from './reach-watch.js'
import { failedWith, outcomeOf, refused, stop, stopped } from './stops.js'
import { ASK_BEFORE_ANNOUNCE, NOT_NOW, PUBLISH, yesSheet } from './yes-sheet.js'
import { YesBook } from './yes-book.js'

/** What the announcer says of a call it stopped because visitors have no way to reach this computer, and of one it stopped because the person switched announcing off: the words a page reads under `unavailable` (`../standards/page-words.ts`). */
export { NO_WAY_WORDS, PAUSED_WORDS }
/** How long the preview a sheet's link opens may take to open. */
const PREVIEW_MS = 15_000
/** The most paths a verdict names, and the longest path: what the standard declares. */
export const MAX_VERDICT_PATHS = 100
export const MAX_VERDICT_PATH = 1024
/** The most sites `published` lists. */
export const MAX_LISTED_SITES = 256
/** How long `published` waits for the pinning service before it says it could not be read. */
const PIN_READ_MS = 8000
/** How long the node may take to say where a folder it announced can be fetched from, once the announce is done. */
const ORIGINS_MS = 10_000

/** Whom a call serves and what it has: the caller, the origin whose route the reads follow and the sheet names, the tab the sheet is drawn in, and the time and end of interest the call has. */
export interface AnnounceCall {
  readonly caller: string
  readonly origin: string | undefined
  readonly sender: number | undefined
  readonly ms: number
  readonly signal: AbortSignal
}

/** Why a folder was not announced, as the caller is told: the check's verdict, or the person's answer to the sheet. */
export type NotAnnounced =
  | { readonly verdict: 'exclude', readonly paths: readonly string[] }
  | { readonly verdict: 'ask-agent', readonly kinds: readonly FindingKind[] }
  | { readonly verdict: 'dismissed' }
  | { readonly verdict: 'declined' }
  | { readonly verdict: 'unscanned', readonly reason: string }

export type Announced =
  | NotAnnounced
  | { readonly verdict: 'ok', readonly blocks: number, readonly bytes: number }

export type Named =
  | NotAnnounced
  | { readonly verdict: 'ok', readonly name: string, readonly sequence: number, readonly peers: number, readonly put?: 'done' | 'pending' }

export interface PublishedSite {
  readonly cid: string
  /** Where the folder is held. Only this computer so far, which is reachable while its node runs. */
  readonly held: 'this-computer'
  /** `pending`: this computer announces it and no peer has taken the record yet. */
  readonly announced: 'no' | 'pending' | 'yes'
  /** The names whose newest record points at it. */
  readonly names: readonly string[]
  /** What the pinning service the person chose holds of it, as the browser read it; `none` when no service is set, when this caller never announced the folder, or when it was never asked. */
  readonly pin: PinReading
}

export type PublishedList = {
  /** `set`: the person named a relay and announcing is on. */
  readonly relay: 'none' | 'set'
  /** Whether the node can be reached by peers now. */
  readonly reachable: boolean
  readonly sites: readonly PublishedSite[]
} & Reach

export interface AnnouncerDeps {
  readonly verifier: Pick<VerifierRequests, 'verifierIpfsPins' | 'verifierIpfsPublish'>
  /** The check before publishing (`../publish-scan/`). */
  readonly check: (caller: string, cid: string, context: GateContext) => Promise<PublishVerdict>
  /** Puts the sheet to the person in the tab `sender` names; `onLink` is what its link does. An abort answers as a way out. */
  readonly ask: (sender: number | undefined, spec: QuestionSpec, signal: AbortSignal, onLink?: () => void) => Promise<QuestionResult>
  /** Opens the sealed preview of a folder; without it the sheet has no link. */
  readonly previews?: PreviewOpener | undefined
  /** Whether the person has named a relay the node publishes through. */
  readonly relaySet: () => boolean
  /** Whether the router may be asked for a port: the other way for visitors to reach this computer. Off when absent. */
  readonly portOpens?: () => boolean
  /** Called once the person's yes is in and before the node is asked to announce: opens the port, and resolves once the node has been asked to start with it. A failure never fails the call. */
  readonly onYes?: () => Promise<void>
  /** Where the router stands and whether the node settled; without it `published` reads as a computer no router was asked about. */
  readonly reach?: ReachSource
  /** Waits `ms`; the default is a timer that never keeps the process alive. */
  readonly sleep?: (ms: number) => Promise<void>
  /** Whether the person keeps published sites announced. Off, nothing is announced, named or listed as announced, and nothing the node keeps is forgotten. On when absent. */
  readonly announcing?: () => boolean
  /** Called after a call that changed what the node announces or names (an announce, a withdrawal, a key made, a name published), so the one that holds the node can ask it what it keeps. Never fails a call. */
  readonly onChange?: () => void
  readonly stats: AnnounceStats
  /** Whether the sheet is asked; `ASK_BEFORE_ANNOUNCE` unless a test turns it off. */
  readonly askBeforeAnnounce?: boolean
  /** Whether the person's mode answers the sheet with Publish, so it is not asked and nothing is kept of the answer. Asked only where the sheet would be drawn; absent, none is answered. */
  readonly answeredByMode?: AnsweredByMode
  /** How many times a partition of `caller` has been retired, as a Delete of the site does: a yes given before that is not one any more. Zero without it. */
  readonly retirementsOf?: (caller: string) => number
  /** The pinning service the person chose, if any: the sheet names it, an announce asks it to keep the folder and a withdrawal asks it to let go. */
  readonly pinning?: PinningSide | undefined
}

export interface Announcer extends NameKeeping {
  provide: (call: AnnounceCall, cid: string) => Promise<Announced>
  unprovide: (call: AnnounceCall, cid: string) => Promise<boolean>
  published: (call: AnnounceCall) => Promise<PublishedList>
  /**
   * The addresses this computer published for `call.caller`, to be told apart from one it did not: `ipns://` for each key it made and `ipfs://` for each folder it announced.
   * Not counted in the report: a name change that finds none shows its warning and goes on.
   */
  publishedAddresses: (call: AnnounceCall) => Promise<readonly string[]>
  keyCreate: (call: AnnounceCall, label: string) => Promise<{ readonly label: string, readonly name: string }>
  /** `lifetime` is the seconds the record stays valid, when the page named one: the node's default when it did not. */
  namePublish: (call: AnnounceCall, label: string, cid: string, lifetime?: number) => Promise<Named>
  /** The yes answers kept, for a test and for a Delete of a site. */
  readonly yes: YesBook
}

const kindOf = (verdict: PublishVerdict): VerdictKind => verdict.ok ? 'ok' : verdict.answer

function notAnnounced (verdict: Exclude<PublishVerdict, { ok: true }>): NotAnnounced {
  switch (verdict.answer) {
    case 'exclude': return { verdict: 'exclude', paths: verdict.exclude.filter((path) => path.length <= MAX_VERDICT_PATH).slice(0, MAX_VERDICT_PATHS) }
    case 'ask-agent': return { verdict: 'ask-agent', kinds: [...new Set(verdict.findings.map((finding) => finding.kind))] }
    case 'dismissed': return { verdict: 'dismissed' }
    case 'unscanned': return { verdict: 'unscanned', reason: verdict.reason }
  }
}

export function createAnnouncer (deps: AnnouncerDeps): Announcer {
  const { stats } = deps
  const yes = new YesBook()
  const askingNow = new Map<string, Promise<boolean>>()
  /** Read at each call, so a test can turn the sheet off between two. */
  const askBefore = (): boolean => deps.askBeforeAnnounce ?? ASK_BEFORE_ANNOUNCE
  const retired = (caller: string): number => deps.retirementsOf?.(caller) ?? 0
  const announcing = (): boolean => deps.announcing?.() ?? true

  /** Tells whoever holds the node that what it keeps may have changed; what that one does with it is its own, never a reason to fail the call. */
  function changed (): void {
    try {
      deps.onChange?.()
    } catch (error) {
      console.error('[ipfs-announce] telling the node\'s holder of a change failed:', error)
    }
  }

  /** Whether visitors have a way to reach this computer: a relay the person named, or the router's port. */
  const hasWay = (): boolean => deps.relaySet() || deps.portOpens?.() === true

  /** Throws `unavailable`, in words that name the switch, once the request is known to be well formed and before anything else is asked of anyone. Every call of a site that makes or uses a key or a name stops here when announcing is off. */
  function needSwitch (): void {
    if (!announcing()) stop('paused', 'unavailable', PAUSED_WORDS)
  }

  /** Throws `unavailable`, in words that name the missing way or the switch. Only an announce needs a way: the names a site puts and keeps (`name-keeping.ts`) and the keys it makes (`keyCreate`) are not held to one, since a node answers them before it has been started to publish and a put only dials out. */
  function needWay (): void {
    if (!hasWay()) stop('no-way', 'unavailable', NO_WAY_WORDS)
    needSwitch()
  }

  async function ofNode (call: AnnounceCall, publish: IpfsPageOp): Promise<IpfsPublished> {
    const reply = await deps.verifier.verifierIpfsPublish(call.caller, publish, call.ms, call.origin, call.signal, call.sender)
    return reply.ok ? reply.published : failedWith(reply.failure, reply.reason)
  }

  /** Whether `cid` is a root `call.caller` keeps in its own space. A node that cannot say is `unavailable`, never "not kept". */
  async function keeps (call: AnnounceCall, cid: string): Promise<boolean> {
    const reply = await deps.verifier.verifierIpfsPins(call.caller, call.ms, call.origin, call.signal, call.sender)
    return reply.ok ? reply.pins.some((pin) => pin.cid === cid) : failedWith(reply.failure, reply.reason)
  }

  async function keysOf (call: AnnounceCall): Promise<readonly IpfsKey[]> {
    const answer = await ofNode(call, { op: 'keys' })
    return answer.op === 'keys' ? answer.keys : failedWith('unavailable')
  }

  /**
   * What the node announces, or `idle` when it runs but was not started to publish: it is started that way by the person's first yes (`../verifier/publish-port.ts`), so
   * until then it announces nothing, which is an answer and no failure; its keys answer as on every start. A node that does not answer is still `unavailable`.
   */
  async function providedOrIdle (call: AnnounceCall): Promise<({ readonly provided: readonly IpfsProvided[] } & NodeReach) | 'idle'> {
    const reply = await deps.verifier.verifierIpfsPublish(call.caller, { op: 'provided' }, call.ms, call.origin, call.signal, call.sender)
    if (reply.ok) return reply.published.op === 'provided' ? reply.published : failedWith('unavailable')
    return reply.failure === 'unavailable' && reply.reason === lacksWords('provide') ? 'idle' : failedWith(reply.failure, reply.reason)
  }

  /** The roots the caller announces now, none from a node that was not started to announce: it has no routes for it and so announces nothing, which is no failure of a call that asks only whether one root is announced. */
  async function announcedRoots (call: AnnounceCall): Promise<readonly IpfsProvided[]> {
    const found = await providedOrIdle(call)
    return found === 'idle' ? [] : found.provided
  }

  /** The host of the pinning service set now, or undefined for none, and for one that cannot be read: the announce goes on without a copy. */
  async function serviceOf (): Promise<string | undefined> {
    try {
      return await deps.pinning?.name()
    } catch {
      return undefined
    }
  }

  /** Asks the person, once at a time for one caller and one folder (and one service). True only for Publish. */
  async function askPerson (call: AnnounceCall, cid: string, service: string | undefined): Promise<boolean> {
    const key = `${call.caller}\n${cid}\n${service ?? ''}`
    const running = askingNow.get(key)
    if (running !== undefined) return await running
    const asked = (async (): Promise<boolean> => {
      stats.sheetAnswer('asked')
      const onLink = deps.previews === undefined
        ? undefined
        : (): void => {
            void deps.previews?.({ caller: call.caller, cid, origin: call.origin, sender: call.sender, ms: PREVIEW_MS, signal: call.signal })
              .then((outcome) => { if (outcome.ok) stats.sheetAnswer('previewed') }, () => {})
          }
      const reply = await deps.ask(call.sender, yesSheet(cid, call.origin, service, { relay: deps.relaySet(), port: deps.portOpens?.() === true, punch: deps.reach?.punchable?.() === true }), call.signal, onLink).catch((): QuestionResult => ({ response: NOT_NOW, checkboxChecked: false }))
      // A call that ended while the sheet was up is not an answer.
      if (call.signal.aborted) return stopped()
      if (reply.clicked === true && reply.response === PUBLISH) {
        yes.remember(call.caller, cid, retired(call.caller), 'ipfs', service)
        stats.sheetAnswer('publish')
        return true
      }
      stats.sheetAnswer('not-now')
      return false
    })().finally(() => { askingNow.delete(key) })
    askingNow.set(key, asked)
    return await asked
  }

  /**
   * The person's yes for this caller and this folder: kept from before, switched off, or asked now. Publish anyway on the check's sheet is not it: that
   * sheet serves every network and does not say what an announce does (the relay, the pinning service, that it cannot be taken back). With a pinning
   * service set the yes must be one to a sheet that named it.
   */
  async function said (call: AnnounceCall, cid: string, service: string | undefined): Promise<boolean> {
    if (yes.has(call.caller, cid, retired(call.caller), 'ipfs', service)) {
      stats.sheetAnswer('remembered')
      return true
    }
    if (!askBefore()) {
      stats.sheetAnswer('switched-off')
      return true
    }
    // The mode's Publish is for this announce alone, as an unchecked "remember" would be: nothing goes in the book, so Manual asks about the same folder.
    if (deps.answeredByMode?.(call.caller, 'ipfs-publish') === true) return true
    return await askPerson(call, cid, service)
  }

  /** The check's verdict. A check that throws has not scanned the folder, which is the verdict `unscanned`, never a way past it. */
  async function checked (call: AnnounceCall, cid: string): Promise<PublishVerdict> {
    try {
      return await deps.check(call.caller, cid, { sender: call.sender, origin: call.origin, signal: call.signal })
    } catch {
      if (call.signal.aborted) return stopped()
      return { ok: false, answer: 'unscanned', reason: 'unavailable' }
    }
  }

  /** The check before publishing and then the person's yes: undefined when both say go ahead, else what the caller is told. `service` is the pinning service the sheet names. */
  async function permitted (call: AnnounceCall, cid: string, service?: string): Promise<NotAnnounced | undefined> {
    const verdict = await checked(call, cid)
    stats.verdict(kindOf(verdict))
    if (!verdict.ok) return notAnnounced(verdict)
    if (call.signal.aborted) return stopped()
    if (!await said(call, cid, service)) return { verdict: 'declined' }
    if (call.signal.aborted) return stopped()
    await opened()
    if (call.signal.aborted) return stopped()
    return undefined
  }

  /** The person said yes: the port is opened and the node started with it, so the announce that follows is made by a node that can be reached. */
  async function opened (): Promise<void> {
    try {
      await deps.onYes?.()
    } catch (error) {
      console.error('[ipfs-announce] opening the port after a yes failed:', error)
    }
  }

  /** Asks the node, outside any call, what it announces and whether it can be reached; undefined when it cannot say. */
  async function announcedNow (caller: string, origin: string | undefined): Promise<({ readonly provided: readonly IpfsProvided[] } & NodeReach) | undefined> {
    try {
      const reply = await deps.verifier.verifierIpfsPublish(caller, { op: 'provided' }, ORIGINS_MS, origin, AbortSignal.timeout(ORIGINS_MS), undefined)
      return reply.ok && reply.published.op === 'provided' ? reply.published : undefined
    } catch {
      return undefined
    }
  }

  /** Where the node says `cid` can be fetched from, for the service to ask the folder from; none when it does not say or cannot be asked. */
  async function originsOf (call: AnnounceCall, cid: string): Promise<readonly string[]> {
    return (await announcedNow(call.caller, call.origin))?.provided.find((item) => item.cid === cid)?.origins ?? []
  }

  /** Once the node has announced `cid`, asks the service the sheet named to keep it. Nothing waits for this and nothing it does fails the call that announced. */
  async function keepAtService (call: AnnounceCall, cid: string, service: string): Promise<void> {
    await keepAfterAnnounce(deps.pinning, service, cid, await originsOf(call, cid), undefined)
  }

  /** Who can open the sites, from the router, the node's answer and the person's settings. */
  function reachFrom (answer: NodeReach, asked: boolean): Reach {
    const source = deps.reach
    return reachOf({
      announcing: announcing(),
      tunnel: source?.tunnel() ?? false,
      relay: deps.relaySet(),
      mapping: source?.mapping() ?? { state: 'off' },
      reachable: answer.reachable,
      punch: answer.punch,
      // A computer nothing was asked of has nothing to wait for.
      settled: !asked || (source?.settled() ?? true)
    })
  }

  const nameKeeping = createNameKeeping({ ofNode, providedOrIdle, announcing, changed, stats })

  const watchReach = createReachWatch({
    hasWay: () => deps.reach !== undefined && hasWay(),
    settled: () => deps.reach?.settled() ?? true,
    port: () => deps.reach?.port(),
    reachNow: async (caller, origin) => await announcedNow(caller, origin),
    reading: (answer) => reachFrom(answer, true),
    record: (reading) => { stats.reached(reading) },
    fallBack: (cause) => sendBack(deps.reach, cause),
    listens: () => deps.reach?.via?.() === 'port',
    ask: deps.ask,
    ...(deps.sleep !== undefined && { sleep: deps.sleep })
  })

  return {
    yes,
    ...nameKeeping,

    async provide (call, raw) {
      try {
        const cid = canonicalCid(raw) ?? refused()
        needWay()
        if (!await keeps(call, cid)) return refused()
        const service = await serviceOf()
        const held = await permitted(call, cid, service)
        if (held !== undefined) {
          stats.announced(held.verdict)
          return held
        }
        const answer = await ofNode(call, { op: 'provide', cid })
        if (answer.op !== 'provide') return failedWith('unavailable')
        stats.announced('ok')
        changed()
        watchReach(call.caller, call.origin).catch((error: unknown) => { console.error('[ipfs-announce] looking at who can open the site failed:', error) })
        if (service !== undefined) keepAtService(call, cid, service).catch((error: unknown) => { console.error('[ipfs-announce] asking the pinning service to keep a folder failed:', error) })
        return { verdict: 'ok', blocks: answer.blocks, bytes: answer.bytes }
      } catch (error) {
        stats.announced(outcomeOf(error))
        throw error
      }
    },

    async unprovide (call, raw) {
      try {
        const cid = canonicalCid(raw) ?? refused()
        const reply = await deps.verifier.verifierIpfsPublish(call.caller, { op: 'unprovide', cid }, call.ms, call.origin, call.signal, call.sender)
        // Announcing it again later is a new question.
        yes.forget(call.caller, cid)
        if (reply.ok) {
          stats.withdrew('withdrawn')
          changed()
          // Only a folder this caller announced, never a content id a page made up: one site cannot make the service let go of another's. A folder another caller still keeps or announces stays.
          releaseAfterWithdraw(deps.pinning, cid, call, undefined).catch((error: unknown) => { console.error('[ipfs-announce] asking the pinning service to let a folder go failed:', error) })
          return true
        }
        if (reply.failure === 'not-found') {
          stats.withdrew('not-announced')
          return false
        }
        return failedWith(reply.failure)
      } catch (error) {
        stats.withdrew(outcomeOf(error))
        throw error
      }
    },

    async published (call) {
      try {
        const pins = await deps.verifier.verifierIpfsPins(call.caller, call.ms, call.origin, call.signal, call.sender)
        if (!pins.ok) return failedWith(pins.failure, pins.reason)
        const roots = pins.pins.map((pin) => pin.cid).slice(0, MAX_LISTED_SITES)
        // With no way to be reached, or with announcing switched off, the node announces nothing and has no routes to ask: every root is held here and that is all. So it is for a node not started to publish yet.
        const asked = hasWay() && announcing()
        const found = asked ? await providedOrIdle(call) : undefined
        const idle = found === 'idle'
        const announced: { readonly provided: readonly IpfsProvided[] } & NodeReach = found === undefined || idle ? { provided: [], reachable: false } : found
        const keys = found === undefined ? [] : await keysOf(call)
        // The service is asked only about folders this caller announced: a root it merely keeps would let it ask, one content id at a time, what the person's service holds.
        const announcedRoots = new Set(announced.provided.map((item) => item.cid))
        const held = await pinsOf(await serviceOf() === undefined ? undefined : deps.pinning, roots.filter((cid) => announcedRoots.has(cid)), AbortSignal.any([call.signal, AbortSignal.timeout(PIN_READ_MS)]))
        const sites = roots.map((cid): PublishedSite => {
          const entry = announced.provided.find((item) => item.cid === cid)
          return {
            cid,
            held: 'this-computer',
            announced: entry === undefined ? 'no' : entry.announced === null ? 'pending' : 'yes',
            names: keys.filter((key) => key.cid === cid).map((key) => key.name),
            pin: held.get(cid) ?? { state: 'none' }
          }
        })
        stats.listed(idle ? 'idle' : 'listed')
        const reach = reachFrom(announced, asked && !idle)
        // A node nothing was asked of says nothing of who can reach it: the report keeps the last reading of one that was.
        if (!idle) stats.reached(reach)
        const cause = punchFailureOf(announced.punch)
        if (cause !== undefined) sendBack(deps.reach, cause)
        return { relay: deps.relaySet() && announcing() ? 'set' : 'none', reachable: announced.reachable, ...reach, sites }
      } catch (error) {
        stats.listed(outcomeOf(error))
        throw error
      }
    },

    async publishedAddresses (call) {
      const keys = await keysOf(call)
      const pins = await deps.verifier.verifierIpfsPins(call.caller, call.ms, call.origin, call.signal, call.sender)
      const roots = pins.ok ? pins.pins.map((pin) => pin.cid).slice(0, MAX_LISTED_SITES) : []
      const announced = hasWay() && roots.length > 0 ? (await announcedRoots(call)).filter((item) => roots.includes(item.cid)) : []
      return [...keys.map((key) => `ipns://${key.name}`), ...announced.map((item) => `ipfs://${item.cid}`)]
    },

    async keyCreate (call, label) {
      try {
        if (!KEY_LABEL.test(label)) return refused()
        needSwitch()
        const answer = await ofNode(call, { op: 'key-create', label })
        if (answer.op !== 'key-create') return failedWith('unavailable')
        stats.keyed('made')
        changed()
        return { label: answer.label, name: answer.name }
      } catch (error) {
        stats.keyed(outcomeOf(error))
        throw error
      }
    },

    async namePublish (call, label, raw, lifetime) {
      try {
        if (!KEY_LABEL.test(label)) return refused()
        const cid = canonicalCid(raw) ?? refused()
        const lifetimeSeconds = lifetimeAsked(lifetime)
        if (lifetimeSeconds === 'invalid') return refused()
        needSwitch()
        // Only the caller's own key, and only a folder in its own space: anything else is as unknown as one never made or imported.
        if (!(await keysOf(call)).some((key) => key.label === label)) return refused()
        if (!await keeps(call, cid)) return refused()
        // A name for a folder not announced yet is the first word of it on the network: it goes through the same check and the same yes, and so needs a way to be reached.
        if (!(await announcedRoots(call)).some((item) => item.cid === cid)) {
          if (!hasWay()) stop('no-way', 'unavailable', NO_WAY_WORDS)
          const held = await permitted(call, cid)
          if (held !== undefined) {
            stats.named(held.verdict)
            return held
          }
        }
        if (call.signal.aborted) return stopped()
        const answer = await ofNode(call, { op: 'name-publish', label, cid, ...(lifetimeSeconds !== undefined && { lifetimeSeconds }) })
        if (answer.op !== 'name-publish') return failedWith('unavailable')
        stats.named('ok')
        changed()
        return { verdict: 'ok', name: answer.name, sequence: answer.sequence, peers: answer.peers, ...(answer.put !== undefined && { put: answer.put }) }
      } catch (error) {
        stats.named(outcomeOf(error))
        throw error
      }
    }
  }
}

// Decides when the IPFS node listens for peers and the router is asked to forward that port. It runs in the node's page: the router is asked through the page's `router` (a `tcp.router`
// grant the person made when adding the package), the node is started again through the page's lifecycle, and the options it returns are the ones the page starts the node with. A published site is dialled at this computer's own
// address, so the node needs a way in from the internet, and that is something the person agrees to by saying yes to publishing, never before:
//
//   - The port is handed to a node start (`options`) only while the person has Open a port on, announcing is on, and either something is held (the
//     node reports folders or names it keeps) or a yes was given a moment ago, before the node knows it keeps anything.
//   - The router is asked for exactly that port while it is handed over (`reconcile`), and told to remove it the moment it is not, and on quit.
//   - The router is asked first. A node started with the port mapped listens on it; one started after the router said it maps none punches a hole
//     instead, from a second port it dials from (`punch-port.ts`), and listens on nothing. A yes waits for the router's answer before it starts the node,
//     and a node that already runs the other way is started again when the answer comes later.
//   - A node that follows a tunnel listens and punches nowhere: `PortMapper` answers `off` and the node's arguments drop both (`publishPlanOf`).
//   - A node that punches and says punching cannot work here (`punchFailed`) is started again to listen on the port, as one that cannot punch is, so a
//     port the person forwards by hand still serves. That is remembered for the run: the node is never sent back to punching, and never started again
//     more than once for it.
//   - An announce that needs the port asks the router again before it goes on (`recheck`), so a grant the person took back is read at that ask, as the contract says, and one given back is read too. A router that refused
//     (`denied`) is a port nobody asked for: no node is started for the yes, and a start the node makes meanwhile is handed none.
//
// The port is chosen once per profile and kept, so a router the person forwards by hand keeps pointing at it. Beside it a second port is chosen for each
// publishing session, held while it lasts and let go when it stops (`punch-port.ts`): the one port the node may dial from, so a visitor who dials it back
// meets it through the router. It is handed over in the same options and under the same conditions as the first, and nothing listens on it.
// Durable: the mapper, the node, the store and the clock come in.

import { publishPortOptions, punchModeOptions, punchPortOptions } from '../../../protocols/ipfs-node/protocol.js'
import { SETTLE_MS } from '../../../protocols/ipfs-node/reach.js'
import type { MappingState, PunchFailure } from '../../../protocols/ipfs-node/reach.js'
import type { PunchPort } from './punch-port.js'

/** What the machine asks of the person's router: the page's `router` member of the host behind a small state of its own. */
export interface PortMapper {
  /** Asks the router for `port` and resolves with what it said; rejects when the grant does not cover it. */
  readonly open: (port: number) => Promise<MappingState>
  /** Tells the router to let go of the port. Never rejects. */
  readonly close: () => Promise<void>
  /** Asks the router again for `port` and resolves with what it said, with no `searching` between: a grant still held answers as it stands, one taken back rejects as `denied`. Absent, the router is not asked again. */
  readonly check?: (port: number) => Promise<MappingState>
  /** Whether the router's last word was that no grant covers the port, until an ask is answered. Absent, never. */
  readonly denied?: () => boolean
  /** Where the router stands: `off` while nothing is asked. */
  readonly state: () => MappingState
  /** Calls the listener at each change of the router's answer; the returned function stops it. */
  readonly onChange: (listener: () => void) => () => void
}

/** The longest a yes waits for the router's answer before the node is started: a search ends by itself within twelve seconds, so this only guards a router that never reports. */
export const ANSWER_WAIT_MS = 15_000
/** How long a yes keeps the port open while the node does not yet report anything it keeps: the time to finish the announce it was said for. */
export const YES_GRACE_MS = 10 * 60_000
/** The range a port is chosen from: the private range, which no service is assigned. */
const FIRST_PORT = 49_152
const PORTS = 16_000

/** The node, as far as this needs it: the page's own controller of the node it runs. */
export interface PublishedNode {
  /** Stops the node and starts it again with the options of the moment. */
  readonly restart: () => Promise<unknown>
  /** Starts the node when it is not running. */
  readonly ensure: () => Promise<unknown>
  /** What decides its arguments changed: a held node starts again, one that is not stops. */
  readonly recycle: () => void
  readonly state: () => { readonly state: string }
}

/** Where the port chosen for this profile is kept. Absent in a private session, which chooses a new one each run. */
export interface PortStore {
  readonly read: () => number | undefined
  readonly write: (port: number) => void
}

export interface PublishPortDeps {
  /** The person's switch for opening a port. */
  readonly openPort: () => boolean
  /** Whether the person keeps published sites announced. */
  readonly announcing: () => boolean
  /** Whether the node holds something it announces or names: the page's own word (`told.ts`). */
  readonly held: () => boolean
  readonly mapper: PortMapper
  readonly node: PublishedNode
  readonly store?: PortStore | undefined
  /** The port the node dials from while it publishes; absent, none is chosen and the node dials from the system's ports alone. */
  readonly punch?: PunchPort | undefined
  /** Whether the pinned build can punch a hole: the manifest names `punch`. Without it the node is always started to listen. True when absent. */
  readonly canPunch?: () => boolean
  /** Whether the node follows a tunnel, which neither listens nor punches. False when absent. */
  readonly tunnel?: () => boolean
  /** How long after a node starts its reach is counted as settled; `SETTLE_MS`. */
  readonly settleMs?: () => number
  readonly random?: () => number
  readonly now?: () => number
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly clearTimer?: (timer: unknown) => void
  readonly log?: (line: string) => void
}

export interface PublishPort {
  /** What a node start is given for the port: the option when the port is wanted now, else nothing. Read at each start. */
  readonly options: () => Readonly<Record<string, string>>
  /** The port the node was or would be handed to dial from, or none: held from the start of publishing until it stops. */
  readonly punchPort: () => number | undefined
  /** How the node was last started to be reached, for the report: `port` listens on the port the router was asked for, `punch` punches a hole, `none` has no way (nothing wanted, or a tunnel). */
  readonly via: () => 'port' | 'punch' | 'none'
  /** Why the node was sent back from punching to listening in this run, or none: the first word of the node that did it. For the report. */
  readonly fellBack: () => PunchFailure | 'none'
  /**
   * The node said punching a hole cannot work here. A node that was started to punch is started again to listen on the port, once, and true says it is
   * on its way; a word of a node that was not punching, or that was already sent back, changes nothing and is false. A node that is off is not started,
   * and its next start listens.
   */
  readonly punchFailed: (cause: PunchFailure) => boolean
  /** Asks the router for the port as it is wanted now and waits for its answer, up to a search's time, so the options read next are the ones that answer asks for. Never rejects. */
  readonly settle: () => Promise<void>
  /** The person said yes to publishing: the router is asked for the port and the node is started with it, when it is wanted. Resolves once the node has been asked to start. Never rejects. */
  readonly yes: () => Promise<void>
  /**
   * An announce that needs the router's port is about to go on: the router is asked again for the port already asked for, so a grant the person took back is read now (`denied`) and one given back is read too. A mapped port
   * is answered as it stands and the router is asked nothing new. In a run that asked nothing yet this is the first ask a yes makes. The yes of the same announce asks nothing more of the router this answered. A refusal in a run that asked nothing yet
   * leaves no grace behind. Nothing is asked while the choice or announcing is off. Never rejects.
   */
  readonly recheck: () => Promise<void>
  /** Whether the router's last word was that the person took the grant back: no port is a way to be reached until an ask is answered. */
  readonly denied: () => boolean
  /** The switch, the announcing setting or what is held changed: the router is asked for the port, or told to let go, as it is now wanted. The node is not started again: whoever changed the setting does that. Never rejects. */
  readonly changed: () => void
  /** Where the router stands. */
  readonly mapping: () => MappingState
  /** The port the node listens on, or will once it is started again, or none: what a person forwards by hand. */
  readonly port: () => number | undefined
  /** Whether this browser punches a hole when the router maps no port: the pinned build can, and no tunnel is followed. */
  readonly punchable: () => boolean
  /** Whether the node has run long enough for its peers' answers to count. */
  readonly settled: () => boolean
  /** Removes the mapping and stops asking. Never rejects. */
  readonly stop: () => Promise<void>
}

const validPort = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65_535

export function createPublishPort (deps: PublishPortDeps): PublishPort {
  const now = deps.now ?? Date.now
  const log = deps.log ?? (() => {})
  const setTimer = deps.setTimer ?? ((callback: () => void, ms: number) => { const timer = setTimeout(callback, ms); timer.unref(); return timer })
  const clearTimer = deps.clearTimer ?? ((timer: unknown) => { clearTimeout(timer as ReturnType<typeof setTimeout>) })
  let yesUntil = 0
  let timer: unknown
  /** The port the node was last started with, or none; what `options` handed over. */
  let applied: number | undefined
  let chosen: number | undefined
  /** The port the router was last asked for and has not been told to let go of. */
  let asked: number | undefined
  /** When the node was last given its options, which is when it starts. */
  let startedAt: number | undefined
  /** Whether this session found no port to dial from, and said so. */
  let punchLost = false
  /** The port the router said it maps none for, in this publishing session: what the node is started to punch for. Kept while the router is asked again. */
  let unmapped: number | undefined
  /** Whether the node was last started to punch. */
  let appliedPunch = false
  /** The first word of the node that said punching cannot work, in this run: a hole is not punched again after one, whatever the router then says, and no other word starts the node again. */
  let failed: PunchFailure | undefined
  /** Whether the node was told to start again to listen and has not read its options yet: what its peers will say of it until then is not about the new start. */
  let restarting = false
  /** The router's answer to the ask in hand, and what stops listening to it. */
  let pending: Promise<unknown> | undefined
  let unsubscribe: (() => void) | undefined
  /** Whether `recheck` has just asked the router and had an answer that was not a refusal: the yes of the same announce asks nothing more, so one announce is one search of a router that maps nothing. */
  let justChecked = false

  function port (): number {
    if (chosen !== undefined) return chosen
    const kept = deps.store?.read()
    chosen = validPort(kept) ? kept : FIRST_PORT + Math.floor((deps.random ?? Math.random)() * PORTS)
    if (chosen !== kept) {
      try {
        deps.store?.write(chosen)
      } catch {
        log('[ipfs-publish-port] the port chosen is not kept')
      }
    }
    return chosen
  }

  /** The port wanted now, or none: a person who did not say yes opens nothing. */
  function wanted (): number | undefined {
    if (!deps.openPort() || !deps.announcing()) return undefined
    return deps.held() || now() < yesUntil ? port() : undefined
  }

  /** Whether a node started for `open` is started to punch: the router said it maps none, the build can punch and no node has said it cannot work here. */
  const punches = (open: number): boolean => unmapped === open && failed === undefined && (deps.canPunch?.() ?? true) && deps.tunnel?.() !== true

  /** The router said what it did: a node that runs the other way than the answer asks is started again, and one that is off is left to start as it will. */
  function answered (): void {
    const state = deps.mapper.state()
    if (asked === undefined) return
    if (state.state === 'none' || state.state === 'not-public') unmapped = asked
    else if (state.state === 'mapped') unmapped = undefined
    else return
    if (!restarting && applied !== undefined && punches(applied) !== appliedPunch && deps.node.state().state !== 'off') deps.node.recycle()
  }

  /** Asks the router for `open` unless that is already under way or done: a search is not cut short by a second ask for the same port. */
  function ask (open: number): void {
    unsubscribe ??= deps.mapper.onChange(answered)
    const state = deps.mapper.state()
    if (asked === open && (state.state === 'searching' || (state.state === 'mapped' && state.port === open))) return
    asked = open
    pending = deps.mapper.open(open).catch(() => {})
  }

  /**
   * The person said yes, or an announce that needs the port begins: the port is wanted for the grace period, the router is asked for it, and what nothing came of ends by itself. The port, or none when it is not wanted.
   * `checked`: the router was asked for this port a moment ago, by the announce's own `recheck`, and said what it said: it is not asked a second time.
   */
  function begin (checked = false): number | undefined {
    yesUntil = now() + YES_GRACE_MS
    const open = wanted()
    if (open === undefined) return undefined
    if (!(checked && asked === open)) ask(open)
    if (timer !== undefined) clearTimer(timer)
    timer = setTimer(() => { reconcile(true) }, YES_GRACE_MS + 1)
    return open
  }

  /** Whether the router's last word was that no grant covers the port. */
  const denied = (): boolean => deps.mapper.denied?.() === true

  /** Waits for the router's answer to the ask in hand, unless it is in, but not longer than a search takes. An earlier `none` is not that answer after a refusal: the ask in hand is the one that says whether the grant is back. */
  async function waitForAnswer (open: number): Promise<void> {
    const state = deps.mapper.state()
    if ((unmapped === open && !denied()) || (state.state === 'mapped' && state.port === open) || pending === undefined) return
    let timer: unknown
    await Promise.race([pending, new Promise<void>((resolve) => { timer = setTimer(resolve, ANSWER_WAIT_MS) })])
    clearTimer(timer)
  }

  function release (): void {
    asked = undefined
    justChecked = false
    unmapped = undefined
    appliedPunch = false
    restarting = false
    letGoPunch()
    deps.mapper.close().catch(() => {})
  }

  /** The publishing session is over: the port to dial from goes with it. */
  function letGoPunch (): void {
    punchLost = false
    deps.punch?.release()
  }

  /** The port to dial from while `open` is the port listened on: held from the first start of a session, none when no port was free (said once per session). */
  function punchFor (open: number): number | undefined {
    if (deps.punch === undefined) return undefined
    const before = deps.punch.current()
    const port = deps.punch.hold([open])
    if (port === undefined && !punchLost) log('[ipfs-publish-port] no free port to dial from')
    else if (port !== undefined && port !== before) log('[ipfs-publish-port] a port to dial from is chosen')
    punchLost = port === undefined
    return port
  }

  /** Asks the router for the port as it is wanted now, or tells it to let go. `recycle`: the node is also started again when it runs with another port than the one wanted. */
  function reconcile (recycle: boolean): void {
    if (timer !== undefined) { clearTimer(timer); timer = undefined }
    const open = wanted()
    if (open === undefined) {
      release()
      // The node was started with a port: it is started again without one, or left to sleep when nothing holds it.
      if (recycle && applied !== undefined && deps.node.state().state !== 'off') deps.node.recycle()
      return
    }
    ask(open)
    if (recycle && applied !== open && deps.node.state().state !== 'off') deps.node.recycle()
    // A yes that nothing came of ends by itself, and with it the port.
    if (!deps.held() && yesUntil > now()) timer = setTimer(() => { reconcile(true) }, yesUntil - now() + 1)
  }

  return {
    options: () => {
      applied = wanted()
      startedAt = now()
      restarting = false
      // A node that starts with the port is one the router must be forwarding it to. A router that was asked for this port and answers `off` is one that is not asked (the browser follows a tunnel
      // for this page, or the grant is not held): the node then has no port to listen on or dial from. So is a router whose last word was that the grant went, even while the ask a start makes is under way and reads
      // `searching`: the start does not wait for an answer a refused grant has already given.
      if (applied !== undefined && (denied() || (asked === applied && deps.mapper.state().state === 'off'))) applied = undefined
      if (applied === undefined) {
        appliedPunch = false
        letGoPunch()
        return publishPortOptions(applied)
      }
      ask(applied)
      appliedPunch = punches(applied)
      return { ...publishPortOptions(applied), ...punchPortOptions(punchFor(applied)), ...punchModeOptions(appliedPunch) }
    },

    punchPort: () => deps.punch?.current(),

    fellBack: () => failed ?? 'none',

    punchFailed: (cause) => {
      if (!appliedPunch || applied === undefined || failed !== undefined) return false
      failed = cause
      log(`[ipfs-publish-port] punching cannot work (${cause}): the node listens on its port instead`)
      if (deps.node.state().state === 'off') return false
      restarting = true
      deps.node.recycle()
      return true
    },

    via: () => applied === undefined || deps.tunnel?.() === true ? 'none' : appliedPunch ? 'punch' : 'port',

    settle: async () => {
      try {
        const open = wanted()
        if (open === undefined) return
        ask(open)
        await waitForAnswer(open)
      } catch (error) {
        log(`[ipfs-publish-port] asking the router failed: ${error instanceof Error ? error.message : 'unknown'}`)
      }
    },

    yes: async () => {
      try {
        if (!deps.openPort() || !deps.announcing()) return
        // The router is asked while the node starts: its first answer about being reached comes about ten seconds in, and asks again every minute.
        const checked = justChecked
        justChecked = false
        const open = begin(checked)
        if (open === undefined) return
        // The node is started once the router has said what it did, so it is started the way that answer asks.
        await waitForAnswer(open)
        // A grant the person took back leaves the node no port: nothing is started for it.
        if (denied()) return
        if (applied === open && appliedPunch === punches(open) && deps.node.state().state !== 'off') await deps.node.ensure()
        else await deps.node.restart()
      } catch (error) {
        log(`[ipfs-publish-port] opening the port failed: ${error instanceof Error ? error.message : 'unknown'}`)
      }
    },

    recheck: async () => {
      justChecked = false
      try {
        if (!deps.openPort() || !deps.announcing()) return
        if (asked === undefined) {
          // Nothing was asked in this run: the first ask a yes would make is made now, and its answer is waited for as the yes waits for it.
          const open = begin()
          if (open === undefined) return
          await waitForAnswer(open)
          if (!denied()) {
            justChecked = true
            return
          }
          // A refusal leaves no yes behind: the call ends and no node is started for it, so the grace this ask opened ends too, and a grant given back is asked for again by the next announce.
          yesUntil = 0
          if (!deps.held()) reconcile(false)
          return
        }
        // The port already asked for is asked for again, whatever the router said before: a held grant answers as it stands and a grant taken back is refused.
        if (deps.mapper.check === undefined) return
        await deps.mapper.check(asked)
        justChecked = !denied()
      } catch (error) {
        log(`[ipfs-publish-port] asking the router again failed: ${error instanceof Error ? error.message : 'unknown'}`)
      }
    },

    denied,

    changed: () => {
      try {
        reconcile(false)
      } catch (error) {
        log(`[ipfs-publish-port] changing the port failed: ${error instanceof Error ? error.message : 'unknown'}`)
      }
    },

    mapping: () => deps.mapper.state(),
    punchable: () => (deps.canPunch?.() ?? true) && deps.tunnel?.() !== true && failed === undefined,
    port: () => applied ?? wanted(),
    settled: () => {
      if (restarting) return false
      const settle = deps.settleMs?.() ?? SETTLE_MS
      return settle === 0 || (startedAt !== undefined && now() - startedAt >= settle)
    },

    stop: async () => {
      if (timer !== undefined) { clearTimer(timer); timer = undefined }
      yesUntil = 0
      asked = undefined
      justChecked = false
      unmapped = undefined
      appliedPunch = false
      restarting = false
      letGoPunch()
      await deps.mapper.close().catch(() => {})
    }
  }
}

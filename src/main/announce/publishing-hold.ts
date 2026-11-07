// Keeps the IPFS node running while something is published from it, because a site announced from this computer is reachable only while the node
// runs and its names lapse unless the node renews them. Whether anything is published is read from the node's own answer (`ask`), never from a
// page's call, which is only the occasion to ask. The record beside the profile says the node held something last time, so that the browser starts
// the node at launch to find out; it never holds anything by itself. Durable: the record, the node, the question and the switch come in.

import type { IpfsPublishing } from '../../protocols/verifier-host/keep-protocol.js'
import type { PublishingRecord } from './publishing-record.js'

/** How long the browser is left alone after launch before a node nobody asked for is started. */
export const RESUME_DELAY_MS = 15_000
/** How long the node is given to say what it keeps. */
const ASK_MS = 10_000

/** The node, as far as this needs it. */
export interface HeldNode {
  /** Keeps the node running although nothing reads from it, or lets it sleep again. Starts nothing. */
  readonly hold: (on: boolean) => void
  /** Starts the node if it is not running. */
  readonly ensure: () => Promise<unknown>
  /** Whether it is running and has found its peers: asking a node that is not would start it. */
  readonly ready: () => boolean
  /** Called whenever the node's state may have changed; returns the unsubscribe. */
  readonly onChange: (listener: () => void) => () => void
}

export interface PublishingHoldDeps {
  /** Where the held state is kept for the next run. Absent in a private session, which holds nothing and keeps nothing. */
  readonly record?: PublishingRecord
  /** What the node says of its publishing, or undefined when it cannot say. Never starts the node. */
  readonly ask: (deadlineMs: number) => Promise<IpfsPublishing | undefined>
  readonly node: HeldNode
  /** Starts what the node's answer travels through, and waits until it can carry it: at launch nothing else has, and `ask` is undefined while it is not running. Called once, by `resume`, after the node is started; a refresh never calls it. */
  readonly awaken?: () => Promise<void>
  /** Whether the person keeps published sites announced. */
  readonly switchOn: () => boolean
  /** Whether the person has set a relay: with none the node announces nothing and there is nothing to hold it for. */
  readonly relaySet: () => boolean
  /** Where the secret that seals the node's keys is kept, as the host knows it. */
  readonly keyStorage: () => 'unused' | 'kept' | 'session'
  readonly log: (line: string) => void
  /** Waits `ms`; the default is a timer that never keeps the process alive. */
  readonly sleep?: (ms: number) => Promise<void>
}

/** What a report says of keeping published sites reachable: counts and fixed words, never a content id, a key or a name. */
export interface KeepingReading {
  /** The person's switch. */
  readonly announcing: 'on' | 'off'
  readonly keyStorage: 'unused' | 'kept' | 'session'
  /** How the node said it keeps its keys the last time it answered. */
  readonly nodeKeys: 'sealed' | 'memory' | 'locked' | 'unknown'
  /** Whether a key an earlier version left unsealed was still there when it last answered. */
  readonly plainLeft: boolean
  /** Whether the node is held running for what it publishes. */
  readonly held: boolean
  readonly roots: number
  readonly names: number
  readonly republishes: { readonly ok: number, readonly 'no-peer': number, readonly failed: number, readonly skipped: number }
  /** `blocked`: a file this build cannot use is where the record is kept, and nothing is written over it. */
  readonly record: 'ok' | 'blocked'
}

export interface PublishingHold {
  /** At the start of the browser: when the record says the node held something and announcing is on, starts the node after a quiet time, holds it and asks it. Never rejects. */
  resume: () => Promise<void>
  /** Asks the node what it keeps and holds it, or lets it sleep, accordingly. A node that cannot answer changes nothing. Never rejects. */
  refresh: () => Promise<void>
  /** The switch or the relay changed: holds the node as the record says and the settings now allow, or releases it. Starts nothing; the node's restart is the caller's. */
  settingsChanged: () => void
  /** Cached data was cleared: the node's store, and with it every announce and name it kept, is gone, so the node is released and what it last said is forgotten. Starts nothing. */
  forgotten: () => void
  /** Whether the node is held now. */
  held: () => boolean
  /** The last answer of the node, restated as counts and fixed words, without asking it. */
  reading: () => KeepingReading
}

const KEY_MODES: ReadonlySet<unknown> = new Set(['sealed', 'memory', 'locked'])

/** A count the node states, or zero for anything that is not a whole non-negative number a counter can hold. */
const count = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0

const NONE: KeepingReading['republishes'] = { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }

/** The answer, restated field by field: only the fixed words and the counts of a node's answer reach a report. */
function restated (answer: unknown): Pick<KeepingReading, 'nodeKeys' | 'plainLeft' | 'roots' | 'names' | 'republishes'> {
  const said = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>
  const again = (typeof said['republishes'] === 'object' && said['republishes'] !== null ? said['republishes'] : {}) as Record<string, unknown>
  return {
    nodeKeys: KEY_MODES.has(said['keys']) ? said['keys'] as 'sealed' | 'memory' | 'locked' : 'unknown',
    plainLeft: said['plainLeft'] === true,
    roots: count(said['roots']),
    names: count(said['names']),
    republishes: { ok: count(again['ok']), 'no-peer': count(again['no-peer']), failed: count(again['failed']), skipped: count(again['skipped']) }
  }
}

const sleepFor = async (ms: number): Promise<void> => await new Promise<void>((resolve) => { setTimeout(resolve, ms).unref() })

export function createPublishingHold (deps: PublishingHoldDeps): PublishingHold {
  const { record, node } = deps
  let held = false
  let last: ReturnType<typeof restated> | undefined
  let watching = false
  let wasReady = false
  let running: Promise<void> | undefined
  let again = false
  let recordWarned = false

  /** Announcing can happen: the person keeps sites announced and a relay is set. */
  const possible = (): boolean => deps.switchOn() && deps.relaySet()
  const blocked = (): boolean => record?.read().blocked === true

  function setHeld (value: boolean): void {
    if (held !== value) deps.log(`[ipfs-announce] hold: ${value ? 'held' : 'released'}`)
    held = value
    node.hold(value)
  }

  function remember (value: boolean): void {
    if (record === undefined || record.read().held === value) return
    if (!record.write(value) && !recordWarned) {
      recordWarned = true
      deps.log('[ipfs-announce] hold: record-not-kept')
    }
  }

  async function once (): Promise<void> {
    if (record === undefined || !possible()) { setHeld(false); return }
    // Asking a node that is not running starts it, which a question about what it keeps must not do.
    if (!node.ready()) return
    let said: IpfsPublishing | undefined
    try {
      said = await deps.ask(ASK_MS)
    } catch {
      return
    }
    if (said === undefined) return
    last = restated(said)
    const keeps = last.roots + last.names > 0
    setHeld(keeps)
    remember(keeps)
  }

  async function refresh (): Promise<void> {
    if (running !== undefined) {
      again = true
      return await running
    }
    running = (async () => {
      do {
        again = false
        await once()
      } while (again)
    })().catch(() => {}).finally(() => { running = undefined })
    return await running
  }

  /** The node became ready: what it keeps is asked then, whatever started it. */
  function watch (): void {
    if (watching) return
    watching = true
    node.onChange(() => {
      const ready = node.ready()
      const became = ready && !wasReady
      wasReady = ready
      if (became) refresh().catch(() => {})
    })
  }

  return {
    async resume () {
      if (record === undefined) return
      watch()
      wasReady = node.ready()
      if (!possible() || !record.read().held) return
      setHeld(true)
      await (deps.sleep ?? sleepFor)(RESUME_DELAY_MS)
      // The person may have changed their mind during the quiet time.
      if (!possible()) { setHeld(false); return }
      try {
        await node.ensure()
      } catch {
        return
      }
      // A host that cannot start leaves the question unanswered, and the node held as the record says.
      await deps.awaken?.().catch(() => {})
      await refresh()
    },

    refresh,

    settingsChanged () {
      setHeld(record !== undefined && possible() && record.read().held)
    },

    forgotten () {
      last = undefined
      setHeld(false)
      remember(false)
    },

    held: () => held,

    reading: () => ({
      announcing: deps.switchOn() ? 'on' : 'off',
      keyStorage: deps.keyStorage(),
      ...(last ?? { nodeKeys: 'unknown' as const, plainLeft: false, roots: 0, names: 0, republishes: NONE }),
      held,
      record: blocked() ? 'blocked' : 'ok'
    })
  }
}

// The browser's side of the person's pinning service: core's `PinningService` port filled by asking PINNING_0_1, which the package's pinning integration answers over its own network with the token sealed in
// its own secrets. What only the browser can tell stays here: which folders another site still keeps or announces before one is let go of, and the counts the report states. A call that fails is a service
// that could not be asked, told as a word and never as a throw, and no word carries the service's text. Every answer that tells whether a service is set (a name, a request that found none, a view) is told on to `standing`, which the report reads.
import type { KeptByOthers, KeepOutcome, PinReading, PinState, PinningService, ReleaseOutcome } from '../../../../main/announce/pin-port.js'
import type { FailureKind } from '../../pinning/pin-wire.js'
import type { ConnectInput, PinningSetup, SetupAnswer } from '../../pinning/pinning-setup.js'
import type { PinningView } from '../../pinning/pinning-connection.js'
import type { PinningStats } from './pinning-stats.js'

/** Asks one function of PINNING_0_1; rejects with the error the router makes when no integration answers. */
export type AskPinning = (fn: string, args: readonly unknown[], signal?: AbortSignal) => Promise<unknown>

/** The most folders one call names, as the code's shape allows. */
const MOST_CIDS = 256
export const UNREADABLE_WORDS = 'the pinning service could not be read'
const NOT_ASKED = 'the pinning service could not be asked'

const NOT_SET: PinningView = { set: false, persistent: false }
const STATES: readonly PinState[] = ['none', 'queued', 'pinning', 'pinned', 'failed', 'unknown']

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The kind a failed ask is told as: the router's own `timeout` stays one, anything else is a service that could not be reached. */
function failureOf (error: unknown): FailureKind {
  return isRecord(error) && error['code'] === 'timeout' ? 'timeout' : 'network'
}

function readingOf (value: unknown): { readonly cid: string, readonly reading: PinReading } | undefined {
  if (!isRecord(value) || typeof value['cid'] !== 'string') return undefined
  const state = STATES.find((each) => each === value['state'])
  if (state === undefined) return undefined
  return { cid: value['cid'], reading: typeof value['reason'] === 'string' ? { state, reason: value['reason'] } : { state } }
}

export interface PinningClient {
  readonly service: PinningService
  readonly setup: PinningSetup
  /** Asks the integration whether a service is set and tells `standing` what it answered; an ask that fails leaves what `standing` last held. Never rejects. */
  readonly refresh: () => Promise<void>
}

export function createPinningClient ({ ask, stats, standing }: { readonly ask: AskPinning, readonly stats: PinningStats, readonly standing: (set: boolean) => void }): PinningClient {
  const name = async (signal?: AbortSignal): Promise<string | undefined> => {
    try {
      const host = await ask('name', [], signal)
      const named = typeof host === 'string' && host !== '' ? host : undefined
      standing(named !== undefined)
      return named
    } catch {
      return undefined
    }
  }

  /** The folders of `wanted` that `others` says another caller keeps or announces; undefined when it could not tell. */
  async function sparedBy (wanted: ReadonlySet<string>, others: KeptByOthers | undefined): Promise<ReadonlySet<string> | undefined> {
    if (others === undefined || wanted.size === 0) return new Set()
    try {
      const held = await others([...wanted])
      return held === undefined ? undefined : new Set([...held].filter((cid) => wanted.has(cid)))
    } catch {
      return undefined
    }
  }

  async function releaseMany (cids: readonly string[], signal: AbortSignal | undefined, others: KeptByOthers | undefined): Promise<ReleaseOutcome> {
    const wanted = new Set(cids)
    const outcome = await (async (): Promise<ReleaseOutcome> => {
      // The question of other sites is asked only once a service is set.
      if (await name(signal) === undefined) return 'no-service'
      const spared = await sparedBy(wanted, others)
      if (spared === undefined) return 'unchecked'
      const free = [...wanted].filter((cid) => !spared.has(cid))
      if (spared.size > 0) stats.keptForAnother(spared.size)
      if (free.length === 0 && spared.size > 0) return 'kept-for-another'
      try {
        let released = false
        for (let from = 0; from < free.length || from === 0; from += MOST_CIDS) {
          const answer = await ask('release', [free.slice(from, from + MOST_CIDS)], signal)
          if (answer === 'released') released = true
          else if (answer !== 'nothing-held') return answer as ReleaseOutcome
        }
        return released ? 'released' : 'nothing-held'
      } catch (error) {
        return failureOf(error)
      }
    })()
    // Folders left for another were counted as they were told, by number.
    if (outcome !== 'kept-for-another') stats.released(outcome)
    return outcome
  }

  const service: PinningService = {
    name,

    async keep (cid, origins, signal) {
      let outcome: KeepOutcome
      try {
        outcome = await ask('keep', [cid, [...origins]], signal) as KeepOutcome
      } catch (error) {
        outcome = failureOf(error)
      }
      // A request that went to a service says one is set, and one that found none says it is not; a request that failed says nothing of it.
      if (outcome === 'no-service') standing(false)
      else if (outcome === 'asked' || outcome === 'already-held' || outcome === 'different-content') standing(true)
      stats.kept(outcome)
      return outcome
    },

    release: async (cid, signal, others) => await releaseMany([cid], signal, others),
    releaseMany: async (cids, signal, others) => await releaseMany(cids, signal, others),

    async states (cids, signal) {
      const out = new Map<string, PinReading>()
      for (let from = 0; from < cids.length; from += MOST_CIDS) {
        const batch = cids.slice(from, from + MOST_CIDS)
        try {
          const answer = await ask('states', [batch], signal)
          for (const item of Array.isArray(answer) ? answer : []) {
            const read = readingOf(item)
            if (read !== undefined) out.set(read.cid, read.reading)
          }
        } catch {
          for (const cid of batch) out.set(cid, { state: 'unknown', reason: UNREADABLE_WORDS })
        }
      }
      const whole = new Map(cids.map((cid): [string, PinReading] => [cid, out.get(cid) ?? { state: 'unknown' }]))
      for (const reading of whole.values()) stats.checked(reading.state)
      return whole
    }
  }

  const unasked = (outcome: FailureKind): SetupAnswer => ({ ok: false, outcome, field: 'service', reason: NOT_ASKED })
  const answered = (answer: unknown): SetupAnswer | undefined => {
    if (!isRecord(answer) || typeof answer['ok'] !== 'boolean' || typeof answer['outcome'] !== 'string') return undefined
    return answer as unknown as SetupAnswer
  }
  async function settled (run: () => Promise<unknown>): Promise<SetupAnswer> {
    let answer: SetupAnswer
    try {
      answer = answered(await run()) ?? unasked('shape')
    } catch (error) {
      answer = unasked(failureOf(error))
    }
    if (answer.ok) standing(answer.view.set)
    return answer
  }

  const setup: PinningSetup = {
    view: async () => {
      try {
        const view = await ask('view', [])
        return isRecord(view) && typeof view['set'] === 'boolean' ? view as unknown as PinningView : NOT_SET
      } catch {
        return NOT_SET
      }
    },
    connect: async (input: ConnectInput, signal) => await settled(async () => await ask('connect', [{ url: input.url, gateway: input.gateway, token: input.token }], signal)),
    forget: async () => await settled(async () => await ask('forget', []))
  }
  const refresh = async (): Promise<void> => {
    try {
      const view = await ask('view', [])
      if (isRecord(view) && typeof view['set'] === 'boolean') standing(view['set'])
    } catch { /* the integration could not be asked: what was held stays */ }
  }
  return { service, setup, refresh }
}

// How the calls of codes and the plans ended, as counts for a bug report: by code and by how the call ended, and by how the plan ended. They are kept in the
// agent's own session, so they survive a restart, and they hold no argument, result or word of the agent.
import type { CallOutcome } from './results.js'
import { TOOL_CODES } from './uses.js'

export const CALL_OUTCOMES: readonly CallOutcome[] = ['ok', 'invalid', 'denied', 'failed', 'declined']
/** `allowed`: the person pressed Go ahead; `declined`: Not now, or the agent was stopped; `failed`: the plan was not put to the person. */
export const PLAN_OUTCOMES = ['allowed', 'declined', 'failed'] as const
export type PlanOutcome = typeof PLAN_OUTCOMES[number]

export type CallCounts = Readonly<Record<CallOutcome, number>>

export interface CodeCounts {
  readonly calls: Readonly<Record<string, CallCounts>>
  readonly plans: Readonly<Record<PlanOutcome, number>>
}

const none = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>

const perCode = (each: (code: string) => CallCounts): Record<string, CallCounts> => Object.fromEntries(TOOL_CODES.map((code) => [code, each(code)]))

export const NO_CODE_COUNTS: CodeCounts = { calls: perCode(() => none(CALL_OUTCOMES)), plans: none(PLAN_OUTCOMES) }

const countOf = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0

function recordOf (value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** The counts a stored value states: only the codes and outcomes that are known, each a whole number. */
export function readCounts (value: unknown): CodeCounts {
  const calls = recordOf(recordOf(value)['calls'])
  const plans = recordOf(recordOf(value)['plans'])
  return {
    calls: perCode((code) => Object.fromEntries(CALL_OUTCOMES.map((outcome) => [outcome, countOf(recordOf(calls[code])[outcome])])) as Record<CallOutcome, number>),
    plans: Object.fromEntries(PLAN_OUTCOMES.map((outcome) => [outcome, countOf(plans[outcome])])) as Record<PlanOutcome, number>
  }
}

export interface CountStorage {
  load: () => Promise<unknown>
  save: (counts: CodeCounts) => Promise<void>
}

export interface CodeCounter {
  /** A call of a function of `code` ended; a code the agent has no tool for is not counted. */
  readonly call: (code: string, outcome: CallOutcome) => void
  readonly plan: (outcome: PlanOutcome) => void
  readonly usage: () => CodeCounts
  /** Called after each count; returns the way to stop. */
  readonly onChange: (listener: () => void) => () => void
  /** Resolves once every count so far is kept. */
  readonly kept: () => Promise<void>
}

export async function openCodeCounter (storage: CountStorage): Promise<CodeCounter> {
  let counts = readCounts(await storage.load().catch(() => undefined))
  let writing: Promise<void> = Promise.resolve()
  const listeners = new Set<() => void>()
  const changed = (): void => {
    const snapshot = counts
    writing = writing.then(async () => { await storage.save(snapshot) }).catch((error: unknown) => { console.error('[orivon-agent]', error) })
    for (const listener of listeners) listener()
  }
  return {
    call: (code, outcome) => {
      const held = counts.calls[code]
      if (held === undefined) return
      counts = { ...counts, calls: { ...counts.calls, [code]: { ...held, [outcome]: held[outcome] + 1 } } }
      changed()
    },
    plan: (outcome) => {
      counts = { ...counts, plans: { ...counts.plans, [outcome]: counts.plans[outcome] + 1 } }
      changed()
    },
    usage: () => counts,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    kept: async () => { await writing }
  }
}

export const COUNT_DATABASE = 'orivon-agent-codes'
const STORE = 'counts'
const KEY = 'counts'

function settled<T> (request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => { resolve(request.result) }
    request.onerror = () => { reject(request.error ?? new Error('the request failed')) }
  })
}

/** Counts kept in a small IndexedDB of the session the page runs in. */
export function idbCountStorage (factory: IDBFactory = indexedDB): CountStorage {
  const opened = (async (): Promise<IDBDatabase> => {
    const request = factory.open(COUNT_DATABASE, 1)
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: 'key' }) }
    return await settled(request)
  })()
  return {
    load: async () => ((await settled((await opened).transaction(STORE, 'readonly').objectStore(STORE).get(KEY))) as { value?: unknown } | undefined)?.value,
    save: async (counts) => { await settled((await opened).transaction(STORE, 'readwrite').objectStore(STORE).put({ key: KEY, value: counts })) }
  }
}

// How a Crypto of the wallet answers `page` of `CRYPTO_RULES_0_2`: one call answers one step, and the browser does it and calls again. The Crypto keeps nothing between the calls, so a
// request is answered by running its program from the start each time against the answers already given (`state`), and stopping at the first step that has none. A program must therefore
// be deterministic: it asks everything that can differ (the browser's answers, a read the host makes) through `Steps`.
//
// The wire, as the browser and this file read it:
// - `event` is plain-wire JSON of `{ kind: 'request', method, args, origin, holds, test? }`, `{ kind: 'done', value }`, `{ kind: 'failed', code, words? }`, `{ kind: 'tick' }` or
//   `{ kind: 'watch', told }`. `test` names the network the payments of a test build run on, and is never there in a browser a person has. `holds` is `[code, group]` rows. A `call` never asks a question: a grant the page lacks ends it `failed` with `denied`.
// - `done` carries: for `ask` the rows held after it, for `call` the function's result, for `revoke` whether a row was taken, for `keys` a list (see `KeyAsk` below) and for `pay` the receipt.
// - `value` of `answer` is plain-wire of the result; `error` is JSON `{ code, message, data? }`; `rows` is JSON `[{ code, group }]`; `target` is JSON `{ code, fn, args }` with `args` the
//   plain-wire list of arguments; `state` of an `answer` or `events` step is plain-wire of what the page is told now, merged over what the browser holds as told.
// - A `keys` step names a role as its path (`site:payment`): the browser answers `[{ role, path, publicKey, format? }]` for the keys of the address the site was given, leaving out a
//   role the wallet cannot fill. Another key of the site is named by its path, worked out from the first one's: the browser answers it, with the role `named`, only when it is the one
//   another address list of the person's gives this site.
import type { PlainValue } from '../../../wallet/crypto.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'

/** The longest event, state or value the rules allow: under the bytes one call may carry (`USE_LIMITS.callPayloadBytes`), and over a full Ethereum block. */
export const MAX_PAGE_TEXT = 1_000_000

export interface KeyAsk { readonly scheme: string, readonly path: string }

export type Row = readonly [code: string, group: string]

export interface PageStep {
  readonly do: 'answer' | 'fail' | 'ask' | 'call' | 'revoke' | 'keys' | 'pay' | 'events'
  readonly state?: string
  readonly value?: string
  readonly error?: string
  readonly rows?: string
  readonly also?: readonly { readonly label: string, readonly address: string }[]
  readonly target?: string
  readonly keys?: readonly KeyAsk[]
}

export interface PageError {
  readonly code: number | string
  readonly message: string
  readonly data?: string
}

/** What the program throws to end with an error the page reads. */
export class PageFailure extends Error {
  constructor (readonly error: PageError) {
    super(error.message)
    this.name = 'PageFailure'
  }
}

/** A step the browser could not do, with the code of its refusal and, for the closed words a provider may pass on, those words. */
export class StepFailed extends Error {
  constructor (readonly code: string, words?: string) {
    super(words ?? code)
    this.name = 'StepFailed'
  }
}

export const isStepFailed = (error: unknown): error is StepFailed => error instanceof StepFailed

export interface Steps {
  holds: (code: string, group: string) => boolean
  /** Asks the person for the rows; rejects when declined. Whether all are held is read with `holds` afterwards. */
  ask: (rows: readonly Row[], also?: PageStep['also']) => Promise<void>
  call: (code: string, fn: string, args: readonly unknown[]) => Promise<PlainValue>
  revoke: (rows: readonly Row[]) => Promise<boolean>
  keys: (asks: readonly KeyAsk[]) => Promise<PlainValue>
  pay: (order: PlainValue) => Promise<PlainValue>
  /** A read the host makes itself, kept so that a later call of the same request reads the same answer. */
  read: (effect: () => Promise<PlainValue>) => Promise<PlainValue>
}

export interface PageRequest {
  readonly kind: 'request'
  readonly method: string
  readonly args: readonly PlainValue[]
  readonly origin: string
  readonly holds: readonly Row[]
  /** The network the payments of a test build run on. */
  readonly test?: string
}

export type PageStart = PageRequest | { readonly kind: 'watch', readonly told: PlainValue } | { readonly kind: 'tick' }

export type Ending =
  | { readonly do: 'answer', readonly value?: unknown, readonly told?: PlainValue }
  | { readonly do: 'events', readonly value: PlainValue, readonly told: PlainValue }

type Entry = { readonly ok: true, readonly value: PlainValue } | { readonly ok: false, readonly code: string, readonly words?: string }

export type Program = (steps: Steps, start: PageStart) => Promise<Ending>
/** What an error the program did not turn into an ending is to the page. */
export type Refusal = (error: unknown) => PageError

const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array) ? value as Record<string, unknown> : undefined

const isRow = (value: unknown): value is Row => Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'string'

function startOf (value: unknown): PageStart | undefined {
  const fields = record(value)
  if (fields === undefined) return undefined
  if (fields['kind'] === 'tick') return { kind: 'tick' }
  if (fields['kind'] === 'watch') return { kind: 'watch', told: (fields['told'] ?? null) as PlainValue }
  const { method, args, origin, holds, test } = fields
  if (fields['kind'] !== 'request' || typeof method !== 'string' || !Array.isArray(args) || typeof origin !== 'string' || !Array.isArray(holds) || !holds.every(isRow)) return undefined
  return { kind: 'request', method, args: args as readonly PlainValue[], origin, holds: holds as readonly Row[], ...(typeof test === 'string' ? { test } : {}) }
}

function entryOf (event: Record<string, unknown>): Entry | undefined {
  if (event['kind'] === 'done') return { ok: true, value: (event['value'] ?? null) as PlainValue }
  const { code, words } = event
  if (event['kind'] !== 'failed' || typeof code !== 'string') return undefined
  return { ok: false, code, ...(typeof words === 'string' ? { words } : {}) }
}

const failed = (error: PageError): PageStep => ({ do: 'fail', error: JSON.stringify(error) })

/** Whether each text of a step is one the rules carry. What a page writes into its request is written out again inside the step, so a request within its own bound may still make one that is not. */
const fits = (step: PageStep): boolean => [step.state, step.value, step.error, step.rows, step.target].every((text) => text === undefined || text.length <= MAX_PAGE_TEXT)

const INTERNAL: PageError = { code: -32603, message: 'Internal error' }

/**
 * One call of `page`: the program run against what the browser answered so far. `refusal` is the coin's own words for a step the browser refused and for a thing that went wrong.
 * `internal` is what the page reads when this file cannot read what it was given.
 */
export async function runPage (event: string, state: string | null, program: Program, refusal: Refusal, internal: PageError = INTERNAL): Promise<PageStep> {
  const given = record(decodePlain(event, MAX_PAGE_TEXT))
  if (given === undefined) return failed(internal)
  let start: PageStart | undefined
  let log: Entry[] = []
  if (state === null) {
    start = startOf(given)
  } else {
    const kept = record(decodePlain(state, MAX_PAGE_TEXT))
    const entry = entryOf(given)
    start = startOf(kept?.['start'])
    if (entry === undefined || !Array.isArray(kept?.['log'])) return failed(internal)
    log = [...kept['log'] as unknown as Entry[], entry]
  }
  if (start === undefined) return failed(internal)

  const holds = new Set(start.kind === 'request' ? start.holds.map(([code, group]) => `${code}/${group}`) : [])
  let at = 0
  let stop: (step: PageStep) => void = () => {}
  const paused = new Promise<PageStep>((resolve) => { stop = resolve })
  // A step with no answer yet: the program is left waiting for ever, so no `catch` of its own can take the pause for a failure.
  const never = new Promise<never>(() => {})

  async function step (ask: () => PageStep): Promise<PlainValue> {
    const entry = log[at]
    at += 1
    if (entry === undefined) {
      const kept = encodePlain({ start, log }, MAX_PAGE_TEXT)
      stop(kept === null ? failed(internal) : { ...ask(), state: kept })
      return await never
    }
    if (entry.ok) return entry.value
    throw new StepFailed(entry.code, entry.words)
  }
  const rowsOf = (rows: readonly Row[]): string => JSON.stringify(rows.map(([code, group]) => ({ code, group })))

  const steps: Steps = {
    holds: (code, group) => holds.has(`${code}/${group}`),
    async ask (rows, also) {
      const held = await step(() => ({ do: 'ask', rows: rowsOf(rows), ...(also === undefined ? {} : { also }) }))
      if (!Array.isArray(held)) return
      holds.clear()
      for (const row of held) if (isRow(row)) holds.add(`${row[0]}/${row[1]}`)
    },
    call: async (code, fn, args) => await step(() => {
      const written = encodePlain(args, MAX_PAGE_TEXT)
      return written === null ? failed(internal) : { do: 'call', target: JSON.stringify({ code, fn, args: written }) }
    }),
    async revoke (rows) {
      const took = await step(() => ({ do: 'revoke', rows: rowsOf(rows) }))
      for (const [code, group] of rows) holds.delete(`${code}/${group}`)
      return took === true
    },
    keys: async (asks) => await step(() => ({ do: 'keys', keys: asks })),
    pay: async (order) => await step(() => {
      const written = encodePlain(order, MAX_PAGE_TEXT)
      return written === null ? failed(internal) : { do: 'pay', value: written }
    }),
    async read (effect) {
      const entry = log[at]
      if (entry === undefined) {
        try {
          log.push({ ok: true, value: await effect() })
        } catch (error) {
          log.push({ ok: false, code: typeof (error as { code?: unknown } | null)?.code === 'string' ? (error as { code: string }).code : 'internal' })
        }
      }
      return await step(() => failed(internal))
    }
  }

  const told = (value: PlainValue | undefined): { readonly state?: string } => {
    const written = value === undefined ? null : encodePlain(value, MAX_PAGE_TEXT)
    return written === null ? {} : { state: written }
  }

  const ran = program(steps, start).then(
    (ending): PageStep => {
      if (ending.do === 'events') {
        const events = encodePlain(ending.value, MAX_PAGE_TEXT)
        return events === null ? failed(internal) : { do: 'events', value: events, ...told(ending.told) }
      }
      if (ending.value === undefined) return { do: 'answer', ...told(ending.told) }
      const value = encodePlain(ending.value, MAX_PAGE_TEXT)
      return value === null ? failed(internal) : { do: 'answer', value, ...told(ending.told) }
    },
    (error: unknown): PageStep => failed(error instanceof PageFailure ? error.error : refusal(error))
  )
  const answer = await Promise.race([ran, paused])
  return fits(answer) ? answer : failed(internal)
}

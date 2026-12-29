// One request of a page door, or one look at what its page is owed: the Crypto's `page` answers a step, the browser does it as the page and calls again, until the Crypto answers or
// fails. The Crypto says what; the browser does it through the origin's own `CompatTools`, so a grant, a decline, a deadline and a confirmation sheet are the ones `orivon.use` has.
// A step that names a code neither the coin's nor the door's is not done and the Crypto is told so: the page caused the request, so it is never counted against the Crypto.
// Nothing runs once the page left or gave up, and bytes signed in the request and not yet sent are then told to the nonce ledger as never sent. A send is known by the bytes it is handed, never by a
// function's name: any function the reach tables do not call free, a function they do not list included, so a send is never taken for something else.
import { isOrivonErrorLike } from '../../broker/errors.js'
import type { CompatTools } from '../../broker/transport/control-ctx.js'
import type { StandardCode } from '../../contracts/index.js'
import type { PlainValue } from '../../wallet/crypto.js'
import { decodePlain, encodePlain } from '../../wallet/plain-wire.js'
import { NOT_YET_WORDS, pageInvalidWords, pageLimitWords } from '../standards/page-words.js'
import { OFFICIAL_FUNCTION_REACH } from '../integrations/reach-tables.js'
import { sendOutcomeOf } from './site-nonces.js'
import type { SiteNonces } from './site-nonces.js'

/** The most steps one request takes, and the longest event, state or value the rules allow. */
export const MAX_STEPS = 64
export const MAX_TEXT = 1_000_000
const MAX_ROWS = 64
const MAX_CODE = 96
const MAX_ALSO = 32
const MAX_MESSAGE = 512
const MAX_DATA = 262_144

export type Row = readonly [code: string, group: string]

export interface AlsoLine { readonly label: string, readonly address: string }

/** How a request or a wait ended. `gone`: the page left or gave up, and nothing more may be told to it. `broke`: the Crypto answered what no answer of `page` is. */
export type DoorOutcome =
  | { readonly do: 'answer', readonly value: PlainValue | undefined, readonly told: PlainValue | undefined }
  | { readonly do: 'events', readonly events: ReadonlyArray<{ readonly name: string, readonly value: PlainValue }>, readonly told: PlainValue | undefined }
  | { readonly do: 'fail', readonly code: number | string, readonly message: string, readonly data?: string }
  | { readonly do: 'gone' }
  | { readonly do: 'broke', readonly reason: string }
  | { readonly do: 'unanswered' }

export interface DoorStepEnv {
  /** One call of the Crypto's `page`, the coin and the door named by the caller. Rejects when it could not answer. */
  readonly page: (event: string, state: string | null) => Promise<unknown>
  readonly tools: CompatTools
  /** The codes a step may ask for and call: the Crypto's own and those its door names. */
  readonly codes: readonly StandardCode[]
  /** Told of a code a step named that is not among them. */
  readonly unnamed: (code: string) => void
  readonly gone: () => boolean
  /** Asks the person for the rows not held, one question at a time for a page. Rejects as `orivon.use` does. */
  readonly ask: (rows: readonly Row[], also: readonly AlsoLine[]) => Promise<void>
  /** The rows the page's origin holds now among those codes. */
  readonly held: () => readonly Row[]
  readonly revoke: (rows: readonly Row[]) => boolean
  /** The keys named, or undefined for a path no key of the code is under. */
  readonly keys: (asks: ReadonlyArray<{ readonly scheme: string, readonly path: string }>) => Promise<PlainValue | undefined>
  readonly pay: (order: PlainValue) => Promise<PlainValue>
  readonly nonces: Pick<SiteNonces, 'sent'>
}

const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array) ? value as Record<string, unknown> : undefined

function json (text: unknown): unknown {
  if (typeof text !== 'string') return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const bytesEqual = (left: Uint8Array, right: Uint8Array): boolean => left.length === right.length && left.every((byte, at) => byte === right[at])

/** The rows of an `ask` or a `revoke`. */
function rowsOf (text: unknown): Row[] | undefined {
  const rows = json(text)
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_ROWS) return undefined
  const read = rows.map((each): Row | undefined => {
    const { code, group } = record(each) ?? {}
    return typeof code === 'string' && code.length <= MAX_CODE && typeof group === 'string' && group.length <= 64 ? [code, group] : undefined
  })
  return read.every((row) => row !== undefined) ? read as Row[] : undefined
}

const PLAIN_LABEL = /^[^\p{Cc}\p{Cf}]{1,40}$/u
const PLAIN_ADDRESS = /^[A-Za-z0-9:_-]{1,128}$/

function alsoOf (value: unknown): AlsoLine[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_ALSO) return undefined
  const lines = value.map((each): AlsoLine | undefined => {
    const { label, address } = record(each) ?? {}
    return typeof label === 'string' && PLAIN_LABEL.test(label) && typeof address === 'string' && PLAIN_ADDRESS.test(address) ? { label, address } : undefined
  })
  return lines.every((line) => line !== undefined) ? lines as AlsoLine[] : undefined
}

/** A failure the page may read: the code and words the Crypto gave, within bounds. */
function failureOf (text: unknown): DoorOutcome {
  const { code, message, data } = record(json(text)) ?? {}
  if (!(Number.isSafeInteger(code) || (typeof code === 'string' && code.length <= 64)) || typeof message !== 'string' || message.length > MAX_MESSAGE || (data !== undefined && (typeof data !== 'string' || data.length > MAX_DATA))) {
    return { do: 'broke', reason: 'answered a failure that is not a code and words' }
  }
  return { do: 'fail', code: code as number | string, message, ...(data === undefined ? {} : { data }) }
}

/** The closed words of a refusal a Crypto may act on; any other message stays in the browser. */
function wordsOf (error: unknown): string | undefined {
  const message = (error as { message?: unknown } | null)?.message
  return pageLimitWords(error) ?? pageInvalidWords(error) ?? (message === NOT_YET_WORDS ? NOT_YET_WORDS : undefined)
}

/** The event that tells the Crypto how its step ended; a result longer than the rules carry is a refusal of `limit`. */
function eventOf (result: { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: string, readonly words?: string }): string {
  if (result.ok) {
    const text = encodePlain({ kind: 'done', value: (result.value ?? null) as PlainValue }, MAX_TEXT)
    if (text !== null) return text
    return JSON.stringify({ kind: 'failed', code: 'limit' })
  }
  return encodePlain({ kind: 'failed', code: result.code, ...(result.words === undefined ? {} : { words: result.words }) }, MAX_TEXT) ?? JSON.stringify({ kind: 'failed', code: 'internal' })
}

/** Bytes a call of this request answered, with the address the call named. */
interface Signed { readonly from: string | undefined, readonly raw: Uint8Array }

/** A refusal of the step itself, with the code of the browser. */
const codeOf = (error: unknown): string => isOrivonErrorLike(error) ? error.code : 'internal'

/**
 * `looks` is given for a look at what a page is owed, where the page asked for nothing: which functions are reads. Such a look may ask for no grant, no payment and no signature, and takes nothing back.
 */
export async function runDoor (env: DoorStepEnv, first: PlainValue, looks?: (code: StandardCode, fn: string) => boolean): Promise<DoorOutcome> {
  const { tools } = env
  // Transactions this request had signed and has not seen sent.
  const signed: Signed[] = []
  let event = encodePlain(first, MAX_TEXT)
  if (event === null) return { do: 'fail', code: -32602, message: 'The request is too large.' }
  let state: string | null = null

  /** Whether a step may name `code`; one it may not is told of. */
  const named = (code: string): boolean => {
    if (env.codes.includes(code)) return true
    env.unnamed(code)
    return false
  }

  /** Nothing more runs; what was signed and never handed to the network is told as such. */
  const left = (): DoorOutcome => {
    for (const { from, raw } of signed.splice(0)) env.nonces.sent(from, raw, 'not-sent')
    return { do: 'gone' }
  }

  async function call (target: unknown): Promise<{ readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: string, readonly words?: string } | undefined> {
    const { code, fn, args: text } = record(json(target)) ?? {}
    const args = typeof text === 'string' ? decodePlain(text, MAX_TEXT) : undefined
    if (typeof code !== 'string' || code.length > MAX_CODE || typeof fn !== 'string' || fn.length > 64 || !Array.isArray(args)) return undefined
    if (!named(code)) return { ok: false, code: 'denied' }
    if (looks?.(code, fn) === false) return undefined
    const [given] = args as unknown[]
    const sending = OFFICIAL_FUNCTION_REACH[`${code}.${fn}`] !== 'free' && given instanceof Uint8Array ? signed.find((each) => bytesEqual(each.raw, given)) : undefined
    const ended = (outcome: 'sent' | 'not-sent' | 'unknown'): void => {
      if (sending === undefined) return
      signed.splice(signed.indexOf(sending), 1)
      env.nonces.sent(sending.from, sending.raw, outcome)
    }
    try {
      const value = await tools.call(code, fn, args)
      ended(typeof value === 'string' ? 'sent' : 'unknown')
      const from = (record(given) ?? {})['from']
      // Only bytes the ledger holds a place for answer to what is told of them, so keeping any others costs nothing.
      if (value instanceof Uint8Array) signed.push({ from: typeof from === 'string' ? from : undefined, raw: value })
      return { ok: true, value }
    } catch (error) {
      ended(sendOutcomeOf(error))
      const words = wordsOf(error)
      return { ok: false, code: codeOf(error), ...(words === undefined ? {} : { words }) }
    }
  }

  const attempt = async (effect: () => Promise<unknown>): Promise<string> => {
    try {
      return eventOf({ ok: true, value: await effect() })
    } catch (error) {
      return eventOf({ ok: false, code: codeOf(error) })
    }
  }

  for (let count = 0; count < MAX_STEPS; count += 1) {
    if (env.gone()) return left()
    let step: Record<string, unknown> | undefined
    try {
      step = record(await env.page(event, state))
    } catch {
      return env.gone() ? left() : { do: 'unanswered' }
    }
    // The page may have left while the Crypto thought: no step of its answer is taken.
    if (env.gone()) return left()
    if (step === undefined) return { do: 'broke', reason: 'answered no step' }
    const told = typeof step['state'] === 'string' ? step['state'] : undefined
    switch (step['do']) {
      case 'answer': {
        const value = typeof step['value'] === 'string' ? decodePlain(step['value'], MAX_TEXT) : undefined
        if (step['value'] !== undefined && value === undefined) return { do: 'broke', reason: 'answered a value that is not plain data' }
        return { do: 'answer', value, told: told === undefined ? undefined : decodePlain(told, MAX_TEXT) }
      }
      case 'events': {
        const list = typeof step['value'] === 'string' ? decodePlain(step['value'], MAX_TEXT) : undefined
        if (!Array.isArray(list) || !list.every((each) => typeof record(each)?.['name'] === 'string')) return { do: 'broke', reason: 'answered events that are not a list of names and values' }
        return { do: 'events', events: list as unknown as Array<{ name: string, value: PlainValue }>, told: told === undefined ? undefined : decodePlain(told, MAX_TEXT) }
      }
      case 'fail': return failureOf(step['error'])
    }
    if (told === undefined) return { do: 'broke', reason: 'answered a step with nothing to go on from' }
    state = told
    if (looks !== undefined && step['do'] !== 'call' && step['do'] !== 'keys') return { do: 'broke', reason: 'asked for more than a read where the page asked for nothing' }
    switch (step['do']) {
      case 'ask': {
        const rows = rowsOf(step['rows'])
        const also = alsoOf(step['also'])
        if (rows === undefined || also === undefined) return { do: 'broke', reason: 'asked for rows that are not a code and a group' }
        // A question with a row left out would read as all the request needs, so none is asked.
        const whole = rows.filter(([code]) => !named(code)).length === 0
        event = whole ? await attempt(async () => { await env.ask(rows, also); return env.held() }) : eventOf({ ok: false, code: 'denied' })
        break
      }
      case 'revoke': {
        const rows = rowsOf(step['rows'])
        if (rows === undefined) return { do: 'broke', reason: 'took back rows that are not a code and a group' }
        // Each row by itself: what can be taken back is, whatever else the step names.
        const able = rows.filter(([code]) => named(code))
        event = await attempt(async () => able.length > 0 && env.revoke(able))
        break
      }
      case 'call': {
        const result = await call(step['target'])
        if (result === undefined) return { do: 'broke', reason: 'made a call that is not a code, a function and its arguments' }
        event = eventOf(result)
        break
      }
      case 'keys': {
        const asks = step['keys']
        if (!Array.isArray(asks) || !asks.every((each) => typeof record(each)?.['scheme'] === 'string' && typeof record(each)?.['path'] === 'string')) return { do: 'broke', reason: 'asked for keys that name no path' }
        let outside = false
        event = await attempt(async () => {
          const keys = await env.keys(asks as Array<{ scheme: string, path: string }>)
          outside = keys === undefined
          return keys
        })
        if (outside) return { do: 'broke', reason: 'asked for a key outside the key lists of the code' }
        break
      }
      case 'pay': {
        const order = typeof step['value'] === 'string' ? decodePlain(step['value'], MAX_TEXT) : undefined
        if (order === undefined) return { do: 'broke', reason: 'asked for a payment that is not plain data' }
        event = await attempt(async () => await env.pay(order))
        break
      }
      default: return { do: 'broke', reason: 'answered a step that does not exist' }
    }
  }
  return { do: 'broke', reason: 'took more steps than one request has' }
}

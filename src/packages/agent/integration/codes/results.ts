// What comes back from a call of a code, as the words the model is handed and the words the person's task card shows. Both are built here from the
// call's value or from the code it ended with. A failure's message, which an integration may have written, reaches the model alone, cut short, and
// as untrusted data like every result (../request.ts); the card never holds it.
import { AGENT_PLAN_LIMITS } from '../../../../contracts/index.js'
import type { AgentMode } from '../../../../contracts/index.js'
import { callVerdict } from '../../../../standards/agent-modes.js'
import type { StoredPlanStep } from '../bounds.js'
import type { ToolAsks } from '../modes.js'
import { MAX_TOOL_NAME_CHARS } from './names.js'

/**
 * How a call of a code ended, as the report counts it: `invalid` is a call the agent did not send; `denied` is a rejection that says the person or the mode refused (a Reject on a
 * sheet, a withdrawn grant, a Stop, Plan mode, the check Auto sent back to the agent); `declined` is a call that resolved with the person's no as its answer (declines.ts).
 */
export type CallOutcome = 'ok' | 'invalid' | 'denied' | 'declined' | 'failed'

/** The most bytes of a result of bytes that are looked at; the model is shown less than that (untrusted.ts). */
const MAX_BYTES_READ = 16 * 1024

/** A tool result carries this as its details when its words on the card are not the words the model reads. */
export interface CallCard {
  readonly card: string
  /** Set when the call ended in the person's no, whether it resolved with one or was rejected `denied`: the task keeps it as `declined`, not as `ok` or `error`. */
  readonly declined?: true
  /** The calls of a plan, as the plan tool declared them. */
  readonly plan?: readonly StoredPlanStep[]
}

/** The longest a code or function is kept in the record of a plan: a tool name is never longer. */
export const MAX_PLAN_NAME_CHARS = MAX_TOOL_NAME_CHARS

/** The words for the card out of a result's details, or null when the result has none of its own. */
export function cardOf (details: unknown): string | null {
  if (typeof details !== 'object' || details === null) return null
  const { card } = details as { card?: unknown }
  return typeof card === 'string' ? card : null
}

/** Whether a result's details say the call ended in the person's no. Only the one member of the form `CallCard` gives counts, and only as `true`. */
export function declinedOf (details: unknown): boolean {
  return typeof details === 'object' && details !== null && (details as { declined?: unknown }).declined === true
}

/** The code and function of each call a result's details declare as a plan, or null when it declares none. Anything else the details hold is left out. */
export function planOf (details: unknown): readonly StoredPlanStep[] | null {
  if (typeof details !== 'object' || details === null) return null
  const { plan } = details as { plan?: unknown }
  if (!Array.isArray(plan)) return null
  return (plan as unknown[]).slice(0, AGENT_PLAN_LIMITS.steps).flatMap((step): StoredPlanStep[] => {
    if (typeof step !== 'object' || step === null) return []
    const { code, fn } = step as { code?: unknown, fn?: unknown }
    return typeof code === 'string' && typeof fn === 'string' ? [{ code: code.slice(0, MAX_PLAN_NAME_CHARS), fn: fn.slice(0, MAX_PLAN_NAME_CHARS) }] : []
  })
}

function bytesText (bytes: Uint8Array): string {
  const head = bytes.subarray(0, MAX_BYTES_READ)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: bytes.byteLength > head.byteLength })
  } catch {
    return `[${String(bytes.byteLength)} bytes of binary data]`
  }
  return bytes.byteLength > head.byteLength ? `${text}... [${String(bytes.byteLength)} bytes in all]` : text
}

/** The text of what a call answered. */
export function resultText (value: unknown): string {
  if (value === undefined || value === null) return 'The call succeeded and returned nothing.'
  if (typeof value === 'string') return value
  if (value instanceof Uint8Array) return bytesText(value)
  const seen = new WeakSet<object>()
  const text = JSON.stringify(value, (_key, each: unknown) => {
    if (each instanceof Uint8Array) return bytesText(each)
    if (typeof each === 'object' && each !== null) {
      if (seen.has(each)) return '[repeated]'
      seen.add(each)
    }
    return each
  })
  return text ?? 'The call succeeded and returned nothing.'
}

export interface Refusal {
  readonly outcome: 'denied' | 'failed'
  /** What the model reads. */
  readonly words: string
  /** What the card shows. */
  readonly card: string
  /** The call ended because the person said no, which the card, the record and the report read as `declined` and not as a failure. */
  readonly declined?: true
}

/** What the card shows for a call the person refused, whether the browser rejected it or its answer was the refusal. */
export const REFUSED_CARD = 'refused: the person did not allow it'

const DENIED = 'The call was refused: the person did not allow it. Do not make it again; go on without it, or tell the person what you could not do.'

/** What the card shows for a check before publishing that Auto sent back to the agent: nobody was asked, so it is not the person's no. */
export const CHECK_SENT_BACK_CARD = 'not published: the check found something'

/** Whether `value`, what a publish resolved with, is the check's answer to the agent while the agent is in Auto: the mode gave it, and the person was never asked. */
export async function sentBackByAuto (value: unknown, mode: (() => Promise<AgentMode>) | undefined): Promise<boolean> {
  if (mode === undefined || typeof value !== 'object' || value === null || (value as { verdict?: unknown }).verdict !== 'ask-agent') return false
  return await mode().catch(() => undefined) === 'auto'
}

/** A call refused by the mode and not by the person: Plan mode refuses every call that would change something, with no question. It is not the person's no, so it is not `declined`. */
export const PLAN_MODE_REFUSAL: Refusal = {
  outcome: 'denied',
  words: 'The call was refused: you are in Plan mode, which only reads and looks, so nothing that changes something is allowed and the person was not asked. Do not make it again. Finish your plan, tell the person the plan in words and declare it with the plan tool.',
  card: 'refused: Plan mode'
}

/** The most of a failure's message the model is handed. */
export const MAX_SAID_CHARS = 500

/** What was said of a call that rejected with `error`, as one short line that follows the code's own words, or nothing. */
export function saidOf (error: unknown): string {
  const message = typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined
  if (typeof message !== 'string') return ''
  const line = message.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim()
  return line === '' ? '' : ` The message that came with it: ${JSON.stringify(line.slice(0, MAX_SAID_CHARS))}`
}

/** What a call that rejected with `error` tells the model: the code it ended with in words, then what was said of a failure. A no of the person carries no words of anyone's. */
export function refusalOf (error: unknown): Refusal {
  const refusal = codeRefusal(error)
  return refusal.outcome === 'failed' ? { ...refusal, words: `${refusal.words}${saidOf(error)}` } : refusal
}

function codeRefusal (error: unknown): Refusal {
  const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : ''
  switch (code) {
    case 'denied': return { outcome: 'denied', words: DENIED, card: REFUSED_CARD, declined: true }
    case 'revoked': return { outcome: 'denied', words: 'The call was refused: the person has withdrawn what this tool needs. Go on without it.', card: 'refused: no longer allowed' }
    case 'closed': return { outcome: 'denied', words: 'The call ended because the agent was stopped.', card: 'ended: the agent was stopped' }
    case 'invalid': return { outcome: 'failed', words: 'The call failed: the browser found it not valid for this code. Check the arguments against the tool\'s description.', card: 'failed: not valid for this code' }
    case 'unavailable': return { outcome: 'failed', words: 'The call failed: nothing could answer it just now. It may work later.', card: 'failed: nothing could answer' }
    case 'unreachable': return { outcome: 'failed', words: 'The call failed: what it needed could not be reached.', card: 'failed: could not be reached' }
    case 'timeout': return { outcome: 'failed', words: 'The call failed: it took too long and was ended.', card: 'failed: took too long' }
    case 'limit': return { outcome: 'failed', words: 'The call failed: a limit was reached, such as too many calls at once or a budget that is used up. Try again later.', card: 'failed: a limit was reached' }
    default: return { outcome: 'failed', words: 'The call failed.', card: 'failed' }
  }
}

/**
 * The refusal of a call that rejected `denied`, when it is the mode that refused it: in Plan mode a call that would change something is refused at once with no
 * question, so for a tool that asks something a `denied` is the mode's and not the person's answer.
 */
export async function refusedByMode (error: unknown, asks: ToolAsks | undefined, mode: (() => Promise<AgentMode>) | undefined): Promise<Refusal | undefined> {
  if (asks === undefined || mode === undefined || typeof error !== 'object' || error === null || (error as { code?: unknown }).code !== 'denied') return undefined
  const now = await mode().catch(() => undefined)
  return now !== undefined && callVerdict(now, asks.floor, asks.effect) === 'refuse' ? PLAN_MODE_REFUSAL : undefined
}

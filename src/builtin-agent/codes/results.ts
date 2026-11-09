// What comes back from a call of a code, as the words the model is handed and the words the person's task card shows. Both are built here from the
// call's value or from the code it ended with, and neither holds a word the browser wrote in a message: a message may carry what a page said.

/** How a call of a code ended, as the report counts it: `invalid` is a call the agent did not send. */
export type CallOutcome = 'ok' | 'invalid' | 'denied' | 'failed'

/** The most bytes of a result of bytes that are looked at; the model is shown less than that (untrusted.ts). */
const MAX_BYTES_READ = 16 * 1024

/** A tool result carries this as its details when its words on the card are not the words the model reads. */
export interface CallCard {
  readonly card: string
}

/** The words for the card out of a result's details, or null when the result has none of its own. */
export function cardOf (details: unknown): string | null {
  if (typeof details !== 'object' || details === null) return null
  const { card } = details as { card?: unknown }
  return typeof card === 'string' ? card : null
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
}

const DENIED = 'The call was refused: the person did not allow it. Do not make it again; go on without it, or tell the person what you could not do.'

/** What a call that rejected with `error` tells the model: the code it ended with in words, and never more than the person said. */
export function refusalOf (error: unknown): Refusal {
  const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : ''
  switch (code) {
    case 'denied': return { outcome: 'denied', words: DENIED, card: 'refused: the person did not allow it' }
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

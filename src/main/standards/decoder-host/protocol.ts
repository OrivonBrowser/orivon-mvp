// What the main process and the decoder host say to each other over its parent port, and what a decoder's
// output is cleaned to before it leaves the host. Plain data only: it is structured-cloned.

import { TORN_SPELLING, spellHidden } from '../../../standards/decoders/hidden-characters.js'
import { MAX_DECODER_BYTES } from '../../../standards/wasm-limits.js'

/** How long one decode may run once its worker is up. */
export const DECODE_DEADLINE_MS = 250
/** The lines of facts one decode may state, and the characters of each. */
export const MAX_FACT_LINES = 8
export const MAX_FACT_LINE_CHARS = 200
/** The largest payload a decoder is handed, the same cap the built-in decoders hold. */
export const MAX_DECODE_PAYLOAD_BYTES = 262_144
/** The decodes the host runs at once; one more is answered `busy`. */
export const MAX_DECODES_IN_FLIGHT = 4

const EXPORT_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

export interface DecodeRequest {
  readonly type: 'decode'
  /** Echoed in the answer. */
  readonly id: number
  /** The decoder's WebAssembly file; the host reads its limits again before it compiles anything. */
  readonly module: Uint8Array
  /** The name of the decode export. */
  readonly export: string
  readonly payload: Uint8Array
}

export type ToDecoderHost =
  | { readonly type: 'start', readonly config: Record<string, never> }
  | DecodeRequest

/** Why no facts came out: the module or its output was refused, it ran too long, or the host had no room. */
export type DecodeRefusal = 'invalid' | 'timeout' | 'busy'

export type DecodeAnswer =
  | { readonly ok: true, readonly lines: readonly string[] }
  | { readonly ok: false, readonly reason: DecodeRefusal }

export type FromDecoderHost =
  | { readonly type: 'ready' }
  | ({ readonly type: 'result', readonly id: number } & DecodeAnswer)

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isId (value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function isToDecoderHost (message: unknown): message is ToDecoderHost {
  if (!isRecord(message)) return false
  if (message.type === 'start') return true
  return message.type === 'decode' && isId(message.id) &&
    message.module instanceof Uint8Array && message.module.byteLength <= MAX_DECODER_BYTES &&
    typeof message.export === 'string' && EXPORT_NAME.test(message.export) &&
    message.payload instanceof Uint8Array && message.payload.byteLength <= MAX_DECODE_PAYLOAD_BYTES
}

/** A line exactly as `cleanFacts` leaves it: the main process does not take the host's word for a third party's output. */
function isCleanLine (line: unknown): boolean {
  if (typeof line !== 'string' || line === '') return false
  const cleaned = cleanFacts(line)
  return cleaned.length === 1 && cleaned[0] === line
}

export function isFromDecoderHost (message: unknown): message is FromDecoderHost {
  if (!isRecord(message)) return false
  if (message.type === 'ready') return true
  if (message.type !== 'result' || !isId(message.id)) return false
  if (message.ok === false) return message.reason === 'invalid' || message.reason === 'timeout' || message.reason === 'busy'
  return message.ok === true && Array.isArray(message.lines) && message.lines.length <= MAX_FACT_LINES &&
    message.lines.every(isCleanLine)
}

const LINE_BREAK = /\r\n|[\n\r\u{85}\p{Zl}\p{Zp}]/u
/** What a line cut at the most ends in; it counts within `MAX_FACT_LINE_CHARS`. */
const CUT_MARK = '...'

/** `spelled` as it may stand on a line: whole, or cut to 200 characters with the mark counted within them, never inside a spelling. */
function fitLine (spelled: string): string {
  const characters = Array.from(spelled)
  return characters.length <= MAX_FACT_LINE_CHARS ? spelled : `${characters.slice(0, MAX_FACT_LINE_CHARS - CUT_MARK.length).join('').replace(TORN_SPELLING, '').trimEnd()}${CUT_MARK}`
}

/**
 * A decoder's output as the lines the confirmation may show: split at line breaks, a tab drawn as a space, every character that draws as nothing or
 * as a blank (`HIDDEN_CHARACTERS`) written out as `\u{...}` and never dropped, each run of white space shrunk to one space and the ends trimmed
 * (as the sheet's own cleaning does) before anything is counted, so padding cannot push a clause off the line. A line over 200 characters, counted
 * as drawn (a spelling counts as the characters it is written with and is never cut through), is cut to 200 with `...` counted within them, and
 * at most 8 lines are kept; blank lines are dropped. When a later line is left out, the last one kept ends in the same mark, so a line of hidden
 * characters cannot push a decoder's own line away unseen. Nothing is thus cut or left out without the mark showing. The sheet also shrinks a run
 * of more than three combining marks, which the host counts in full: it may cut a line the sheet would have drawn whole, always with the mark.
 */
export function cleanFacts (text: string): string[] {
  const lines: string[] = []
  for (const raw of text.split(LINE_BREAK)) {
    const line = fitLine(spellHidden(raw.replace(/\t/gu, ' ')).replace(/\s+/gu, ' ').trim())
    if (line === '') continue
    if (lines.length === MAX_FACT_LINES) {
      lines[MAX_FACT_LINES - 1] = fitLine(`${lines[MAX_FACT_LINES - 1]}${CUT_MARK}`)
      break
    }
    lines.push(line)
  }
  return lines
}

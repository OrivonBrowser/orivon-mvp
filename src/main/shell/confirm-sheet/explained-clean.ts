// The cleaning of a provider-explained call's block, as `confirm-spec.ts` takes it: every string a line, every list bounded, and a block that says
// nothing a person can read refused whole. No `electron` import.
import { SPELLING } from '../../../standards/decoders/hidden-characters.js'
import { cleanLine } from './clean-line.js'
import type { ConfirmExplained, ConfirmSentencePart } from './confirm-spec.js'

/** The parameters a provider-explained call lists (`MAX_PARAM_ROWS` in `src/packages/wallet/eth/told/explained-draw.ts`, which a test holds equal), the pieces of its sentence and how long each piece or value may be. */
export const MAX_EXPLAINED_PARAMS = 12
export const MAX_EXPLAINED_ITEMS = 3
const MAX_SENTENCE_PIECES = 12
const MAX_PIECE = 100
const MAX_EXPLAINED_SIGNATURE = 640
const MAX_PARAM_NAME = 32
const MAX_EXPLAINED_NOTE = 300
/** The longest name of a provider the sheet draws. */
export const MAX_PROVIDER = 60

/** Whether a cleaned text says nothing a person can read: it is empty, or holds only the spelling of characters that draw as nothing. */
export const saysNothing = (cleaned: string): boolean => cleaned.replace(SPELLING, '').trim() === ''

/** A piece of a sentence cleaned like a line, except that the space a piece starts or ends with is kept: it is what holds the words and the values apart. */
function cleanPiece (text: unknown, max: number): string {
  if (typeof text !== 'string') return ''
  const body = cleanLine(text, max)
  return `${/^\s/u.test(text) ? ' ' : ''}${body}${body !== '' && /\s$/u.test(text) ? ' ' : ''}`
}

function cleanSentence (sentence: readonly ConfirmSentencePart[]): ConfirmSentencePart[] {
  return sentence.slice(0, MAX_SENTENCE_PIECES).map((piece): ConfirmSentencePart => 'text' in piece ? { text: cleanPiece(piece.text, MAX_PIECE) } : { value: cleanLine(piece.value, MAX_PIECE) })
}

const saysNothingAt = (sentence: readonly ConfirmSentencePart[]): boolean => sentence.every((piece) => saysNothing('text' in piece ? piece.text : piece.value))

/** The sentences of the calls a call makes, cleaned; null when one says nothing, for a block that left a call unsaid would show the others as the whole. */
function cleanItems (items: NonNullable<ConfirmExplained['items']>): NonNullable<ConfirmExplained['items']> | null {
  const sentences = items.sentences.slice(0, MAX_EXPLAINED_ITEMS).map(cleanSentence)
  if (sentences.some(saysNothingAt)) return null
  return { sentences, more: Number.isSafeInteger(items.more) ? Math.max(0, Math.min(items.more, 64)) : 0 }
}

export function cleanExplained (explained: ConfirmExplained): ConfirmExplained | undefined {
  const by = cleanLine(explained.by, MAX_PROVIDER)
  const signature = cleanLine(explained.signature, MAX_EXPLAINED_SIGNATURE)
  const sentence = cleanSentence(explained.sentence)
  if (saysNothing(by) || saysNothing(signature) || saysNothingAt(sentence)) return undefined
  const items = explained.items === undefined ? undefined : cleanItems(explained.items)
  if (items === null) return undefined
  const note = explained.note === undefined ? '' : cleanLine(explained.note, MAX_EXPLAINED_NOTE)
  return {
    by,
    signature,
    sentence,
    params: explained.params.slice(0, MAX_EXPLAINED_PARAMS).map((param) => ({ name: cleanLine(param.name, MAX_PARAM_NAME), value: cleanLine(param.value, MAX_PIECE) })),
    more: Number.isSafeInteger(explained.more) ? Math.max(0, Math.min(explained.more, 64)) : 0,
    ...(note === '' ? {} : { note }),
    ...(items === undefined ? {} : { items }),
    movesValue: explained.movesValue === true,
    grantsPower: explained.grantsPower === true
  }
}

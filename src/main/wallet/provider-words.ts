// Whether an explained block a Crypto answered holds only the words of the score provider it names. The browser handed those words over and still holds them, so a block drawn under a
// provider's name is compared with that provider's own list: the sentence word for word with a value at each of its places, the name of the function and of each parameter, the note, and
// the marks that the call moves value or grants power, which may be added and never left out. The values are the Crypto's reading of the call.
import type { ScoreFunction } from '../../trust/operation-functions.js'
import type { ConfirmExplained, ConfirmSentencePart } from '../shell/confirm-sheet/confirm-spec.js'
import type { Told } from './crypto-client.js'

const PLACE = /(\{[^{}]*\})/

/** Whether `sentence` is what `fn` does, with a value at each place it names and nothing else. */
function says (fn: ScoreFunction, sentence: readonly ConfirmSentencePart[]): boolean {
  const parts = fn.does.split(PLACE).filter((part) => part !== '')
  return parts.length === sentence.length && parts.every((part, at) => {
    const piece = sentence[at] as ConfirmSentencePart
    return PLACE.test(part) ? 'value' in piece : 'text' in piece && piece.text === part
  })
}

/** Whether `explained` is the provider's word on a call of `fn`. */
function explains (fn: ScoreFunction, explained: ConfirmExplained): boolean {
  const name = fn.signature.slice(0, fn.signature.indexOf('('))
  return explained.signature === `${name}(${fn.params.join(', ')})` && says(fn, explained.sentence) && explained.note === fn.note &&
    explained.params.length + explained.more === fn.params.length && explained.params.every((param, at) => param.name === fn.params[at]) &&
    (!fn.movesValue || explained.movesValue) && (!fn.grantsPower || explained.grantsPower)
}

/** Whether every word of `explained` that is drawn as its provider's is one that provider gave. */
export function providersOwnWords (told: Told | null, explained: ConfirmExplained): boolean {
  const given = told?.providers.find((provider) => provider.by === explained.by && provider.functions !== undefined)?.functions
  if (given === undefined) return false
  const functions = JSON.parse(given) as readonly ScoreFunction[]
  return functions.some((fn) => explains(fn, explained)) && (explained.items?.sentences ?? []).every((sentence) => functions.some((fn) => says(fn, sentence)))
}

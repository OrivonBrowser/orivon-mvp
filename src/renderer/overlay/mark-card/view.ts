import { readMarkCard } from '../../../trust/mark-card.js'
import type { CardWhy, MarkCard } from '../../../trust/mark-card.js'
import { MARK_LABELS } from '../../../trust/web3-mark.js'

/** What main's show reply carries: `{ card }`, absent when the payload could not be read, so the card says so and draws nothing. */
export function cardOf (reply: unknown): MarkCard | null {
  const card = typeof reply === 'object' && reply !== null ? (reply as { card?: unknown }).card : undefined
  return readMarkCard(card) ?? null
}

/** Why the mark is Web?, in the words of a person who has not met the scale. */
const WHY_WORDS: Readonly<Record<Exclude<CardWhy, 'judged'>, string>> = {
  'no-provider': 'You have no Web3 Score provider turned on, so nothing could be asked.',
  'names-nothing': 'The page named something no provider can rate, such as an address that is not a website or a name that does not resolve.',
  'not-judged': 'No provider you use has judged it yet.',
  'not-counted': 'A provider judged the content, but not at the address the page named, so its level does not count here.',
  'no-grant': 'This page has not been allowed to read your Web3 Score providers, so it was not rated.',
  'standard-off': 'Web3 Score is turned off in Settings > Integrations > Standards, so no page can read your Web3 Score providers and this one was not rated.',
  'over-cap': 'This page names more subjects than Orivon rates at once, so this one was not rated.',
  'over-allowance': 'This page asked for ratings too quickly, so this one was not rated.'
}

/** The sentence under the mark: the level and who gave it, with the browser's word for the grade when the mark above is the provider's own word for it, or why it is Web?. */
export function verdictWords (card: MarkCard): string {
  if (card.why === 'judged' && card.level !== null && card.provider !== null) {
    const grade = MARK_LABELS[card.graded]
    return `${card.provider} judged this Level ${String(card.level)}${card.look?.graded === undefined || card.look.graded.label === grade ? '' : ` (${grade})`}.`
  }
  return `No Web3 Score provider has judged this subject. ${WHY_WORDS[card.why === 'judged' ? 'not-judged' : card.why]}`
}

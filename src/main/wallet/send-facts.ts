// What the sheets of a send say of who is paid, written once from the lookup the person confirmed: the payment sheet and the signature sheet draw the same rows, and neither is
// given a word by the page. A typed address has no answerer and no proof to show: it says it is an address the person typed, above the account.
import type { ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import type { HeldLookup } from './send-lookups.js'

export const NOT_PROVEN_WORDS = 'Not proven: the answer is the word of whoever answered'
export const NOT_PROVEN_CAUTION = 'Name answer not proven'
export const TYPED_WORDS = 'An address you typed'

/** What each kind of answerer is called beside its row's name: main's own reading of the provider, never the resolver's words. */
const ANSWERER_WORDS: Readonly<Record<string, string>> = { orivon: 'Orivon\'s ENS', installed: 'a name resolver you installed' }

export interface SendFacts {
  readonly rows: readonly ConfirmRow[]
  readonly cautions: readonly string[]
}

function answeredBy (held: Pick<HeldLookup, 'kind' | 'by'>): string {
  if (held.by === undefined) return 'Unknown'
  const kind = ANSWERER_WORDS[held.kind]
  return kind === undefined ? held.by : `${held.by} (${kind})`
}

/** The rows in the order the sheets draw them (Paid to, Account, Answered by, Proof) and the cautions; `account` is the account the send pays, in its coin's one spelling. */
export function sendFacts (held: Pick<HeldLookup, 'kind' | 'text' | 'by' | 'proven' | 'block'>, account: string): SendFacts {
  if (held.kind === 'typed') return { rows: [{ label: 'Paid to', value: TYPED_WORDS }, { label: 'Account', value: account }], cautions: [] }
  return {
    rows: [
      { label: 'Paid to', value: held.text },
      { label: 'Account', value: account },
      { label: 'Answered by', value: answeredBy(held) },
      { label: 'Proof', value: held.proven ? `Checked against the chain${held.block === undefined ? '' : `, block ${String(held.block)}`}` : NOT_PROVEN_WORDS }
    ],
    cautions: held.proven ? [] : [NOT_PROVEN_CAUTION]
  }
}

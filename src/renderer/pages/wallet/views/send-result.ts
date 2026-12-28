// The card under "To": what a lookup found, drawn in full before anything is sent. The text as it was looked up (hidden characters spelled), the account in full with a Copy button, who
// answered, whether the answer is proven and, for a name with characters that look like others, a caution. It draws what main kept of the lookup and decides nothing.
import { h } from '../../shared/dom.js'
import type { PageContext } from '../types.js'
import { copyText } from './copy-text.js'
import { TYPED_CARD_WORDS, answererWords, drawnText, nameCaution, proofWords } from './send-words.js'
import type { AnswerFace } from './send-words.js'

/** What main answers a lookup with: the id a send is started from, and the account the lookup found, in the one spelling of its coin. */
export interface Answer extends AnswerFace {
  readonly id: string
  readonly account: string
}

function copyButton (account: string, ctx: PageContext): HTMLElement {
  const copy = h('button', { className: 'btn small', type: 'button', textContent: 'Copy' })
  copy.setAttribute('aria-label', 'Copy the account')
  copy.dataset['focus'] = 'send-copy'
  copy.addEventListener('click', () => {
    void copyText(account).then((done) => {
      copy.textContent = done ? 'Copied' : 'Could not copy'
      ctx.announce(done ? 'Account copied' : 'The account could not be copied')
      setTimeout(() => { copy.textContent = 'Copy' }, 1500)
    })
  })
  return copy
}

export function resultCard (answer: Answer, ctx: PageContext): HTMLElement {
  const typed = answer.kind === 'typed'
  const by = answererWords(answer)
  const proof = proofWords(answer)
  const caution = typed ? null : nameCaution(answer.text)
  const card = h('div', { className: 'send-card' },
    h('dl', { className: 'send-facts' },
      typed ? null : h('dt', { textContent: 'Name' }),
      typed ? null : h('dd', { className: 'send-card-name', textContent: drawnText(answer.text) }),
      h('dt', { textContent: 'Account' }),
      h('dd', { className: 'send-card-account' }, h('div', { className: 'addr-line' }, h('span', { className: 'addr', textContent: answer.account }), copyButton(answer.account, ctx))),
      by === null ? null : h('dt', { textContent: 'Answered by' }),
      by === null ? null : h('dd', { className: 'send-card-by', textContent: by })),
    proof === null ? h('p', { className: 'send-card-typed', textContent: TYPED_CARD_WORDS }) : h('p', { className: 'send-card-proof', textContent: proof }),
    caution === null ? null : h('p', { className: 'send-card-caution', textContent: caution }))
  card.dataset['kind'] = answer.kind
  card.dataset['proven'] = answer.proven ? 'true' : 'false'
  return card
}

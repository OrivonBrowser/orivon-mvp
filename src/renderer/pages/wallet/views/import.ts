// Bringing in a recovery phrase. The words are typed here and go to main in one request; the box is emptied once they are
// kept. Nothing fills it in: the address of this place is read for the place only, never for text.
import { h, replaceChildren } from '../../shared/dom.js'
import type { PageContext, WalletView } from '../types.js'
import { INVALID_PHRASE, NO_KEYRING, PRIVATE_HOW, PRIVATE_READ_ONLY, PRIVATE_WORDS, refusalWords } from '../words.js'

interface ImportReply {
  readonly ok: true
  readonly persisted: boolean
}

let sending = false

async function send (words: HTMLTextAreaElement, name: HTMLInputElement, error: HTMLElement, submit: HTMLButtonElement, ctx: PageContext): Promise<void> {
  if (sending) return
  sending = true
  submit.disabled = true
  error.textContent = ''
  words.removeAttribute('aria-invalid')
  let reply: unknown
  try {
    reply = await ctx.request<unknown>('import', { words: words.value, label: name.value })
  } finally {
    sending = false
    submit.disabled = false
  }
  const failure = refusalWords(reply)
  if (failure !== null) {
    error.textContent = failure === '' ? '' : failure
    if (failure === INVALID_PHRASE) words.setAttribute('aria-invalid', 'true')
    return
  }
  words.value = ''
  name.value = ''
  ctx.announce((reply as ImportReply).persisted ? 'Account imported' : 'Account imported until you close Orivon')
  ctx.navigate('/accounts')
}

export const importView: WalletView = {
  render (content, _place, ctx) {
    if (!ctx.available) {
      replaceChildren(content, h('h2', { textContent: 'Import a recovery phrase' }), h('p', { className: 'private-words', textContent: PRIVATE_WORDS }), h('p', { className: 'muted', textContent: PRIVATE_HOW }))
      return
    }
    if (ctx.isPrivate) {
      replaceChildren(content, h('h2', { textContent: 'Import a recovery phrase' }), h('p', { className: 'muted', textContent: PRIVATE_READ_ONLY }))
      return
    }
    const words = h('textarea', { className: 'text phrase-box', rows: 3, id: 'import-words', spellcheck: false, autocomplete: 'off' })
    words.setAttribute('autocapitalize', 'off')
    words.dataset['focus'] = 'import-words'
    const name = h('input', { className: 'text', type: 'text', id: 'import-name', placeholder: 'Account name (optional)', maxLength: 100, autocomplete: 'off' })
    name.dataset['focus'] = 'import-name'
    const error = h('p', { className: 'form-error', role: 'alert' })
    const submit = h('button', { className: 'btn primary', type: 'button', textContent: 'Import' })
    submit.addEventListener('click', () => { void send(words, name, error, submit, ctx) })
    const cancel = h('a', { className: 'btn', href: '/accounts', textContent: 'Cancel', onclick: (event: MouseEvent) => { event.preventDefault(); words.value = ''; ctx.navigate('/accounts') } })
    replaceChildren(content,
      h('h2', { textContent: 'Import a recovery phrase' }),
      ctx.keyring ? null : h('p', { className: 'banner info', textContent: NO_KEYRING }),
      h('label', { className: 'field' }, h('span', { textContent: 'Recovery phrase (12 or 24 words)' }), words),
      h('label', { className: 'field' }, h('span', { textContent: 'Name' }), name),
      error,
      h('div', { className: 'create-actions' }, submit, cancel))
  }
}

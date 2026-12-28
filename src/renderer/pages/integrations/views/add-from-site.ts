// 'Add from a site...' at the top right of a list: a button that opens an inline field and Add. The control is made once
// and kept across redraws, so what is typed survives a change made elsewhere. A private window shows none.
import { h } from '../../shared/dom.js'
import { refusalWords } from '../model.js'
import type { PageContext, Reply } from '../types.js'

export interface AddFromSite {
  readonly element: HTMLElement
  /** Shows or hides the control for the window the page is in. */
  update: (ctx: Pick<PageContext, 'isPrivate' | 'canAddFromSite' | 'request'>) => void
}

export function addFromSite (): AddFromSite {
  let request: PageContext['request'] | null = null
  const open = h('button', { className: 'btn', type: 'button', textContent: 'Add from a site…' })
  const input = h('input', { className: 'text', type: 'text', placeholder: 'bisq.eth or https://example.com', autocomplete: 'off', spellcheck: false })
  input.setAttribute('aria-label', 'The site to add from')
  const add = h('button', { className: 'btn primary', type: 'button', textContent: 'Add' })
  const cancel = h('button', { className: 'btn', type: 'button', textContent: 'Cancel' })
  const message = h('p', { className: 'add-message', role: 'status' })
  const form = h('div', { className: 'add-form', hidden: true }, input, add, cancel)
  const element = h('div', { className: 'add-from-site' }, open, form, message)

  const show = (opened: boolean): void => {
    form.hidden = !opened
    open.hidden = opened
    if (opened) input.focus()
    else open.focus()
  }
  const say = (words: string): void => { message.textContent = words }

  const submit = (): void => {
    const address = input.value.trim()
    if (address === '' || request === null) { say('Type the address of a site.'); return }
    add.disabled = true
    void request<Reply | undefined>('installFrom', { address }).then((reply) => {
      add.disabled = false
      if (reply?.ok === true) { input.value = ''; say(''); show(false); return }
      say(reply === undefined ? refusalWords('invalid-request') : refusalWords(reply.reason, reply.detail))
    })
  }
  open.addEventListener('click', () => { say(''); show(true) })
  cancel.addEventListener('click', () => { say(''); show(false) })
  add.addEventListener('click', submit)
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); submit() }
    else if (event.key === 'Escape') { event.stopPropagation(); say(''); show(false) }
  })

  return {
    element,
    update: (ctx) => {
      request = ctx.request
      element.hidden = ctx.isPrivate || !ctx.canAddFromSite
    }
  }
}

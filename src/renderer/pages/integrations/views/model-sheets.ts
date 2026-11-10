// The four ways to connect a model, each a sheet on the Models page: an API key, a server on this computer or a home network, the ChatGPT plan, and
// the person's own Claude Code. A sheet says what the connection does before it asks for anything, asks main to make it, and puts what main
// refused in main's fixed words. A key is typed in a masked field, handed to main and cleared; it is never drawn again.
import { h } from '../../shared/dom.js'
import { CLAUDE_SHEET, KEYS_THIS_RUN, KEY_SHEET, LOCAL_SHEET, PLAN_SHEET, claudeFoundWords, refusedWords } from '../model-words.js'
import type { ModelKindChoice } from '../../../../main/standards/models-view.js'
import type { ModelsClient, ModelsList } from '../models-client.js'

export interface SheetContext {
  readonly client: ModelsClient
  /** The list as it was when the sheet opened. */
  readonly list: ModelsList
  readonly close: () => void
  /** The connection was made: the sheet closes and the page says so. */
  readonly connected: (words: string) => void
}

export interface Sheet {
  readonly element: HTMLElement
  readonly focus: () => void
}

const field = (label: string, control: HTMLElement, hint?: string): HTMLElement =>
  h('label', { className: 'field' }, h('span', { textContent: label }), control, hint === undefined ? null : h('span', { className: 'muted', textContent: hint }))

function frame (title: string, body: ReadonlyArray<HTMLElement | null>, message: HTMLElement, actions: HTMLElement[]): HTMLElement {
  const heading = h('h3', { className: 'sheet-title', textContent: title })
  const sheet = h('section', { className: 'sheet model-sheet', role: 'group' }, heading, h('div', { className: 'sheet-body' }, ...body, message), h('div', { className: 'btn-row' }, ...actions))
  sheet.setAttribute('aria-label', title)
  return sheet
}

const cancelButton = (ctx: SheetContext): HTMLElement => h('button', { className: 'btn', type: 'button', textContent: 'Cancel', onclick: () => { ctx.close() } })
const primary = (label: string, run: () => void): HTMLButtonElement => h('button', { className: 'btn primary', type: 'button', textContent: label, onclick: run })
const note = (words: string): HTMLElement => h('p', { className: 'muted sheet-note', textContent: words })
const messageLine = (): HTMLElement => h('p', { className: 'sheet-message', role: 'alert' })

function select (choices: readonly ModelKindChoice[], onChange: () => void): HTMLSelectElement {
  const element = h('select', { className: 'select' }, ...choices.map((choice) => h('option', { value: choice.kind, textContent: choice.label })))
  element.addEventListener('change', onChange)
  return element
}

const textInput = (value: string, placeholder = ''): HTMLInputElement => h('input', { className: 'text', type: 'text', value, placeholder, maxLength: 80, autocomplete: 'off', spellcheck: false })

/** A form that sends `add`: the kind, a name that follows the kind until the person types one, and an address and a key where the flow asks. */
function addSheet (ctx: SheetContext, flow: 'key' | 'local', copy: { readonly title: string, readonly how: string, readonly paid: string }): Sheet {
  const choices = ctx.list.kinds.filter((choice) => choice.flow === flow)
  const kind = select(choices, () => { sync() })
  const chosen = (): ModelKindChoice => choices.find((choice) => choice.kind === kind.value) ?? choices[0] as ModelKindChoice
  const name = textInput(chosen().label)
  let typed = false
  name.addEventListener('input', () => { typed = true })
  const address = h('input', { className: 'text', type: 'text', maxLength: 2048, autocomplete: 'off', spellcheck: false })
  address.setAttribute('aria-label', 'Address of the server')
  const key = h('input', { className: 'text', type: 'password', maxLength: 16_384, autocomplete: 'off', spellcheck: false })
  key.setAttribute('aria-label', flow === 'key' ? 'API key' : 'API key, only if the server asks for one')
  const message = messageLine()
  const add = primary('Add', () => { void submit() })
  const addressField = field('Address', address, 'Localhost, 127.0.0.1 or an address on your home network.')
  const keyField = field(flow === 'key' ? 'API key' : 'API key (only if the server asks for one)', key)

  function sync (): void {
    const choice = chosen()
    if (!typed) name.value = choice.label
    address.placeholder = choice.kind === 'ollama' ? 'http://127.0.0.1:11434 (the default)' : 'http://localhost:1234/v1'
    addressField.hidden = flow === 'key'
  }

  async function submit (): Promise<void> {
    const choice = chosen()
    message.textContent = ''
    add.disabled = true
    const reply = await ctx.client.send('add', { flow, kind: choice.kind, name: name.value.trim() === '' ? choice.label : name.value, ...(address.value.trim() === '' ? {} : { baseUrl: address.value.trim() }), ...(key.value === '' ? {} : { key: key.value }) })
    add.disabled = false
    if (reply?.ok === true) {
      const keptKey = key.value !== ''
      key.value = ''
      ctx.connected(`Connected ${name.value.trim() === '' ? choice.label : name.value.trim()}.${keptKey ? ' Its key is kept and is not shown again.' : ''}`)
      return
    }
    message.textContent = refusedWords(reply)
  }

  sync()
  const persistence = flow === 'key' && !ctx.list.keysPersist ? note(KEYS_THIS_RUN) : null
  const body = [note(copy.how), note(copy.paid), field(flow === 'key' ? 'Service' : 'Kind of server', kind), field('Name', name), addressField, keyField, persistence]
  return { element: frame(copy.title, body, message, [cancelButton(ctx), add]), focus: () => { (flow === 'key' ? key : address).focus() } }
}

export const keySheet = (ctx: SheetContext): Sheet => addSheet(ctx, 'key', KEY_SHEET)
export const localSheet = (ctx: SheetContext): Sheet => addSheet(ctx, 'local', LOCAL_SHEET)

/** The ChatGPT plan: the service's own words, the tab that signs in, and what to do when it does not finish. */
export function planSheet (ctx: SheetContext): Sheet {
  const message = messageLine()
  const words = h('div', { className: 'plan-words' })
  const button = primary('Continue with ChatGPT', () => { void start() })
  void ctx.client.planWords().then((plan) => {
    if (plan === undefined) return
    button.textContent = plan.button
    words.replaceChildren(h('p', { className: 'plan-title', textContent: plan.modalTitle }), h('p', { textContent: plan.modalBody }), note(plan.sharedLimit), note(plan.noConversations),
      h('a', { className: 'link-btn', href: plan.manageUsageUrl, textContent: plan.manageUsage, target: '_blank', rel: 'noopener noreferrer' }))
  })

  async function start (): Promise<void> {
    message.textContent = ''
    button.disabled = true
    message.setAttribute('role', 'status')
    message.textContent = PLAN_SHEET.waiting
    const reply = await ctx.client.send('connectChatGpt')
    button.disabled = false
    if (reply?.ok === true) { ctx.connected('Connected your ChatGPT plan.'); return }
    message.setAttribute('role', 'alert')
    message.textContent = refusedWords(reply)
  }

  return { element: frame(PLAN_SHEET.title, [note(PLAN_SHEET.how), words, note(PLAN_SHEET.fails)], message, [cancelButton(ctx), button]), focus: () => { button.focus() } }
}

/** The person's Claude Code: it is looked for when the sheet opens, and Connect waits for a program and a login that pass. */
export function claudeSheet (ctx: SheetContext): Sheet {
  const found = h('p', { className: 'claude-found', role: 'status', textContent: CLAUDE_SHEET.looking })
  const message = messageLine()
  const connect = primary('Connect', () => { void join() })
  const again = h('button', { className: 'btn', type: 'button', textContent: 'Check again', onclick: () => { void look() } })
  connect.disabled = true

  async function look (): Promise<void> {
    connect.disabled = true
    again.disabled = true
    message.textContent = ''
    found.textContent = CLAUDE_SHEET.looking
    const check = await ctx.client.claudeCheck()
    again.disabled = false
    if (check === undefined) {
      found.textContent = ''
      message.textContent = refusedWords(undefined)
      return
    }
    found.textContent = claudeFoundWords(check)
    connect.disabled = !check.ok
  }

  async function join (): Promise<void> {
    connect.disabled = true
    const reply = await ctx.client.send('claudeConnect')
    if (reply?.ok === true) { ctx.connected('Connected your Claude Code.'); return }
    message.textContent = refusedWords(reply)
    connect.disabled = false
  }

  void look()
  const body = [note(CLAUDE_SHEET.how), note(CLAUDE_SHEET.terms), found]
  return { element: frame(CLAUDE_SHEET.title, body, message, [cancelButton(ctx), again, connect]), focus: () => { connect.focus() } }
}

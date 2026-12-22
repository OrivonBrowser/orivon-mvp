// The ways to connect a model, each a sheet on the page: an API key, a server on this computer or a home network, and the ChatGPT plan. A sheet says what the connection does before it asks for
// anything, asks the host to make it, and puts what the host refused in the host's words. A key is typed in a masked field, handed to the host and cleared; it is never drawn again.
import type { KindChoice, ModelsAnswer, ModelsState, SignInState } from '../gui-wire.js'
import type { Ask } from './client.js'
import { h } from './dom.js'
import { KEYS_THIS_RUN, KEY_SHEET, LOCAL_SHEET, PLAN_SHEET, SHEET_WORDS, connectedWords, refusedWords } from './words.js'

export interface SheetContext {
  readonly send: (ask: Ask) => Promise<ModelsAnswer>
  /** The state as it was when the sheet opened. */
  readonly state: ModelsState
  readonly close: () => void
  /** The connection was made: the sheet closes and the page says so. */
  readonly connected: (words: string) => void
}

export interface Sheet {
  readonly element: HTMLElement
  readonly focus: () => void
  /** A later state the host sent, for a sheet that waits on one. */
  readonly update?: (state: ModelsState) => void
  /** The person leaves the sheet: what it started is stopped. */
  readonly leave?: () => void
}

const field = (label: string, control: HTMLElement, hint?: string): HTMLElement =>
  h('label', { className: 'field' }, h('span', { textContent: label }), control, hint === undefined ? null : h('span', { className: 'muted', textContent: hint }))

function frame (title: string, body: ReadonlyArray<HTMLElement | null>, message: HTMLElement, actions: HTMLElement[]): HTMLElement {
  const heading = h('h3', { className: 'sheet-title', textContent: title })
  const sheet = h('section', { className: 'sheet model-sheet', role: 'group' }, heading, h('div', { className: 'sheet-body' }, ...body, message), h('div', { className: 'btn-row' }, ...actions))
  sheet.setAttribute('aria-label', title)
  return sheet
}

const cancelButton = (ctx: SheetContext): HTMLElement => h('button', { className: 'btn', type: 'button', textContent: SHEET_WORDS.cancel, onclick: () => { ctx.close() } })
const primary = (label: string, run: () => void): HTMLButtonElement => h('button', { className: 'btn primary', type: 'button', textContent: label, onclick: run })
const note = (words: string): HTMLElement => h('p', { className: 'muted sheet-note', textContent: words })
const messageLine = (): HTMLElement => h('p', { className: 'sheet-message', role: 'alert' })

function select (choices: readonly KindChoice[], onChange: () => void): HTMLSelectElement {
  const element = h('select', { className: 'select' }, ...choices.map((choice) => h('option', { value: choice.kind, textContent: choice.label })))
  element.addEventListener('change', onChange)
  return element
}

const textInput = (value: string): HTMLInputElement => h('input', { className: 'text', type: 'text', value, maxLength: 80, autocomplete: 'off', spellcheck: false })

/** A form that sends `add`: the kind, a name that follows the kind until the person types one, and an address and a key where the flow asks. */
function addSheet (ctx: SheetContext, flow: 'key' | 'local', copy: { readonly title: string, readonly how: string, readonly paid: string }): Sheet {
  const choices = ctx.state.kinds.filter((choice) => choice.flow === flow)
  const kind = select(choices, () => { sync() })
  const chosen = (): KindChoice => choices.find((choice) => choice.kind === kind.value) ?? choices[0] as KindChoice
  const name = textInput(chosen().label)
  let typed = false
  name.addEventListener('input', () => { typed = true })
  const address = h('input', { className: 'text', type: 'text', maxLength: 2048, autocomplete: 'off', spellcheck: false })
  address.setAttribute('aria-label', SHEET_WORDS.addressLabel)
  const key = h('input', { className: 'text', type: 'password', maxLength: 8192, autocomplete: 'off', spellcheck: false })
  key.setAttribute('aria-label', flow === 'key' ? SHEET_WORDS.key : SHEET_WORDS.optionalKeyLabel)
  const message = messageLine()
  const add = primary(SHEET_WORDS.add, () => { void submit() })
  const addressField = field(SHEET_WORDS.address, address, SHEET_WORDS.addressHint)
  const keyField = field(flow === 'key' ? SHEET_WORDS.key : SHEET_WORDS.optionalKey, key)

  function sync (): void {
    const choice = chosen()
    if (!typed) name.value = choice.label
    address.placeholder = choice.kind === 'ollama' ? 'http://127.0.0.1:11434 (the default)' : 'http://localhost:1234/v1'
    addressField.hidden = flow === 'key'
  }

  async function submit (): Promise<void> {
    const choice = chosen()
    const named = name.value.trim() === '' ? choice.label : name.value.trim()
    const sent = key.value
    message.textContent = ''
    add.disabled = true
    const reply = await ctx.send({ type: 'add', kind: choice.kind, name: named, ...(address.value.trim() === '' ? {} : { baseUrl: address.value.trim() }), ...(sent === '' ? {} : { key: sent }) })
    add.disabled = false
    if (reply.ok) {
      key.value = ''
      ctx.connected(connectedWords(named, sent !== ''))
      return
    }
    message.textContent = refusedWords(reply)
  }

  sync()
  const persistence = flow === 'key' && !ctx.state.keysPersist ? note(KEYS_THIS_RUN) : null
  const body = [note(copy.how), note(copy.paid), field(flow === 'key' ? SHEET_WORDS.service : SHEET_WORDS.serverKind, kind), field(SHEET_WORDS.name, name), addressField, keyField, persistence]
  return { element: frame(copy.title, body, message, [cancelButton(ctx), add]), focus: () => { (flow === 'key' ? key : address).focus() } }
}

export const keySheet = (ctx: SheetContext): Sheet => addSheet(ctx, 'key', KEY_SHEET)
export const localSheet = (ctx: SheetContext): Sheet => addSheet(ctx, 'local', LOCAL_SHEET)

/**
 * The ChatGPT plan: the service's own words, the button that starts the sign-in, the link the person presses to open its page, and what to do when it does not finish. `connection` signs that one in
 * again. How a sign-in ends arrives in a later state; one the host still holds from before this sheet asked is not read.
 */
export function planSheet (ctx: SheetContext, connection?: string): Sheet {
  const plan = ctx.state.signInWords ?? {}
  const message = messageLine()
  const link = h('a', { className: 'btn primary', textContent: PLAN_SHEET.open, target: '_blank', rel: 'noopener noreferrer', hidden: true })
  const button = primary(plan['button'] ?? '', () => { void start() })
  const words = [
    h('p', { className: 'plan-title', textContent: plan['modalTitle'] ?? '' }), h('p', { textContent: plan['modalBody'] ?? '' }), note(plan['sharedLimit'] ?? ''), note(plan['noConversations'] ?? ''),
    h('a', { className: 'link-btn', href: plan['manageUsageUrl'] ?? '', textContent: plan['manageUsage'] ?? '', target: '_blank', rel: 'noopener noreferrer' })
  ]
  let watching = false

  function show (signIn: SignInState): void {
    const waiting = signIn.status === 'waiting'
    const appeared = waiting && link.hidden
    link.hidden = !waiting
    button.hidden = waiting
    button.disabled = false
    if (waiting) link.href = signIn.url
    // The button that had the keyboard is gone: it goes to the link, so Escape and Enter still reach the sheet.
    if (appeared) link.focus()
    message.setAttribute('role', signIn.status === 'failed' ? 'alert' : 'status')
    message.textContent = waiting ? PLAN_SHEET.waiting : signIn.status === 'failed' ? signIn.words : ''
    if (signIn.status === 'done') { watching = false; ctx.connected(PLAN_SHEET.connected) }
    if (signIn.status !== 'waiting') watching = false
  }

  async function start (): Promise<void> {
    message.textContent = ''
    button.disabled = true
    const reply = await ctx.send({ type: 'signIn', ...(connection === undefined ? {} : { connection }) })
    if (!reply.ok) {
      button.disabled = false
      message.setAttribute('role', 'alert')
      message.textContent = refusedWords(reply)
      return
    }
    watching = true
    show(reply.state.signIn)
  }

  // A sign-in already waiting (the page was opened again) is taken up where it is; signing one connection in again starts at once.
  if (ctx.state.signIn.status === 'waiting') { watching = true; show(ctx.state.signIn) } else if (connection !== undefined) void start()

  return {
    element: frame(PLAN_SHEET.title, [note(PLAN_SHEET.how), ...words, note(PLAN_SHEET.fails)], message, [cancelButton(ctx), button, link]),
    focus: () => { (button.hidden ? link : button).focus() },
    update: (state) => { if (watching) show(state.signIn) },
    leave: () => { if (watching) void ctx.send({ type: 'cancelSignIn' }) }
  }
}

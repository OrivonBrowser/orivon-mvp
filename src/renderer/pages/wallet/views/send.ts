// The Send view: an asset, an amount and a recipient that is an address or a name of any installed name system. The recipient is looked up by main after a pause in typing, or at once on
// Enter or when the field is left, and the card under it shows the account in full and who answered before Continue is enabled. The card belongs to the text and the asset in the fields:
// editing either clears it. Continue names the lookup's id and the amount, never an account; the sheets that follow are main's, and this view reads how the send goes until it ends.
// The form is kept as one set of nodes, so a redraw of the page never moves the caret or loses what is typed.
import { h, replaceChildren } from '../../shared/dom.js'
import type { PageContext, WalletView } from '../types.js'
import { NO_ACCOUNTS, refusalWords } from '../words.js'
import { loaded } from './loaded.js'
import { resultCard } from './send-result.js'
import type { Answer } from './send-result.js'
import { LOOKING_UP_WORDS, SEND_PRIVATE_WORDS, SEND_RECHECK_NOTE, beginRefusalWords, lookupRefusalWords, noFromWords, readAmount, sendStatusWords } from './send-words.js'
import type { StatusFace } from './send-words.js'

/** How long typing pauses before a name is looked up, and how often a send's progress is read. */
const PAUSE_MS = 700
const POLL_MS = 500
/** Replies that were not a status, in a row, before the view stops reading how the send goes. */
const MAX_MISSES = 5
/** The longest text main reads as a recipient. */
const MAX_TEXT = 512

interface AssetRow {
  readonly id: string
  readonly unit: string
  readonly decimals: number
  readonly label: string
  readonly chain: string
  readonly code: string
  /** What the sentence of a coin no Account can send calls it. */
  readonly coin: string
}

interface SendContext {
  readonly assets: readonly AssetRow[]
  readonly from: Readonly<Record<string, { readonly label: string, readonly address: string }>>
}

interface Form {
  text: string
  asset: string
  amount: string
  answer: Answer | null
  /** The text and asset the answer was asked for: the card is drawn only while they are the ones in the fields. */
  asked: { readonly text: string, readonly asset: string } | null
  refusal: string | null
  /** A lookup of this text and asset was made since the last edit: the pause and the field being left do not ask again. */
  looked: boolean
  pending: boolean
  /** Counts lookups and edits: a reply that finds a later number is for text that is no longer in the field. */
  turn: number
  running: { readonly id: string, readonly name: string | null } | null
  status: string
  /** The answer was dropped for a reason that asks for a fresh lookup. */
  again: boolean
}

interface Ui {
  readonly root: HTMLElement
  readonly asset: HTMLSelectElement
  readonly to: HTMLInputElement
  readonly amount: HTMLInputElement
  readonly unit: HTMLElement
  readonly from: HTMLElement
  readonly amountNote: HTMLElement
  readonly slot: HTMLElement
  readonly go: HTMLButtonElement
  readonly again: HTMLButtonElement
  readonly status: HTMLElement
  assetIds: string
  slotKey: string
}

const blank = (): Form => ({ text: '', asset: '', amount: '', answer: null, asked: null, refusal: null, looked: false, pending: false, turn: 0, running: null, status: '', again: false })

const context = loaded<SendContext>(async (ctx) => {
  const reply = await ctx.request<{ ok?: boolean, assets?: unknown, from?: unknown }>('send.context')
  if (reply.ok === false || !Array.isArray(reply.assets) || typeof reply.from !== 'object' || reply.from === null) return null
  return { assets: reply.assets as AssetRow[], from: reply.from as SendContext['from'] }
})

let form = blank()
let ui: Ui | null = null
let here: PageContext | null = null
let known: SendContext | null = null
let pause: ReturnType<typeof setTimeout> | undefined
let poller: ReturnType<typeof setTimeout> | undefined
let misses = 0

const assetNow = (): AssetRow | undefined => known?.assets.find((asset) => asset.id === form.asset)

function answerOf (reply: Record<string, unknown>): Answer | null {
  const { id, text, account, by, proven, block, kind } = reply
  if (typeof id !== 'string' || typeof text !== 'string' || typeof account !== 'string' || typeof proven !== 'boolean' || typeof kind !== 'string') return null
  return { id, text, account, proven, kind, ...(typeof by === 'string' ? { by } : {}), ...(typeof block === 'number' ? { block } : {}) }
}

/** The sentence for a reply that is no answer: the code main refused with, or the page's plain refusal. */
function refusalOf (reply: Record<string, unknown>, text: string, asset: AssetRow): string {
  // A refusal of the typed text carries its sentence: main's, or the one the Crypto of the coin wrote.
  if (typeof reply['refused'] === 'string') return typeof reply['words'] === 'string' ? reply['words'] : lookupRefusalWords(reply['refused'], text, asset)
  const words = refusalWords(reply)
  return words === null || words === '' ? lookupRefusalWords('', text, asset) : words
}

/** The text or the asset changed: whatever was found, asked or said about the old one is gone. */
function edited (): void {
  clearTimeout(pause)
  form.answer = null
  form.asked = null
  form.refusal = null
  form.looked = false
  form.pending = false
  form.again = false
  form.turn += 1
  if (form.running === null) form.status = ''
}

function schedule (): void {
  clearTimeout(pause)
  if (form.text.trim() === '') return
  pause = setTimeout(() => { void lookUp(false) }, PAUSE_MS)
}

/** Whether the card is for what the fields hold now: the only time Continue may be pressed. */
const ready = (): boolean => form.answer !== null && form.asked?.text === form.text && form.asked.asset === form.asset

async function lookUp (explicit: boolean): Promise<void> {
  clearTimeout(pause)
  const row = assetNow()
  const { text, asset } = form
  if (ui === null || here === null || row === undefined || text.trim() === '' || form.running !== null) return
  if (!explicit && form.looked) return
  form.looked = true
  form.pending = true
  form.answer = null
  form.asked = null
  form.refusal = null
  form.again = false
  form.turn += 1
  const turn = form.turn
  paint()
  const reply = await here.request<Record<string, unknown>>('send.lookup', { text, asset })
  if (turn !== form.turn || ui === null) return
  form.pending = false
  const answer = answerOf(reply)
  if (answer === null) form.refusal = refusalOf(reply, text, row)
  else {
    form.answer = answer
    form.asked = { text, asset }
  }
  paint()
}

async function begin (): Promise<void> {
  const { answer } = form
  if (answer === null || !ready() || here === null || form.running !== null) return
  const name = answer.kind === 'typed' ? null : answer.text
  form.status = ''
  form.running = { id: '', name }
  paint()
  const reply = await here.request<Record<string, unknown>>('send.begin', { id: answer.id, asset: form.asset, amount: form.amount })
  if (ui === null) return
  if (typeof reply['sendId'] === 'string') {
    form.running = { id: reply['sendId'], name }
    form.status = sendStatusWords({ status: 'asking' }, name)
    misses = 0
    paint()
    poll()
    return
  }
  form.running = null
  const refused = typeof reply['refused'] === 'string' ? reply['refused'] : ''
  const words = refusalWords(reply)
  form.status = refused !== '' || words === null || words === '' ? beginRefusalWords(refused) : words
  if (refused === 'stale') {
    form.answer = null
    form.asked = null
    form.looked = false
    form.again = true
  }
  paint()
}

function poll (): void {
  clearTimeout(poller)
  poller = setTimeout(() => { void tick() }, POLL_MS)
}

/** Reads where the send is; a send that is still asking or paying is read again, any other status ends it. */
async function tick (): Promise<void> {
  const running = form.running
  if (running === null || here === null || ui === null) return
  const reply = await here.request<Partial<StatusFace> & { ok?: boolean }>('send.status', { sendId: running.id })
  if (form.running !== running || ui === null) return
  if (typeof reply.status !== 'string') {
    misses += 1
    if (misses < MAX_MISSES) {
      poll()
      return
    }
  }
  const status: StatusFace = typeof reply.status === 'string' ? { status: reply.status, ...(typeof reply.txid === 'string' ? { txid: reply.txid } : {}) } : { status: 'failed' }
  misses = 0
  form.status = sendStatusWords(status, running.name)
  if (status.status === 'asking' || status.status === 'paying') {
    paint()
    poll()
    return
  }
  form.running = null
  if (status.status === 'paid' || status.status === 'unknown') {
    form.answer = null
    form.asked = null
    form.looked = false
    form.amount = ''
  } else if (status.status === 'changed' || status.status === 'unread' || status.status === 'expired') {
    form.answer = null
    form.asked = null
    form.looked = false
    form.again = true
  }
  paint()
}

function stopAll (): void {
  clearTimeout(pause)
  clearTimeout(poller)
}

/** A field shows what the form holds, and a field the person is typing in is left as it is. */
function show (field: HTMLInputElement | HTMLSelectElement, value: string): void {
  if (field.value !== value) field.value = value
}

function paint (): void {
  const row = assetNow()
  if (ui === null || here === null || known === null || row === undefined) return
  const busy = form.running !== null
  for (const field of [ui.asset, ui.to, ui.amount]) field.disabled = busy
  show(ui.asset, form.asset)
  show(ui.to, form.text)
  show(ui.amount, form.amount)
  ui.unit.textContent = row.unit
  const from = known.from[row.code]
  replaceChildren(ui.from,
    from === undefined ? noFromWords(row) : 'From ',
    from === undefined ? null : h('strong', { textContent: from.label }),
    from === undefined ? null : ' ',
    from === undefined ? null : h('span', { className: 'addr', textContent: from.address }))
  const amount = readAmount(form.amount, row)
  ui.amountNote.textContent = amount.ok ? '' : amount.words ?? ''
  const key = form.pending ? 'pending' : form.answer !== null ? `answer:${form.answer.id}` : form.refusal !== null ? `refusal:${form.refusal}` : ''
  if (key !== ui.slotKey) {
    ui.slotKey = key
    replaceChildren(ui.slot,
      form.pending ? h('p', { className: 'muted send-pending', textContent: LOOKING_UP_WORDS }) : null,
      form.answer === null || form.pending ? null : resultCard(form.answer, here),
      form.refusal === null || form.pending ? null : h('p', { className: 'form-error send-refusal', role: 'alert', textContent: form.refusal }))
  }
  ui.go.disabled = !(ready() && amount.ok && from !== undefined && !busy)
  ui.again.hidden = !form.again
  ui.status.textContent = form.status
}

function assetOptions (held: SendContext): void {
  if (ui === null) return
  const ids = held.assets.map((asset) => asset.id).join(',')
  if (ui.assetIds === ids) return
  ui.assetIds = ids
  replaceChildren(ui.asset, ...held.assets.map((asset) => h('option', { value: asset.id, textContent: asset.label })))
  if (!held.assets.some((asset) => asset.id === form.asset)) {
    form.asset = held.assets[0]?.id ?? ''
    edited()
  }
}

function build (): Ui {
  const asset = h('select', { className: 'select', id: 'send-asset' })
  asset.dataset['focus'] = 'send-asset'
  const amount = h('input', { className: 'text', id: 'send-amount', type: 'text', inputMode: 'decimal', placeholder: '0.0', autocomplete: 'off', spellcheck: false, maxLength: 80 })
  amount.dataset['focus'] = 'send-amount'
  const to = h('input', { className: 'text', id: 'send-to', type: 'text', placeholder: 'Address or name, such as alice.eth', autocomplete: 'off', spellcheck: false, maxLength: MAX_TEXT })
  to.setAttribute('autocapitalize', 'off')
  to.dataset['focus'] = 'send-to'
  const unit = h('span', { className: 'send-unit' })
  const from = h('p', { className: 'send-from' })
  const amountNote = h('p', { className: 'form-error send-amount-note', role: 'alert' })
  const slot = h('div', { className: 'send-slot' })
  slot.setAttribute('aria-live', 'polite')
  const go = h('button', { className: 'btn primary', id: 'send-continue', type: 'button', textContent: 'Continue', disabled: true })
  go.dataset['focus'] = 'send-continue'
  const again = h('button', { className: 'btn', type: 'button', textContent: 'Look up again', hidden: true })
  again.dataset['focus'] = 'send-again'
  const status = h('p', { className: 'send-status', role: 'status' })
  const root = h('div', { className: 'send' },
    h('div', { className: 'view-head' }, h('h2', { textContent: 'Send' })),
    from,
    h('label', { className: 'field' }, h('span', { textContent: 'Asset' }), asset),
    h('label', { className: 'field' }, h('span', { textContent: 'Amount' }), h('div', { className: 'send-amount' }, amount, unit)),
    amountNote,
    h('label', { className: 'field' }, h('span', { textContent: 'To' }), to),
    slot,
    h('div', { className: 'create-actions' }, go, again),
    status,
    h('p', { className: 'muted send-recheck', textContent: SEND_RECHECK_NOTE }))
  asset.addEventListener('change', () => { form.asset = asset.value; edited(); schedule(); paint() })
  to.addEventListener('input', () => { form.text = to.value; edited(); schedule(); paint() })
  to.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); void lookUp(true) } })
  to.addEventListener('blur', () => { void lookUp(false) })
  amount.addEventListener('input', () => { form.amount = amount.value; paint() })
  go.addEventListener('click', () => { void begin() })
  again.addEventListener('click', () => { void lookUp(true) })
  return { root, asset, to, amount, unit, from, amountNote, slot, go, again, status, assetIds: '', slotKey: '' }
}

export const sendView: WalletView = {
  render (content, _place, ctx) {
    here = ctx
    if (ctx.isPrivate) {
      replaceChildren(content, h('div', { className: 'private-note' }, h('h2', { textContent: 'Send' }), h('p', { className: 'private-words', textContent: SEND_PRIVATE_WORDS })))
      return
    }
    known = context.read(ctx)
    if (known === null) {
      replaceChildren(content, h('div', { className: 'view-head' }, h('h2', { textContent: 'Send' })), h('p', { className: 'muted', textContent: 'Reading what can be sent...' }))
      return
    }
    if (Object.keys(known.from).length === 0) {
      replaceChildren(content, h('div', { className: 'view-head' }, h('h2', { textContent: 'Send' })), h('p', { className: 'empty', textContent: NO_ACCOUNTS }))
      return
    }
    ui ??= build()
    assetOptions(known)
    if (content.firstElementChild !== ui.root || content.childElementCount !== 1) replaceChildren(content, ui.root)
    paint()
  },
  leave () {
    stopAll()
    context.reset()
    form = blank()
    ui = null
    known = null
    misses = 0
  }
}

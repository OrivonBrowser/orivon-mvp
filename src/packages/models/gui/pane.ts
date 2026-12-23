// The page: the person's model connections in the order the host asks them, how each is doing and what it answered today, the sheets that connect each kind, and the one switch about who pays. It is
// drawn from the states the host sends and draws again only the rows whose words changed, so a sheet being filled in survives a change made elsewhere.
import { keysLeftWords } from '../gui-wire.js'
import type { ModelsAnswer, ModelsState } from '../gui-wire.js'
import type { ChoiceChange } from './choice-view.js'
import type { Ask, ModelsClient } from './client.js'
import { focusOn, h, redrawKeepingFocus } from './dom.js'
import { diffRows, rowModels } from './row-model.js'
import type { RowAction, RowModel } from './row-model.js'
import { modelRow } from './row-view.js'
import type { RowHandlers } from './row-view.js'
import { keySheet, localSheet, planSheet } from './sheets.js'
import type { Sheet, SheetContext } from './sheets.js'
import { ADD_BUTTONS, FALLBACK_TITLE, FALLBACK_WORDS, MODELS_BLURB, MOVED_SEEN, NO_MODELS_HOW, NO_MODELS_TITLE, PAGE_TITLE, movedLines, movedWords, refusedWords, removedWords } from './words.js'

type SheetName = keyof typeof ADD_BUTTONS

const SHEETS: Readonly<Record<SheetName, (ctx: SheetContext, connection?: string) => Sheet>> = { key: keySheet, local: localSheet, plan: planSheet }

export class ModelsPane {
  readonly element: HTMLElement
  private state: ModelsState | undefined
  private open: { readonly name: SheetName, readonly sheet: Sheet } | null = null
  private readonly drawn = new Map<string, { readonly signature: string, readonly element: HTMLElement }>()
  private readonly asking = new Set<string>()
  private readonly busy = new Set<string>()
  /** What the host refused the last choice of a connection with, until the next choice. */
  private readonly refusals = new Map<string, string>()
  /** The choices being sent for a connection, one after the other, so that the last change made is the one the host holds. */
  private readonly choosing = new Map<string, Promise<void>>()
  /** How many choices of a connection the host has answered: each one draws the row again, so a select the person changed and the host refused goes back to what it holds. */
  private readonly answered = new Map<string, number>()
  private readonly buttons = h('div', { className: 'models-add', role: 'group' })
  private readonly notice = h('div', { className: 'banner info', role: 'status', hidden: true })
  /** What the move of an earlier version's connections left to say, until the person has read it. */
  private readonly moved = h('div', { className: 'models-moved', hidden: true })
  private readonly left = h('div', { className: 'banner error', role: 'alert', hidden: true })
  private readonly slot = h('div', { className: 'models-sheet' })
  private readonly empty = h('div', { className: 'empty-state', hidden: true }, h('strong', { textContent: NO_MODELS_TITLE }), h('p', { className: 'muted', textContent: NO_MODELS_HOW }))
  private readonly rows = h('ul', { className: 'rows model-rows', role: 'list', hidden: true })
  private readonly paid = h('input', { type: 'checkbox', disabled: true })
  private readonly live = h('p', { className: 'visually-hidden', role: 'status' })

  constructor (private readonly client: ModelsClient) {
    this.rows.setAttribute('aria-label', 'Model connections, in the order they are asked')
    this.live.setAttribute('aria-live', 'polite')
    this.paid.setAttribute('aria-label', FALLBACK_TITLE)
    this.paid.dataset['focus'] = 'models:paid'
    this.paid.addEventListener('change', () => { void this.setPaid(this.paid.checked) })
    this.slot.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); this.dismissSheet() } })
    const head = h('div', { className: 'models-head' }, h('h1', { textContent: PAGE_TITLE }), h('p', { className: 'blurb', textContent: MODELS_BLURB }))
    const fallback = h('section', { className: 'models-fallback' }, h('label', { className: 'check' }, this.paid, h('span', { className: 'models-fallback-text' }, h('strong', { textContent: FALLBACK_TITLE }), h('span', { className: 'muted', textContent: FALLBACK_WORDS }))))
    // The banner of the keys still to delete is wrapped: a test reads the page's notice as the banner that is its direct child.
    this.element = h('div', { className: 'models' }, head, this.buttons, this.notice, this.moved, h('div', {}, this.left), this.slot, this.empty, this.rows, fallback, this.live)
    client.onState((state) => { this.apply(state) })
  }

  /** Reads the state once; what the host sends later arrives by itself. */
  async start (): Promise<void> {
    if (await this.client.state() === undefined && this.state === undefined) this.say(refusedWords(undefined), 'error')
  }

  private apply (state: ModelsState): void {
    const first = this.state === undefined
    this.state = state
    if (first) this.say(null)
    this.open?.sheet.update?.(state)
    this.render()
  }

  private say (words: string | null, tone: 'info' | 'ok' | 'error' = 'info'): void {
    this.notice.hidden = words === null
    this.notice.className = `banner ${tone}`
    this.notice.setAttribute('role', tone === 'error' ? 'alert' : 'status')
    this.notice.textContent = words ?? ''
  }

  /** Takes the sheet away and draws the button that opened it as it was. */
  private closeSheet (): void {
    const was = this.open
    this.open = null
    this.slot.replaceChildren()
    if (was !== null) this.render()
  }

  /** The person left the sheet: what it started stops, and the keyboard goes back to the button that opened it. */
  private dismissSheet (): void {
    const was = this.open
    this.closeSheet()
    if (was === null) return
    was.sheet.leave?.()
    focusOn(this.element, `models:add:${was.name}`, false)
  }

  private openSheet (name: SheetName, connection?: string): void {
    const state = this.state
    if (state === undefined) return
    this.say(null)
    if (this.open?.name === name && connection === undefined) { this.open.sheet.focus(); return }
    const sheet = SHEETS[name]({
      send: this.client.send,
      state,
      close: () => { this.dismissSheet() },
      connected: (words) => { this.closeSheet(); this.say(words, 'ok') }
    }, connection)
    this.open = { name, sheet }
    this.slot.replaceChildren(sheet.element)
    this.render()
    sheet.focus()
  }

  private addButton (name: SheetName, full: boolean): HTMLElement {
    const button = h('button', { className: this.open?.name === name ? 'btn primary' : 'btn', type: 'button', textContent: ADD_BUTTONS[name], disabled: full, onclick: () => { this.openSheet(name) } })
    button.setAttribute('aria-expanded', String(this.open?.name === name))
    button.dataset['focus'] = `models:add:${name}`
    return button
  }

  private async setPaid (on: boolean): Promise<void> {
    const reply = await this.client.send({ type: 'paid', on })
    if (!reply.ok) { this.paid.checked = !on; this.say(refusedWords(reply), 'error') }
  }

  private readonly handlers: RowHandlers = {
    confirming: (id) => this.asking.has(id),
    busy: (id) => this.busy.has(id),
    move: (id, direction) => { void this.move(id, direction) },
    act: (id, action) => { this.act(id, action) },
    ask: (id) => { this.asking.add(id); this.render(); focusOn(this.element, `model:${id}:keep`, true) },
    cancel: (id) => { this.asking.delete(id); this.render(); focusOn(this.element, `model:${id}:remove`, false) },
    remove: (id) => { void this.remove(id) },
    choose: (id, change) => { void this.choose(id, change) },
    refusal: (id) => this.refusals.get(id) ?? ''
  }

  /** Runs one request for a row: its buttons wait, and a refusal is said in words. */
  private async request (id: string, ask: Ask): Promise<ModelsAnswer> {
    this.busy.add(id)
    this.say(null)
    this.render()
    const reply = await this.client.send(ask)
    this.busy.delete(id)
    if (!reply.ok) this.say(refusedWords(reply), 'error')
    this.render()
    return reply
  }

  private async move (id: string, direction: 'up' | 'down'): Promise<void> {
    if (!(await this.request(id, { type: 'order', connection: id, direction })).ok) return
    const rows = this.state?.rows ?? []
    const at = rows.findIndex((row) => row.id === id)
    const row = rows[at]
    if (row !== undefined) this.live.textContent = movedWords(row.name, at + 1, rows.length)
  }

  private act (id: string, action: Exclude<RowAction, 'remove'>): void {
    // Signing in again is the plan's sheet, which starts at once and gives the page to press.
    if (action === 'signIn') { this.openSheet('plan', id); return }
    void this.request(id, action === 'turnOn' || action === 'turnOff' ? { type: 'change', connection: id, on: action === 'turnOn' } : { type: action, connection: id })
  }

  private async remove (id: string): Promise<void> {
    const name = this.state?.rows.find((row) => row.id === id)?.name ?? 'The connection'
    this.asking.delete(id)
    if ((await this.request(id, { type: 'remove', connection: id })).ok) this.say(removedWords(name), 'ok')
  }

  /** Sends one change of the choice of a connection after the ones sent before it. */
  private choose (id: string, change: ChoiceChange): Promise<void> {
    const sent = (this.choosing.get(id) ?? Promise.resolve()).then(async () => {
      this.refusals.delete(id)
      const reply = await this.client.send({ type: 'choose', connection: id, ...change })
      if (!reply.ok) this.refusals.set(id, refusedWords(reply))
      this.answered.set(id, (this.answered.get(id) ?? 0) + 1)
      this.render()
    })
    this.choosing.set(id, sent)
    return sent.finally(() => { if (this.choosing.get(id) === sent) this.choosing.delete(id) })
  }

  private signatureOf (model: RowModel): string {
    return `${model.signature}|${this.asking.has(model.id) ? 'asking' : ''}|${this.busy.has(model.id) ? 'busy' : ''}|${this.refusals.get(model.id) ?? ''}|${String(this.answered.get(model.id) ?? 0)}`
  }

  /** Draws what the state says: only the rows whose words changed are made again. */
  private render (): void {
    const state = this.state
    if (state === undefined) return
    redrawKeepingFocus(this.element, () => {
      this.buttons.replaceChildren(this.addButton('key', state.full), this.addButton('local', state.full), ...(state.canSignIn ? [this.addButton('plan', state.full)] : []))
      const models = rowModels(state.rows, Date.now())
      const diff = diffRows(new Map([...this.drawn].map(([id, entry]) => [id, entry.signature])), models.map((model) => ({ id: model.id, signature: this.signatureOf(model) })))
      for (const id of diff.gone) { this.drawn.get(id)?.element.remove(); this.drawn.delete(id); this.asking.delete(id); this.busy.delete(id); this.refusals.delete(id); this.answered.delete(id) }
      models.forEach((model, at) => {
        let entry = this.drawn.get(model.id)
        if (diff.make.includes(model.id)) {
          entry?.element.remove()
          entry = { signature: this.signatureOf(model), element: modelRow(model, this.handlers) }
          this.drawn.set(model.id, entry)
        }
        if (entry !== undefined && this.rows.children[at] !== entry.element) this.rows.insertBefore(entry.element, this.rows.children[at] ?? null)
      })
      const moved = movedLines(state.moved)
      this.moved.hidden = moved.length === 0
      this.moved.replaceChildren(...(moved.length === 0 ? [] : [h('div', { className: 'banner info', role: 'status' }, ...moved.map((line) => h('p', { textContent: line })), h('button', { className: 'btn', type: 'button', textContent: MOVED_SEEN, onclick: () => { void this.client.send({ type: 'movedSeen' }) } }))]))
      this.rows.hidden = models.length === 0
      this.empty.hidden = models.length !== 0
      this.paid.disabled = false
      this.paid.checked = state.paid
      this.left.hidden = state.keysLeft === 0
      this.left.textContent = state.keysLeft === 0 ? '' : keysLeftWords(state.keysLeft)
    })
  }
}

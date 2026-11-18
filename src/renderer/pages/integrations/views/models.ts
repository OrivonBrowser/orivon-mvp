// The Models page: the person's model connections in the order `LLM_0_1` asks them, how each is doing and what it answered today, the sheets that
// connect each kind, and the one setting about who pays. It is made once and kept across the page's redraws, so a sheet being filled in survives
// a change made elsewhere. It follows `models.changed` itself and draws again only the rows whose words changed.
import { h, replaceChildren } from '../../shared/dom.js'
import { redrawKeepingFocus } from '../../shared/keep-focus.js'
import { CHOICE_WORDS, FALLBACK_TITLE, FALLBACK_WORDS, MODELS_BLURB, NO_MODELS_HOW, NO_MODELS_TITLE, OTHERS_WORDS, PRIVATE_WORDS, movedWords, refusedWords } from '../model-words.js'
import { ModelsClient } from '../models-client.js'
import type { ModelsList } from '../models-client.js'
import { diffRows, rowModels } from '../models-model.js'
import type { RowAction, RowModel } from '../models-model.js'
import type { PageView } from '../types.js'
import type { ChoiceChange } from './model-choice.js'
import { modelRow } from './model-rows.js'
import type { RowHandlers } from './model-rows.js'
import { claudeSheet, keySheet, localSheet, planSheet } from './model-sheets.js'
import type { Sheet, SheetContext } from './model-sheets.js'

type SheetName = 'key' | 'local' | 'plan' | 'claude'

const SHEETS: Readonly<Record<SheetName, (ctx: SheetContext) => Sheet>> = { key: keySheet, local: localSheet, plan: planSheet, claude: claudeSheet }

export class ModelsPane {
  readonly element: HTMLElement
  private list: ModelsList | undefined
  private active = false
  private reading: Promise<void> | null = null
  private again = false
  private subscribed = false
  private open: { readonly name: SheetName, readonly sheet: Sheet } | null = null
  private readonly drawn = new Map<string, { readonly signature: string, readonly element: HTMLElement }>()
  private readonly asking = new Set<string>()
  private readonly busy = new Set<string>()
  /** The connections whose program is being asked for its models again. */
  private readonly detecting = new Set<string>()
  /** What main refused the last choice of a connection with, until the next choice. */
  private readonly refusals = new Map<string, string>()
  /** The choices being sent for a connection, one after the other, so that the last change made is the one main holds. */
  private readonly choosing = new Map<string, Promise<void>>()
  /** How many choices of a connection main has answered: each one draws the row again from the list, even when the list is as it was, so a select the person changed and main refused goes back to what main holds. */
  private readonly answered = new Map<string, number>()
  private readonly head = h('div', { className: 'models-head' })
  private readonly buttons = h('div', { className: 'models-add', role: 'group' })
  private readonly notice = h('div', { className: 'banner info', role: 'status', hidden: true })
  private readonly slot = h('div', { className: 'models-sheet' })
  private readonly empty = h('div', { className: 'empty-state compact', hidden: true }, h('strong', { textContent: NO_MODELS_TITLE }), h('p', { className: 'muted', textContent: NO_MODELS_HOW }))
  private readonly rows = h('ul', { className: 'rows model-rows', role: 'list', hidden: true })
  private readonly others = h('p', { className: 'muted models-others', hidden: true })
  private readonly privateNote = h('p', { className: 'muted models-private', hidden: true, textContent: PRIVATE_WORDS })
  private readonly fallback = h('input', { type: 'checkbox' })
  private readonly live = h('p', { className: 'visually-hidden', role: 'status' })

  constructor (private readonly client: ModelsClient = new ModelsClient()) {
    this.rows.setAttribute('aria-label', 'Model connections, in the order they are asked')
    this.live.setAttribute('aria-live', 'polite')
    this.fallback.setAttribute('aria-label', FALLBACK_TITLE)
    this.fallback.dataset['focus'] = 'models:fallback'
    this.fallback.addEventListener('change', () => { void this.setFallback(this.fallback.checked) })
    this.slot.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); this.dismissSheet() } })
    this.head.append(h('h2', { className: 'type-title', textContent: 'Models' }), h('p', { className: 'type-blurb', textContent: MODELS_BLURB }))
    const fallback = h('section', { className: 'models-fallback' }, h('label', { className: 'check' }, this.fallback, h('span', { className: 'models-fallback-text' }, h('strong', { textContent: FALLBACK_TITLE }), h('span', { className: 'muted', textContent: FALLBACK_WORDS }))))
    this.element = h('div', { className: 'models' }, this.head, this.buttons, this.notice, this.slot, this.empty, this.rows, this.others, this.privateNote, fallback, this.live)
  }

  /** Puts the page in `root` if it is not there, and reads the connections again. */
  mount (root: HTMLElement): void {
    this.active = true
    if (this.element.parentElement !== root) replaceChildren(root, this.element)
    if (!this.subscribed) {
      this.subscribed = true
      this.client.onChange(() => { void this.load() })
    }
    void this.load()
  }

  /** The page is left: a sheet that was being filled in goes with the key typed in it. */
  unmount (): void {
    this.active = false
    this.closeSheet()
  }

  /** Reads the list and draws it. Changes that arrive meanwhile are folded into one more read, and a caller waits for the read that follows its own. */
  load (): Promise<void> {
    if (this.reading !== null) { this.again = true; return this.reading }
    const reading = this.readUntilSettled().finally(() => { this.reading = null })
    this.reading = reading
    return reading
  }

  private async readUntilSettled (): Promise<void> {
    try {
      do {
        this.again = false
        const list = await this.client.list()
        if (list !== undefined) this.list = list
        if (this.active) this.render()
      } while (this.again)
    } catch {
      // The list stays as it was drawn.
    }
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
    if (was !== null && this.active) this.render()
  }

  /** The person left the sheet: the keyboard goes back to the button that opened it. */
  private dismissSheet (): void {
    const name = this.open?.name
    this.closeSheet()
    if (name !== undefined) this.focusOn(`models:add:${name}`, false)
  }

  private openSheet (name: SheetName): void {
    const list = this.list
    if (list === undefined) return
    this.say(null)
    if (this.open?.name === name) { this.open.sheet.focus(); return }
    const sheet = SHEETS[name]({
      client: this.client,
      list,
      close: () => { this.dismissSheet() },
      connected: (words) => { this.closeSheet(); this.say(words, 'ok'); void this.load() }
    })
    this.open = { name, sheet }
    this.slot.replaceChildren(sheet.element)
    this.render()
    sheet.focus()
  }

  private addButton (name: SheetName, label: string, full: boolean): HTMLElement {
    const button = h('button', { className: this.open?.name === name ? 'btn primary' : 'btn', type: 'button', textContent: label, disabled: full, onclick: () => { this.openSheet(name) } })
    button.setAttribute('aria-expanded', String(this.open?.name === name))
    button.dataset['focus'] = `models:add:${name}`
    return button
  }

  private async setFallback (on: boolean): Promise<void> {
    const reply = await this.client.send('setFallback', { on })
    if (reply?.ok !== true) { this.fallback.checked = !on; this.say(refusedWords(reply), 'error') }
  }

  private readonly handlers: RowHandlers = {
    confirming: (id) => this.asking.has(id),
    busy: (id) => this.busy.has(id),
    move: (id, direction) => { void this.move(id, direction) },
    act: (id, action) => { void this.act(id, action) },
    ask: (id) => { this.asking.add(id); this.render(); this.focusOn(`model:${id}:keep`, true) },
    cancel: (id) => { this.asking.delete(id); this.render(); this.focusOn(`model:${id}:remove`, false) },
    remove: (id) => { void this.remove(id) },
    choose: (id, change) => { void this.choose(id, change) },
    detect: (id) => { void this.detect(id) },
    detecting: (id) => this.detecting.has(id),
    refusal: (id) => this.refusals.get(id) ?? ''
  }

  /** Runs one request for a row: its buttons wait, the row is drawn again from the answer, and a refusal is said in words. */
  private async request (id: string, type: string, body: object): Promise<boolean> {
    this.busy.add(id)
    this.say(null)
    this.render()
    const reply = await this.client.send(type, { ...body, id })
    this.busy.delete(id)
    if (reply?.ok !== true) this.say(refusedWords(reply), 'error')
    await this.load()
    return reply?.ok === true
  }

  private async move (id: string, direction: 'up' | 'down'): Promise<void> {
    if (!await this.request(id, 'move', { direction })) return
    const rows = this.list?.rows ?? []
    const at = rows.findIndex((row) => row.id === id)
    const row = rows[at]
    if (row !== undefined) this.live.textContent = movedWords(row.name, at + 1, rows.length)
  }

  private async act (id: string, action: Exclude<RowAction, 'remove'>): Promise<void> {
    await this.request(id, action === 'signIn' ? 'signInAgain' : action === 'resume' ? 'resume' : 'check', {})
  }

  private async remove (id: string): Promise<void> {
    const name = this.list?.rows.find((row) => row.id === id)?.name ?? 'The connection'
    this.asking.delete(id)
    if (await this.request(id, 'remove', {})) this.say(`Removed ${name}.`, 'ok')
  }

  /** Sends one change of the choice of a connection after the ones sent before it. The row is drawn again from the list that follows, whatever main answered. */
  private choose (id: string, change: ChoiceChange): Promise<void> {
    const sent = (this.choosing.get(id) ?? Promise.resolve()).then(async () => {
      this.refusals.delete(id)
      const reply = await this.client.send('choose', { ...change, connectionId: id }).catch(() => undefined)
      if (reply?.ok !== true) this.refusals.set(id, refusedWords(reply))
      this.answered.set(id, (this.answered.get(id) ?? 0) + 1)
      await this.load()
    })
    this.choosing.set(id, sent)
    return sent.finally(() => { if (this.choosing.get(id) === sent) this.choosing.delete(id) })
  }

  /** Asks the person's Claude Code for its models again; the button waits, and the list that follows says what it answered. */
  private async detect (id: string): Promise<void> {
    if (this.detecting.has(id)) return
    this.detecting.add(id)
    this.refusals.delete(id)
    this.render()
    const reply = await this.client.send('detectAgain').catch(() => undefined)
    this.detecting.delete(id)
    if (reply?.ok === true) this.live.textContent = CHOICE_WORDS.detected
    else this.refusals.set(id, refusedWords(reply))
    await this.load()
    this.focusOn(`model:${id}:detect`, false)
  }

  /** Puts the keyboard on a control of the page: the safe answer of a question, scrolled into view, or the button that asked it. */
  private focusOn (key: string, scroll: boolean): void {
    this.element.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`)?.focus({ preventScroll: !scroll })
  }

  private signatureOf (model: RowModel): string {
    return `${model.signature}|${this.asking.has(model.id) ? 'asking' : ''}|${this.busy.has(model.id) ? 'busy' : ''}|${this.detecting.has(model.id) ? 'detecting' : ''}|${this.refusals.get(model.id) ?? ''}|${String(this.answered.get(model.id) ?? 0)}`
  }

  /** Draws what the list says: only the rows whose words changed are made again. */
  private render (): void {
    const list = this.list
    if (list === undefined) return
    redrawKeepingFocus(this.element, () => {
      const full = list.full
      this.buttons.replaceChildren(
        this.addButton('key', 'Add an API key', full),
        this.addButton('local', 'Add a server on this computer', full),
        ...(list.canSignIn ? [this.addButton('plan', 'Add your ChatGPT plan', full)] : []),
        ...(list.canClaude && !list.claudeConnected ? [this.addButton('claude', 'Connect your Claude Code', full)] : []))
      const models = rowModels(list, Date.now())
      const diff = diffRows(new Map([...this.drawn].map(([id, entry]) => [id, entry.signature])), models.map((model) => ({ id: model.id, signature: this.signatureOf(model) })))
      for (const id of diff.gone) { this.drawn.get(id)?.element.remove(); this.drawn.delete(id); this.asking.delete(id); this.busy.delete(id); this.detecting.delete(id); this.refusals.delete(id); this.answered.delete(id) }
      models.forEach((model, at) => {
        let entry = this.drawn.get(model.id)
        if (diff.make.includes(model.id)) {
          entry?.element.remove()
          entry = { signature: this.signatureOf(model), element: modelRow(model, this.handlers) }
          this.drawn.set(model.id, entry)
        }
        if (entry !== undefined && this.rows.children[at] !== entry.element) this.rows.insertBefore(entry.element, this.rows.children[at] ?? null)
      })
      this.rows.hidden = models.length === 0
      this.empty.hidden = models.length !== 0
      this.others.hidden = list.others === 0
      this.others.textContent = list.others === 0 ? '' : OTHERS_WORDS(list.others)
      this.privateNote.hidden = !list.isPrivate
      this.fallback.checked = list.fallbackToPerRequest
    })
  }
}

let pane: ModelsPane | null = null

export const modelsView: PageView = {
  render: (root) => {
    pane ??= new ModelsPane()
    pane.mount(root)
  },
  leave: () => { pane?.unmount() }
}

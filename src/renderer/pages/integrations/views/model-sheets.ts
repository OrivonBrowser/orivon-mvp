// The sheet that connects the person's own Claude Code on the Models page. It says what the connection does before it asks for anything, asks main to make it,
// and puts what main refused in main's fixed words.
import { h } from '../../shared/dom.js'
import { CLAUDE_SHEET, claudeFoundWords, refusedWords } from '../model-words.js'
import type { ModelsClient } from '../models-client.js'

export interface SheetContext {
  readonly client: ModelsClient
  readonly close: () => void
  /** The connection was made: the sheet closes and the page says so. */
  readonly connected: (words: string) => void
}

export interface Sheet {
  readonly element: HTMLElement
  readonly focus: () => void
}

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

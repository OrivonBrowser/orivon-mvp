// The recovery phrase on screen: asked for through main, which asks the person first and answers the words only after the
// press. The words live in this module while they are shown and nowhere else: not in an attribute, not in storage, not in
// an address. They go when the person hides them, when the view is left, and after the time main gives.
import { h } from '../../shared/dom.js'
import type { AccountRow, PageContext } from '../types.js'
import { refusalWords } from '../words.js'

export type RevealMode = 'show' | 'backup'

interface Shown {
  readonly id: string
  readonly mode: RevealMode
  readonly words: readonly string[]
  readonly timer: ReturnType<typeof setTimeout>
}

interface RevealReply {
  readonly ok: true
  readonly words: readonly string[]
  readonly hideMs: number
}

const isReveal = (reply: unknown): reply is RevealReply =>
  typeof reply === 'object' && reply !== null && (reply as { ok?: unknown }).ok === true && Array.isArray((reply as { words?: unknown }).words) &&
  typeof (reply as { hideMs?: unknown }).hideMs === 'number'

let shown: Shown | null = null
let status = ''

/** Whether a phrase is on the page now. */
export function isRevealOpen (): boolean {
  return shown !== null
}

/** Drops the words from the page and closes main's window for them. */
export function hideReveal (ctx: PageContext): void {
  if (shown === null) return
  clearTimeout(shown.timer)
  shown = null
  status = ''
  void ctx.request('hide')
}

/** Asks main to show the phrase of `account`; main asks the person. The panel appears under the account when the words arrive. */
export async function startReveal (account: AccountRow, mode: RevealMode, ctx: PageContext): Promise<void> {
  const wasOpen = isRevealOpen()
  hideReveal(ctx)
  if (wasOpen) ctx.repaint()
  const reply = await ctx.request<unknown>('reveal', { id: account.id })
  if (!isReveal(reply)) {
    const words = refusalWords(reply)
    if (words !== null && words !== '') ctx.say(words)
    return
  }
  ctx.say(null)
  shown = { id: account.id, mode, words: reply.words.map(String), timer: setTimeout(() => { hideReveal(ctx); ctx.repaint() }, reply.hideMs) }
  ctx.repaint()
  document.querySelector('.reveal')?.scrollIntoView({ block: 'center' })
}

async function copy (account: AccountRow, ctx: PageContext): Promise<void> {
  const reply = await ctx.request<unknown>('copy', { id: account.id })
  const failure = refusalWords(reply)
  status = failure === null ? 'Copied. It leaves the clipboard in 30 seconds.' : failure
  ctx.repaint()
}

async function wroteItDown (account: AccountRow, ctx: PageContext): Promise<void> {
  const reply = await ctx.request<unknown>('backedUp', { id: account.id })
  const failure = refusalWords(reply)
  if (failure !== null) {
    status = failure
    ctx.repaint()
    return
  }
  hideReveal(ctx)
  ctx.announce(`${account.name} is backed up`)
  ctx.repaint()
}

/** The panel under `account` while its phrase is shown, otherwise null. */
export function revealPanel (account: AccountRow, ctx: PageContext): HTMLElement | null {
  if (shown?.id !== account.id) return null
  const words = h('ol', { className: 'words' }, ...shown.words.map((word, index) =>
    h('li', { className: 'word' }, h('span', { className: 'word-n', textContent: String(index + 1) }), h('span', { className: 'word-w', textContent: word }))))
  const actions = h('div', { className: 'reveal-actions' },
    shown.mode === 'backup' ? h('button', { className: 'btn primary', type: 'button', textContent: 'I wrote it down', onclick: () => { void wroteItDown(account, ctx) } }) : null,
    h('button', { className: 'btn', type: 'button', textContent: 'Copy', onclick: () => { void copy(account, ctx) } }),
    h('button', { className: 'btn', type: 'button', textContent: 'Hide', onclick: () => { hideReveal(ctx); ctx.repaint() } }))
  const lead = shown.mode === 'backup'
    ? 'Write these words down, in this order, and keep them somewhere safe. Anyone who sees them can take what this account holds.'
    : 'Anyone who sees these words can take what this account holds. They hide again by themselves.'
  const panel = h('section', { className: 'reveal' }, h('p', { className: 'reveal-lead', textContent: lead }), words, actions, h('p', { className: 'reveal-status', role: 'status', textContent: status }))
  panel.setAttribute('aria-label', `Recovery phrase of ${account.name}`)
  actions.querySelector<HTMLElement>('.btn')?.setAttribute('data-focus', `reveal:${account.id}`)
  return panel
}

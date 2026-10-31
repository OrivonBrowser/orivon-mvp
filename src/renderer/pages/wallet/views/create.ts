// A new account: main makes the twelve words and keeps them; this panel only shows them. What it sends back is the id main
// gave and a name, never the words, so nothing the page holds can change which phrase is saved.
import { h } from '../../shared/dom.js'
import type { PageContext } from '../types.js'
import { NO_KEYRING, refusalWords } from '../words.js'

interface Creating {
  readonly createId: string
  readonly words: readonly string[]
  label: string
  error: string
}

interface StartReply {
  readonly ok: true
  readonly createId: string
  readonly words: readonly string[]
}

const isStart = (reply: unknown): reply is StartReply =>
  typeof reply === 'object' && reply !== null && (reply as { ok?: unknown }).ok === true && typeof (reply as { createId?: unknown }).createId === 'string' &&
  Array.isArray((reply as { words?: unknown }).words)

let creating: Creating | null = null

/** Drops the words and tells main to forget them. */
export function cancelCreate (ctx: PageContext): void {
  if (creating === null) return
  creating = null
  void ctx.request('createCancel')
}

export async function startCreate (ctx: PageContext): Promise<void> {
  cancelCreate(ctx)
  const reply = await ctx.request<unknown>('createStart')
  if (!isStart(reply)) {
    const words = refusalWords(reply)
    if (words !== null && words !== '') ctx.say(words)
    return
  }
  ctx.say(null)
  creating = { createId: reply.createId, words: reply.words.map(String), label: '', error: '' }
  ctx.repaint()
}

let confirming = false

async function confirm (ctx: PageContext): Promise<void> {
  if (creating === null || confirming) return
  confirming = true
  let reply: unknown
  try {
    reply = await ctx.request<unknown>('createConfirm', { createId: creating.createId, label: creating.label })
  } finally {
    confirming = false
  }
  if (creating === null) return
  const failure = refusalWords(reply)
  if (failure !== null) {
    // The words are gone from main when the id is unknown: the panel cannot be confirmed again, so it closes with its reason said.
    if ((reply as { reason?: unknown }).reason === 'unknown-create') {
      creating = null
      ctx.say(failure)
    } else {
      creating.error = failure
    }
    ctx.repaint()
    return
  }
  creating = null
  ctx.announce('Account created')
  ctx.repaint()
}

export const isCreating = (): boolean => creating !== null

/** The panel while a new account's words are shown, otherwise null. */
export function createPanel (ctx: PageContext): HTMLElement | null {
  if (creating === null) return null
  const open = creating
  const name = h('input', { className: 'text', type: 'text', placeholder: 'Account name (optional)', maxLength: 100, value: open.label, autocomplete: 'off', id: 'create-name' })
  name.setAttribute('aria-label', 'Account name')
  name.dataset['focus'] = 'create-name'
  name.addEventListener('input', () => { open.label = name.value })
  const words = h('ol', { className: 'words' }, ...open.words.map((word, index) =>
    h('li', { className: 'word' }, h('span', { className: 'word-n', textContent: String(index + 1) }), h('span', { className: 'word-w', textContent: word }))))
  const done = h('button', { className: 'btn primary', type: 'button', textContent: 'I wrote it down', disabled: confirming, onclick: () => { void confirm(ctx) } })
  done.dataset['focus'] = 'create-done'
  const cancel = h('button', { className: 'btn', type: 'button', textContent: 'Cancel', onclick: () => { cancelCreate(ctx); ctx.repaint() } })
  cancel.dataset['focus'] = 'create-cancel'
  const panel = h('section', { className: 'create' },
    h('p', { className: 'create-lead', textContent: `A new account gets its own ${String(open.words.length)}-word recovery phrase. Write it down: anyone with these words can take what the account holds.` }),
    ctx.keyring ? null : h('p', { className: 'banner info', textContent: NO_KEYRING }),
    h('label', { className: 'field' }, h('span', { textContent: 'Name' }), name),
    words,
    h('p', { className: 'form-error', role: 'alert', textContent: open.error }),
    h('div', { className: 'create-actions' }, done, cancel))
  panel.setAttribute('aria-label', 'New account')
  return panel
}

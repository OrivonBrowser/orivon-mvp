// The button that opens an installed Account's own page, in the sheet, to add its accounts: on the Account's row in the Accounts list and on its
// own page. Main says whether this window offers it and how many accounts the Account lists, which the button's words follow; the page
// draws nothing for an Account main has not answered for, or one it offers no setup.
import { h } from '../../shared/dom.js'
import { rowKey } from '../model.js'
import type { IntegrationRow, PageContext, Snapshot } from '../types.js'
import { setupWords } from '../wallet-words.js'
import { command } from './command.js'

/** What main last said of each Account, and the snapshot it was last asked against: a new snapshot asks again and the last answer stays drawn meanwhile. */
const known = new Map<string, { readonly snapshot: Snapshot, readonly accounts: number | null }>()
/** The context the buttons were last drawn with, which `askSetupsAgain` asks through. */
let drawnWith: PageContext | null = null

function ask (id: string, ctx: PageContext): void {
  const asked = ctx.snapshot
  known.set(id, { snapshot: asked, accounts: known.get(id)?.accounts ?? null })
  void ctx.request<{ readonly ok: true, readonly accounts: number | null } | { readonly ok: false } | undefined>('setup', { id }).then((answer) => {
    const accounts = answer?.ok === true && typeof answer.accounts === 'number' ? answer.accounts : null
    const before = known.get(id)?.accounts ?? null
    known.set(id, { snapshot: asked, accounts })
    if (before !== accounts) ctx.repaint()
  })
}

/** The button for an installed Account's row, or null: a built-in, an Account main offers no setup, or one main has not yet answered for. */
export function setupButton (row: IntegrationRow, ctx: PageContext, place: string = rowKey(row)): HTMLElement | null {
  if (row.type !== 'account' || row.builtIn) return null
  drawnWith = ctx
  const held = known.get(row.id)
  if (held?.snapshot !== ctx.snapshot) ask(row.id, ctx)
  if (held?.accounts === null || held === undefined) return null
  const words = setupWords(held.accounts)
  const button = h('button', { className: 'btn small', type: 'button', textContent: words, onclick: () => { command(ctx, 'openSetup', { id: row.id }) } })
  button.setAttribute('aria-label', `${words}: ${row.name}`)
  button.dataset['focus'] = `${place}:setup`
  return button
}

/** Asks main again for the Account of `row`, if its button was drawn: the Account's own page does it when a change gives its rows only new marks. */
export function askSetupAgain (row: IntegrationRow, ctx: PageContext): void {
  if (known.has(row.id)) ask(row.id, ctx)
}

/**
 * Asks main again for each Account a button was drawn for, as a new snapshot does. A change that gives rows only new marks keeps the
 * buttons where they stand, and the count can have changed with it (accounts added in the Account's own page); the page is drawn
 * again only when an answer differs.
 */
export function askSetupsAgain (): void {
  const ctx = drawnWith
  if (ctx === null) return
  for (const id of known.keys()) ask(id, ctx)
}

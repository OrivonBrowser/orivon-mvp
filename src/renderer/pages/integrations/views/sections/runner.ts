// 'Node runner': the simple panel a network node may offer to run it, shown on the node's own page. Main says whether this integration
// has one; the button asks main to open it in a sheet over this page, and the integration's page is what the sheet shows.
import { h } from '../../../shared/dom.js'
import type { EntrySection, PageContext, Snapshot } from '../../types.js'
import { command } from '../command.js'

/** What main last said of each integration, and the snapshot it was last asked against: a new snapshot asks again and the last answer stays drawn meanwhile. */
const known = new Map<string, { readonly snapshot: Snapshot, readonly runner: boolean }>()

function ask (id: string, ctx: PageContext): void {
  const asked = ctx.snapshot
  known.set(id, { snapshot: asked, runner: known.get(id)?.runner === true })
  void ctx.request<{ readonly ok: true, readonly runner: boolean } | { readonly ok: false } | undefined>('runner', { id }).then((answer) => {
    const runner = answer?.ok === true && answer.runner
    const before = known.get(id)?.runner === true
    known.set(id, { snapshot: asked, runner })
    if (before !== runner) ctx.repaint()
  })
}

export const runnerSection: EntrySection = {
  id: 'runner',
  title: 'Node runner',
  order: 35,
  render: (rows, ctx) => {
    const first = rows[0]
    if (first === undefined || first.builtIn || first.type !== 'network-node') return null
    const held = known.get(first.id)
    if (held?.snapshot !== ctx.snapshot) ask(first.id, ctx)
    if (held?.runner !== true) return null
    const open = h('button', {
      className: 'btn',
      type: 'button',
      textContent: 'Open node runner',
      onclick: () => { command(ctx, 'openRunner', { id: first.id }) }
    })
    return h('section', { className: 'entry-section', id: 'section-runner' },
      h('h3', { className: 'entry-section-title', textContent: 'Node runner' }),
      h('p', { className: 'entry-line', textContent: 'See how this node is doing and run it, in a simple panel it offers.' }),
      open)
  }
}

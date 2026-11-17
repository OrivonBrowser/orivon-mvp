// The Scores list: its usual rows with, above them, the one switch that says whether the providers that are on are asked
// together. Without a switch in this build (`Snapshot.scoreMix` absent) the list is drawn as any other.
import { h } from '../../shared/dom.js'
import { MIX_TITLE, mixDetail } from '../model.js'
import type { PageContext, TypeView } from '../types.js'
import { command } from './command.js'
import { typeListView } from './type-list.js'

const DETAIL_ID = 'mix-detail'

export function scoresHeader (ctx: PageContext): HTMLElement | null {
  const on = ctx.snapshot.scoreMix
  if (on === undefined) return null
  const input = h('input', {
    type: 'checkbox',
    checked: on,
    onchange: () => { command(ctx, 'setScoreMix', { on: input.checked }) }
  })
  input.setAttribute('aria-label', `${MIX_TITLE} is ${on ? 'on' : 'off'}`)
  input.setAttribute('aria-describedby', DETAIL_ID)
  input.dataset['focus'] = 'scores:mix'
  return h('div', { className: 'scores-header' },
    h('div', { className: 'scores-header-text' },
      h('strong', { className: 'scores-header-title', textContent: MIX_TITLE }),
      h('p', { id: DETAIL_ID, className: 'scores-header-detail', textContent: mixDetail(on) })),
    h('label', { className: 'switch' }, input, h('span', { className: 'track' })))
}

export const scoresView: TypeView = {
  render: (root, info, ctx, place) => {
    typeListView.render(root, info, ctx, place)
    const header = scoresHeader(ctx)
    if (header !== null) root.querySelector('.type-blurb')?.after(header)
  },
  ...(typeListView.leave === undefined ? {} : { leave: typeListView.leave }),
  ...(typeListView.remark === undefined ? {} : { remark: typeListView.remark })
}

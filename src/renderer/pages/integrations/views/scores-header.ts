// The Scores page, under the frame every type has: the PATH a site's level travels, then in one column the switch that says whether the
// providers that are on are asked together and the providers in the order they are asked (the generic list's rows, so each moves,
// switches and keeps its block list as it does everywhere), and in the other what each mark beside an address means. Without a
// switch in this build (`Snapshot.scoreMix` absent) the card is left out and the path reads as mixing off.
import { h, replaceChildren } from '../../shared/dom.js'
import { LEGEND, legendMark } from '../../shared/web3-level-legend.js'
import { MIX_TITLE, mixDetail } from '../model.js'
import { scoresPath } from '../path-model.js'
import { LEGEND_TITLE, PROVIDERS_TITLE, providerCountWords, providersFoot, scoreProviders } from '../scores-model.js'
import type { PageContext, TypeView } from '../types.js'
import { command } from './command.js'
import { pathStrip } from './path-strip.js'
import { typeListView } from './type-list.js'

const DETAIL_ID = 'mix-detail'
const MIX_TITLE_ID = 'scores-mix-title'
const PROVIDERS_TITLE_ID = 'scores-providers-title'
const LEGEND_TITLE_ID = 'scores-legend-title'

/** The card with the one switch that says whether every provider that is on is asked; null without a switch in this build. */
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
  const card = h('section', { className: 'scores-panel scores-header' },
    h('div', { className: 'scores-header-text' },
      h('h3', { id: MIX_TITLE_ID, className: 'scores-header-title cond', textContent: MIX_TITLE }),
      h('p', { id: DETAIL_ID, className: 'scores-header-detail', textContent: mixDetail(on) })),
    h('label', { className: 'switch' }, input, h('span', { className: 'track' })))
  card.setAttribute('aria-labelledby', MIX_TITLE_ID)
  return card
}

function providersCard (list: HTMLElement, ctx: PageContext): HTMLElement {
  const foot = providersFoot(scoreProviders(ctx.snapshot))
  const card = h('section', { className: 'scores-panel scores-providers' },
    h('div', { className: 'scores-sub' },
      h('h3', { id: PROVIDERS_TITLE_ID, className: 'cond', textContent: PROVIDERS_TITLE }),
      h('span', { textContent: providerCountWords(ctx.snapshot) })),
    list,
    foot === null ? null : h('p', { className: 'scores-foot', textContent: foot }))
  card.setAttribute('aria-labelledby', PROVIDERS_TITLE_ID)
  return card
}

function legendCard (): HTMLElement {
  const items = LEGEND.map((entry) => h('li', { className: 'legend-item' },
    h('span', { className: 'legend-mark' }, legendMark(entry), entry.label === null ? null : h('small', { className: 'legend-level', textContent: entry.label })),
    h('span', { className: 'legend-words', textContent: entry.words })))
  const card = h('section', { className: 'scores-panel scores-legend' },
    h('div', { className: 'scores-sub' }, h('h3', { id: LEGEND_TITLE_ID, className: 'cond', textContent: LEGEND_TITLE })),
    h('ul', { className: 'legend-list', role: 'list' }, ...items))
  card.setAttribute('aria-labelledby', LEGEND_TITLE_ID)
  return card
}

export const scoresView: TypeView = {
  render: (root, info, ctx, place) => {
    const list = h('div', { className: 'scores-list' })
    typeListView.render(list, info, ctx, place)
    replaceChildren(root, h('div', { className: 'scores-page' },
      pathStrip(scoresPath(scoreProviders(ctx.snapshot), ctx.snapshot.scoreMix === true)),
      h('div', { className: 'scores-cols' },
        h('div', { className: 'scores-main' }, scoresHeader(ctx), providersCard(list, ctx)),
        legendCard())))
  },
  ...(typeListView.leave === undefined ? {} : { leave: typeListView.leave }),
  ...(typeListView.remark === undefined ? {} : { remark: typeListView.remark })
}

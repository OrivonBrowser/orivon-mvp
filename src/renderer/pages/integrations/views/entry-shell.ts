// An integration's own page: who it is and who offered it, then the sections features add through the registry. The
// rows are the ones the integration has, one for each code, namespace or scheme it answers.
import { h, replaceChildren } from '../../shared/dom.js'
import { letterTile } from '../../shared/letter-tile.js'
import { healthWords } from '../model.js'
import { pathFor } from '../router.js'
import type { EntrySection, IntegrationRow, PageContext, PageView } from '../types.js'

function header (first: IntegrationRow, ctx: PageContext): HTMLElement {
  const back = pathFor({ view: 'type', type: first.type })
  return h('header', { className: 'entry-head' },
    h('a', {
      className: 'link-btn back',
      href: back,
      textContent: 'All integrations of this kind',
      onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(back) }
    }),
    h('div', { className: 'entry-title' },
      letterTile(first.name, 'row-tile', 'div'),
      h('div', null,
        h('h2', { className: 'type-title', textContent: first.name }),
        h('p', { className: 'muted', textContent: first.builtIn ? 'Built in' : `From ${first.site ?? 'a site'}` }),
        h('p', { className: 'muted', textContent: healthWords(first.health) }))))
}

export function entryView (sections: readonly EntrySection[]): PageView {
  return {
    render: (root, place, ctx) => {
      const rows = place.view === 'entry' ? ctx.snapshot.rows.filter((row) => row.id === place.id) : []
      const first = rows[0]
      if (first === undefined) {
        replaceChildren(root,
          h('h2', { className: 'type-title', textContent: 'Integration not found' }),
          h('p', { className: 'muted', textContent: 'It may have been removed.' }))
        return
      }
      replaceChildren(root, header(first, ctx), ...sections.map((section) => section.render(rows, ctx)))
    }
  }
}

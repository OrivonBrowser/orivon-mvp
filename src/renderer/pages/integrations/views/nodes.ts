// The Nodes page: the codes on the left, under the kind of node each is (Price, Network, Chain, AI model, Other), and the chosen code on the right with
// what it serves and its providers in the order they are asked. The code is in the address (`/type/network-node?code=ETH_PRICE_0_1`), so
// one can be linked and Back returns to it; with none, the first listed is chosen. The PATH strip over both reads the chosen code's path.
// The providers are the generic list's rows, with every control they have there (the grip and the keyboard for the order, the switch, the
// menu); this file only lays them out.
import { h } from '../../shared/dom.js'
import { chevronRightIcon, webIcon } from '../../shared/icons.js'
import { coinsIcon, cpuIcon, networkTreeIcon } from '../../shared/integration-icons.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { chosenGroup, codeRuns, countWords, footWords, providersOf } from '../nodes-model.js'
import type { CodeLine, CodeRun } from '../nodes-model.js'
import { pathOfGroup } from '../path-model.js'
import { pathFor } from '../router.js'
import type { Place } from '../router.js'
import type { NodeKind } from '../../../../standards/module-format.js'
import type { IntegrationGroup, PageContext } from '../types.js'
import { pathStrip } from './path-strip.js'
import { typeList } from './type-list.js'
import type { GroupLayout, GroupParts } from './type-list.js'

/** The glyph of each kind of node, on its heading and on the head of a code of that kind. */
const KIND_ICONS: Readonly<Record<NodeKind, () => SVGSVGElement>> = {
  price: coinsIcon,
  network: networkTreeIcon,
  chain: webIcon,
  model: cpuIcon,
  other: cpuIcon
}

const DETAIL_ID = 'code-detail'
const DETAIL_TITLE_ID = 'code-detail-title'
/** The width at which the codes stand above the chosen code instead of beside it (`nodes.css`). */
const STACKED = '(max-width: 900px)'

/** The key under which a redraw gives the keyboard back to a code's line. */
export const codeKey = (code: string): string => `code:${code}`

const kindIcon = (kind: NodeKind | null): SVGSVGElement => KIND_ICONS[kind ?? 'other']()

/** The mark of the provider that answers a code (the head of its order when none is on), or the tile of the code's name when it has no provider. */
function lineTile (line: CodeLine): HTMLElement {
  const row = line.mark
  return row === undefined
    ? serviceIcon(undefined, line.title, 'code-tile')
    : serviceIcon(row.icon, row.name, 'code-tile', 'span', row.iconUrl)
}

/** Brings the chosen code into view when the page is one column and it stands below the list the person pressed in. */
function showDetail (): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function' || !window.matchMedia(STACKED).matches) return
  document.getElementById(DETAIL_ID)?.scrollIntoView({ block: 'start' })
}

function lineView (line: CodeLine, chosen: boolean, ctx: PageContext): HTMLElement {
  const href = pathFor({ view: 'type', type: line.group.type, code: line.code })
  const link = h('a', {
    className: 'code-line',
    href,
    onclick: (event: MouseEvent) => {
      event.preventDefault()
      ctx.navigate(href, true)
      ctx.announce(`${line.title}, ${countWords(providersOf(ctx.snapshot, line.group).length).toLowerCase()}`)
      showDetail()
    }
  },
  lineTile(line),
  h('span', { className: 'code-text' },
    h('b', { className: 'code-title', textContent: line.title }),
    h('span', { className: 'code-key mono', textContent: line.code }),
    h('small', { className: 'code-answer', textContent: line.answer })),
  chevronRightIcon())
  link.setAttribute('aria-label', line.label)
  link.setAttribute('aria-controls', DETAIL_ID)
  if (chosen) link.setAttribute('aria-current', 'true')
  link.dataset['focus'] = codeKey(line.code)
  return link
}

/** The list of codes: one line each, under the heading of its kind of node. */
function codeList (runs: readonly CodeRun[], chosen: IntegrationGroup, ctx: PageContext): HTMLElement {
  const nav = h('nav', { className: 'code-list' })
  nav.setAttribute('aria-label', 'Codes')
  for (const run of runs) {
    if (run.heading !== null) nav.append(h('h3', { className: 'kind-head cond' }, kindIcon(run.kind), run.heading))
    nav.append(h('ul', { className: 'code-lines' }, ...run.lines.map((line) => h('li', {}, lineView(line, line.code === chosen.key, ctx)))))
  }
  return nav
}

/**
 * The head of the chosen code: its glyph, what it is called and the code in a chip. Its text reads as the group's heading does, "Ether
 * price · ETH_PRICE_0_1" (the dot is for a reader and is not drawn); a code the browser holds no module for is named by the code alone.
 */
function detailHead (group: IntegrationGroup): HTMLElement {
  const title = group.title
  const glyph = h('span', { className: 'detail-glyph' }, kindIcon(group.nodeKind ?? null))
  glyph.setAttribute('aria-hidden', 'true')
  return h('h3', { className: 'group-head detail-head', id: DETAIL_TITLE_ID },
    glyph,
    ...(title === undefined
      ? [h('span', { className: 'detail-title mono', textContent: group.key })]
      : [
          h('span', { className: 'detail-title cond', textContent: title }),
          h('span', { className: 'visually-hidden', textContent: ' · ' }),
          h('span', { className: 'code-chip mono', textContent: group.key })
        ]))
}

function detailView (group: IntegrationGroup, parts: GroupParts, count: number): HTMLElement {
  const foot = footWords(count)
  const section = h('section', { className: 'group code-detail', id: DETAIL_ID },
    detailHead(group),
    group.serves === undefined
      ? null
      : h('p', { className: 'serves' }, h('span', { className: 'serves-label cond', textContent: 'What it serves' }), h('span', { textContent: group.serves })),
    h('div', { className: 'detail-sub' },
      h('h4', { className: 'cond', textContent: 'Providers, in the order they are asked' }),
      h('span', { textContent: countWords(count) })),
    parts.rows,
    ...parts.foot,
    foot === null ? null : h('p', { className: 'foot', textContent: foot }))
  section.setAttribute('aria-labelledby', DETAIL_TITLE_ID)
  return section
}

/** Two columns: the codes, and the chosen one with its providers; under the PATH strip of its path. */
const NODES_LAYOUT: GroupLayout = {
  body: (groups, ctx, place: Place, partsOf) => {
    const chosen = chosenGroup(groups, place.view === 'type' ? place.code : undefined) as IntegrationGroup
    const path = pathOfGroup(ctx.snapshot, chosen)
    const element = h('div', { className: 'nodes' },
      path === null ? null : pathStrip(path),
      h('div', { className: 'nodes-split' },
        codeList(codeRuns(ctx.snapshot, chosen.type), chosen, ctx),
        detailView(chosen, partsOf(chosen), providersOf(ctx.snapshot, chosen).length)))
    return { element, drawn: [chosen] }
  }
}

export const nodesView = typeList({}, NODES_LAYOUT)

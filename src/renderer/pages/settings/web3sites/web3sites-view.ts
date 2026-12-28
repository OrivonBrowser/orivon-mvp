// Draws the two Web3sites lists from `Web3sitesPart`: one row for each site, with its icon, its name over its
// address, a line of what it holds, and a toggle that opens its panel. State never touches the DOM, and the view
// never calls the bridge.
import { h } from '../../shared/dom.js'
import { globeIcon } from '../../shared/globe-icon.js'
import { chevronRightIcon } from '../../shared/icons.js'
import { markColor, markLetter } from '../passwords/passwords-model.js'
import type { SettingsState } from '../state.js'
import { renderPanel } from './web3sites-panel.js'
import { domainOf, groupSites, nameOf, summaryWords } from './web3sites-model.js'
import type { SiteList, SiteRow } from './web3sites-model.js'
import type { Web3sitesPart } from './web3sites-part.js'

const LIST_FAILED = 'Orivon could not list your Web3sites. Close Settings and open it again.'

const EMPTY: Record<SiteList, string> = {
  kept: 'No Web3site is kept offline yet. A site you allow on its first visit is kept here.',
  permissions: 'No other Web3site uses permissions.'
}

/** The icon history keeps for the site, else the coloured letter the "Sites that store data" rows use. */
function iconOf (site: SiteRow): HTMLElement {
  const domain = domainOf(site)
  if (site.icon !== null) {
    const image = h('img', { className: 'w3s-icon', src: site.icon, alt: '' })
    image.setAttribute('aria-hidden', 'true')
    return image
  }
  const mark = h('span', { className: 'mark w3s-icon', textContent: markLetter(nameOf(site)) })
  mark.dataset['color'] = markColor(domain)
  mark.setAttribute('aria-hidden', 'true')
  return mark
}

function renderSite (site: SiteRow, part: Web3sitesPart): HTMLElement {
  const open = part.open.has(site.origin)
  const domain = domainOf(site)
  const panelId = `w3s-panel-${site.origin}`
  const chevron = chevronRightIcon()
  chevron.classList.add('w3s-chevron')
  const toggle = h('button', { className: 'w3s-toggle', type: 'button', onclick: () => { part.toggle(site.origin) } },
    iconOf(site),
    h('span', { className: 'w3s-text' },
      h('span', { className: 'w3s-name', textContent: nameOf(site), ...(nameOf(site) === domain ? {} : { title: 'The name this site gives itself' }) }),
      h('span', { className: 'w3s-domain', textContent: domain })),
    h('span', { className: 'w3s-summary', textContent: summaryWords(site), title: summaryWords(site) }),
    chevron)
  toggle.setAttribute('aria-expanded', String(open))
  toggle.setAttribute('aria-controls', panelId)
  toggle.setAttribute('aria-label', `Show what ${domain} may do`)
  toggle.dataset['focusKey'] = `${site.origin}|toggle`
  const item = h('li', { className: open ? 'w3s-site open' : 'w3s-site' }, toggle, open ? renderPanel(site, part, panelId) : null)
  item.dataset['origin'] = site.origin
  return item
}

const skeletonRow = (): HTMLElement => h('li', { className: 'w3s-skeleton-row' }, h('span', { className: 'skeleton w3s-skeleton-icon' }), h('span', { className: 'skeleton w3s-skeleton-line' }))

const problemState = (): HTMLElement => h('li', { className: 'w3s-failed' }, h('p', { className: 'problem', role: 'alert', textContent: LIST_FAILED }))

const emptyState = (text: string): HTMLElement => h('li', { className: 'empty-state compact' }, globeIcon(), h('p', { textContent: text }))

/** One of the two lists of sites: skeleton rows until main has answered, then the rows, or a line saying there are none. */
export function renderWeb3sites (state: SettingsState, list: SiteList): HTMLElement {
  const part = state.part<Web3sitesPart>('web3sites')
  const ul = h('ul', { className: 'w3s-list' })
  ul.setAttribute('role', 'list')
  ul.dataset['list'] = list
  if (part.sites === null) {
    ul.setAttribute('aria-busy', 'true')
    ul.append(skeletonRow(), skeletonRow())
    return ul
  }
  const sites = groupSites(part.sites)[list]
  const deleted = part.deleted.get(list)
  if (deleted !== undefined) ul.append(h('li', { className: 'w3s-status', role: 'status', textContent: deleted }))
  if (part.failed) ul.append(problemState())
  else if (sites.length === 0) ul.append(emptyState(EMPTY[list]))
  else ul.append(...sites.map((site) => renderSite(site, part)))
  return ul
}

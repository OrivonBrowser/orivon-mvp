// The folders a site published from this computer, as its panel shows them: each by the short form of its content id, whether it is announced, and, when
// the person has connected a pinning service, what that service holds of it. Text goes in as text: the reason of a failed pin is the service's own words.
import { h } from '../../shared/dom.js'
import { KEEP_ON_WORDS, publishedWords } from './web3sites-model.js'
import type { SiteDataStatus } from '../../../../main/web3site-data/web3site-data-domain.js'

export function renderPublished (status: SiteDataStatus | undefined): HTMLElement | null {
  const published = status?.published
  if (published === undefined || published.folders.length === 0) return null
  const rows = published.folders.map((folder) => {
    const words = publishedWords(folder, published.service)
    return h('li', { className: 'w3s-published-folder' },
      h('code', { className: 'w3s-published-cid', textContent: folder.folder }),
      h('span', { className: 'w3s-published-announce muted', textContent: words.announce }),
      words.pin === undefined ? null : h('span', { className: `w3s-pin is-${words.tone}`, textContent: words.pin }))
  })
  const waiting = published.service !== undefined && published.folders.some((folder) => folder.pin !== 'pinned')
  return h('div', { className: 'w3s-published' },
    h('h4', { className: 'w3s-heading', textContent: 'Published from this computer' }),
    h('ul', { className: 'w3s-published-list' }, ...rows),
    waiting ? h('p', { className: 'muted w3s-published-note', textContent: KEEP_ON_WORDS }) : null)
}

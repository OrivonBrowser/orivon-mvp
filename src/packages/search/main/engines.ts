// The search engines the browser ships, each declared exactly as a site that offers a search engine declares one in its manifest, and read by the browser
// the way it reads any other: the only differences are where the declaration comes from and the origin it is said to come from. The nine rows are listed
// in the order a new profile gets them (the Web3's first: the Web3 is the mode a new profile searches in).
import type { SearchIntegration } from '../../../contracts/index.js'
import { RESERVED_HOST } from '../../../integrations/reserved-origin.js'

/** The origin the declarations are said to come from: a name under the one the browser reserves for its own integrations (`src/integrations/reserved-origin.ts`). */
export const SEARCH_ORIGIN = `https://search.${RESERVED_HOST}`

/** A shipped engine: the id of its registry row, its declaration, and the id of the mark it is drawn with (a file the renderer bundles). */
export interface SearchRow {
  readonly rowId: string
  readonly declaration: SearchIntegration
  readonly icon: string
}

const web2 = (id: string, name: string, keyword: string, url: string, suggest?: string): SearchRow => ({
  rowId: `builtin:search-${id}`,
  declaration: { type: 'search', id, name, url, keyword, mode: 'web2', ...(suggest === undefined ? {} : { suggest }) },
  icon: id
})

export const SEARCH_ROWS: readonly SearchRow[] = [
  {
    rowId: 'builtin:search-web3-explore',
    declaration: { type: 'search', id: 'explore', name: 'Explore', url: 'ipfs://explore.orivonstack.eth/#/search?q=%s', mode: 'web3' },
    icon: 'explore'
  },
  web2('duckduckgo', 'DuckDuckGo', 'ddg', 'https://duckduckgo.com/?q=%s', 'https://duckduckgo.com/ac/?q=%s&type=list'),
  web2('startpage', 'Startpage', 'sp', 'https://www.startpage.com/do/search?q=%s', 'https://www.startpage.com/osuggestions?q=%s'),
  web2('brave', 'Brave Search', 'brave', 'https://search.brave.com/search?q=%s'),
  web2('ecosia', 'Ecosia', 'eco', 'https://www.ecosia.org/search?q=%s', 'https://ac.ecosia.org/autocomplete?q=%s&type=list'),
  web2('qwant', 'Qwant', 'qw', 'https://www.qwant.com/?q=%s', 'https://api.qwant.com/v3/suggest?q=%s'),
  web2('mojeek', 'Mojeek', 'mj', 'https://www.mojeek.com/search?q=%s'),
  web2('bing', 'Bing', 'bing', 'https://www.bing.com/search?q=%s', 'https://api.bing.com/osjson.aspx?query=%s'),
  web2('google', 'Google', 'g', 'https://www.google.com/search?q=%s', 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s')
]

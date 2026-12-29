// The search engines the package carries, each declared exactly as a site that offers a search engine declares one in its manifest: the browser reads them
// as it reads any installed engine's. The ten are listed in the order a new profile gets them (the Web3's first: the Web3 is the mode a new profile
// searches in, and the first engine of a mode is the one it searches with), and each names the icon file of the package's site that draws it. Imported by the package's door and by its packet; nothing here runs in the
// main process.
import type { SearchIntegration } from '../../../contracts/index.js'

/** The folder of the site that holds the engines' icons. */
export const ICONS_DIR = 'icons'

const icon = (id: string, extension: 'svg' | 'png'): string => `${ICONS_DIR}/${id}.${extension}`

const web2 = (id: string, name: string, keyword: string, extension: 'svg' | 'png', url: string, suggest?: string): SearchIntegration => ({
  type: 'search', id, name, url, keyword, mode: 'web2', ...(suggest === undefined ? {} : { suggest }), icon: icon(id, extension)
})

/** The engine that searches the Web3 on a profile whose person chose none. It reads the words from the address's own query string. */
export const ORIVON_SEARCH_ID = 'orivon-search'
/** The directory of Web3 sites, which also finds the site that provides a standard by its code. */
export const EXPLORE_ID = 'explore'

export const SEARCH_ENGINES: readonly SearchIntegration[] = [
  { type: 'search', id: ORIVON_SEARCH_ID, name: 'Orivon Search', url: 'ipfs://search.orivon.eth/?q=%s', mode: 'web3', icon: icon(ORIVON_SEARCH_ID, 'svg') },
  { type: 'search', id: EXPLORE_ID, name: 'Explore', url: 'ipfs://explore.orivonstack.eth/#/search?q=%s', mode: 'web3', icon: icon(EXPLORE_ID, 'svg') },
  web2('duckduckgo', 'DuckDuckGo', 'ddg', 'svg', 'https://duckduckgo.com/?q=%s', 'https://duckduckgo.com/ac/?q=%s&type=list'),
  web2('startpage', 'Startpage', 'sp', 'svg', 'https://www.startpage.com/do/search?q=%s', 'https://www.startpage.com/osuggestions?q=%s'),
  web2('brave', 'Brave Search', 'brave', 'svg', 'https://search.brave.com/search?q=%s'),
  web2('ecosia', 'Ecosia', 'eco', 'png', 'https://www.ecosia.org/search?q=%s', 'https://ac.ecosia.org/autocomplete?q=%s&type=list'),
  web2('qwant', 'Qwant', 'qw', 'png', 'https://www.qwant.com/?q=%s', 'https://api.qwant.com/v3/suggest?q=%s'),
  web2('mojeek', 'Mojeek', 'mj', 'svg', 'https://www.mojeek.com/search?q=%s'),
  web2('bing', 'Bing', 'bing', 'svg', 'https://www.bing.com/search?q=%s', 'https://api.bing.com/osjson.aspx?query=%s'),
  web2('google', 'Google', 'g', 'png', 'https://www.google.com/search?q=%s', 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s')
]

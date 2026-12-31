// What the search box says of the search it makes, out of what main answered: the mode, the engine of each mode and the words of the switch. Pure, so the
// shape check and the words run under plain vitest; `search-switch.ts` draws it.
import { chipView } from '../chrome/search-mode.js'

export type PageSearchMode = 'web3' | 'web2'

export interface PageEngine {
  /** Empty for an address of the person's own that is none of the engines. */
  readonly name: string
  /** A `data:` URL, or null for an engine that carries no icon. */
  readonly iconUrl: string | null
}

export interface PageSearch {
  readonly mode: PageSearchMode
  /** Null for a mode with no engine on. */
  readonly web3: PageEngine | null
  readonly web2: PageEngine | null
}

function readEngine (value: unknown): PageEngine | null {
  if (typeof value !== 'object' || value === null) return null
  const { name, iconUrl } = value as { name?: unknown, iconUrl?: unknown }
  if (typeof name !== 'string') return null
  return { name, iconUrl: typeof iconUrl === 'string' && iconUrl.startsWith('data:image/') ? iconUrl : null }
}

/** The search out of what main answered, or null for anything that names no mode: the switch then stays away. */
export function readSearch (answer: unknown): PageSearch | null {
  if (typeof answer !== 'object' || answer === null) return null
  const { mode, web3, web2 } = answer as { mode?: unknown, web3?: unknown, web2?: unknown }
  if (mode !== 'web3' && mode !== 'web2') return null
  return { mode, web3: readEngine(web3), web2: readEngine(web2) }
}

/** The mode as the pill writes it: the mark of the same name (`web3-marks.css`). */
export const MODE_MARK: Readonly<Record<PageSearchMode, 'Web3' | 'Web2'>> = { web3: 'Web3', web2: 'Web2' }

/** What the switch and the pill say, in the address bar's own words; when the mode in use has no engine on, that takes the place of the engine in use. */
export function switchLabel (search: PageSearch): string {
  const { label } = chipView({ searchMode: search.mode, searchWeb3Name: search.web3?.name ?? '', searchWeb2Name: search.web2?.name ?? '' })
  return search[search.mode] === null ? label.replace(/^Searching [^.]*\./, `No ${MODE_MARK[search.mode]} search engine is on.`) : label
}

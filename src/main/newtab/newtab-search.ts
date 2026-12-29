// What the new tab's search box shows of the search it makes: the mode, and the engine each mode searches with. It is read from the settings and the engines
// the address bar reads, so the two never disagree. Plain values in and out, with no Electron.
import { SEARCH_SETTING_KEYS, modeEngines, toggleSearchMode } from '../browsing/search-current.js'
import type { ModeEngine, SearchModeSwitch, SearchSettings, SearchSources } from '../browsing/search-current.js'
import type { SearchMode } from '../browsing/search-engines.js'

export interface NewTabSearchState {
  readonly mode: SearchMode
  /** Null for a mode with no engine open. */
  readonly web3: ModeEngine | null
  readonly web2: ModeEngine | null
}

/** What the new-tab IPC needs of the search: what to show, when that changes, and what a press does. */
export interface NewTabSearch {
  readonly shown: () => NewTabSearchState
  /** Calls `listener` when what `shown` answers is not what it was; answers the removal. */
  readonly onChange: (listener: () => void) => () => void
  /** The press: the other mode, for the whole browser. */
  readonly toggle: () => void
}

export interface NewTabSearchSources {
  readonly settings: SearchSettings & SearchModeSwitch & { readonly onChange: (listener: (change: { readonly key: string }) => void) => () => void }
  readonly searchEngines: SearchSources['searchEngines'] & { readonly onChange: (listener: () => void) => () => void }
}

const WATCHED: ReadonlySet<string> = new Set(SEARCH_SETTING_KEYS)

export function newTabSearch (sources: NewTabSearchSources): NewTabSearch {
  const { settings, searchEngines } = sources
  const shown = (): NewTabSearchState => ({ mode: settings.get('search.mode'), ...modeEngines(sources) })
  return {
    shown,
    onChange: (listener) => {
      let last = JSON.stringify(shown())
      const changed = (): void => {
        const now = JSON.stringify(shown())
        if (now === last) return
        last = now
        listener()
      }
      // An engine opens, closes or gets its icon with no setting changed.
      const stops = [settings.onChange(({ key }) => { if (WATCHED.has(key)) changed() }), searchEngines.onChange(changed)]
      return () => { for (const stop of stops) stop() }
    },
    toggle: () => { toggleSearchMode(settings) }
  }
}

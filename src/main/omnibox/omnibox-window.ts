// The suggestions of one window: what its service reads from the shell's stores, and where a slow source's
// rows are sent. A window has one service, made on the first query and kept as long as the window.
import { parseLocalFileInput } from '../browsing/local-file-input.js'
import { parseOmniboxInput } from '../browsing/omnibox.js'
import { shownNameUrl } from '../browsing/typed-address.js'
import { currentDefault, resolveCurrent } from '../browsing/search-current.js'
import { fillTemplate, suggestUrlFor } from '../browsing/search-engines.js'
import { isDevEthName } from '../dev/eth-resolver.js'
import { ownNameOffers } from '../own-names/own-name-store.js'
import { isNameOutsideDns } from '../route/outside-dns.js'
import { aliasToInternal, viewSourceTarget } from '../pages/internal-aliases.js'
import { parseInternalUrl } from '../pages/internal-pages.js'
import { isWebContentReady } from '../startup/web-ready.js'
import type { WindowContext } from '../shell/window-context.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { formOffers } from './form-offers.js'
import type { NameOffers } from './name-offers.js'
import { OMNIBOX_OVERLAY } from './omnibox-names.js'
import { OmniboxService } from './omnibox-service.js'
import type { OmniboxDeps } from './omnibox-service.js'
import type { SuggestTab } from './suggest-sources.js'
import { verbatimRow } from './verbatim-row.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { suggestFetchFor } from './suggest-net.js'
import { testSuggestEndpoint } from './suggest-test-seam.js'

const services = new WeakMap<ShellWindow, OmniboxService>()

/** Every open tab of every window of this process, for "Switch to this tab". */
function openTabs ({ window, services: shell }: WindowContext): SuggestTab[] {
  const found: SuggestTab[] = []
  for (const entry of shell.windows.all()) {
    if (entry.window.isDestroyed()) continue
    const { tabs, activeTabId } = entry.tabs.getState()
    for (const tab of tabs) {
      found.push({
        id: tab.id, title: tab.title, url: tab.url, displayUrl: tab.displayUrl, favicon: tab.favicon,
        current: entry === window && tab.id === activeTabId, blank: tab.isNewTab
      })
    }
  }
  return found
}

function depsFor (ctx: WindowContext): OmniboxDeps {
  const { window, services: shell } = ctx
  const searchUrl = (query: string): string | undefined => resolveCurrent(shell, query).url
  // The resolvers first: a name system's own names come before the ways of writing the person added.
  const offerMakers: readonly NameOffers[] = [formOffers, ownNameOffers(shell.ownNames)]
  /** A file on this computer first: only a person typing here may name one (`../browsing/local-file-input.ts`). */
  const classify = (text: string): ReturnType<typeof parseOmniboxInput> => {
    const file = parseLocalFileInput(text)
    if (file !== null) return { kind: 'url', url: file }
    const shown = shownNameUrl(text, window.tabs.activeWebContents()?.getURL())
    return shown === undefined ? parseOmniboxInput(text, isDevEthName, searchUrl, isNameOutsideDns) : { kind: 'url', url: shown }
  }
  const isInternal = (candidate: string): boolean => parseInternalUrl(candidate) !== null || aliasToInternal(candidate) !== null || viewSourceTarget(candidate) !== null
  /** The text Enter would send to the default engine as typed: no address, no page of the shell, no keyword, no `?`. */
  const isPlainSearch = (text: string): boolean =>
    !text.startsWith('?') && !isInternal(text) && classify(text).kind === 'search' && !resolveCurrent(shell, text).byKeyword
  return {
    context: () => {
      const engine = currentDefault(shell)
      return {
        now: Date.now(),
        isPrivate: shell.isPrivate,
        history: shell.history,
        bookmarks: () => shell.bookmarks.getAll(),
        tabs: () => openTabs(ctx),
        nameOffers: (text) => offerMakers.flatMap((offers) => offers(text)),
        suggest: {
          enabled: shell.settings.get('search.suggestions'),
          isPrivate: shell.isPrivate,
          endpoint: testSuggestEndpoint() ?? (engine === undefined ? undefined : suggestUrlFor(engine.id)) ?? null,
          isPlainSearch,
          // Nothing is asked while no engine is open (`isPlainSearch` is false then), so no row is ever made with this.
          searchUrl: (query) => engine === undefined ? '' : fillTemplate(engine.template, query),
          fetch: suggestFetchFor(window.tabs.activeTunnelChoice(), engine === undefined ? undefined : originFromUrl(fillTemplate(engine.template, 'x')) ?? undefined)
        }
      }
    },
    verbatim: (text) => verbatimRow(text, {
      classify,
      isInternal,
      awaitingEngines: () => !isWebContentReady(),
      engineName: currentDefault(shell)?.name ?? '',
      keyword: (query) => {
        const resolved = resolveCurrent(shell, query)
        return resolved.byKeyword ? { name: resolved.engine.name, terms: resolved.terms } : null
      }
    }),
    autocomplete: () => shell.settings.get('addressBar.autocomplete'),
    resolve: (text) => {
      const result = classify(text)
      return result.kind === 'reject' ? null : result.url
    },
    isOutsideDns: isNameOutsideDns,
    faviconsFor: (hosts) => shell.history.faviconsFor(hosts),
    onLate: (snapshot) => { window.overlays.send(OMNIBOX_OVERLAY, { type: 'rows', ...snapshot }) }
  }
}

export function omniboxFor (ctx: WindowContext): OmniboxService {
  let service = services.get(ctx.window)
  if (service === undefined) {
    service = new OmniboxService(depsFor(ctx))
    services.set(ctx.window, service)
  }
  return service
}

/** The window's service if a query has made one. */
export function existingOmnibox (window: ShellWindow): OmniboxService | undefined {
  return services.get(window)
}

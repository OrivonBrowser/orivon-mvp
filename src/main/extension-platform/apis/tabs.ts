// `chrome.tabs`: the tabs of the session, and what each extension may see of them.
import type { BaseWindow, Extension, WebContents } from 'electron'
import { committedUrl } from '../committed-url.js'
import { extensionPolicy } from '../policy.js'
import type { CallerWindow, CreateTabDetails, ExtensionCall, PlatformCore, TabDetails, TabDetailsSource } from '../types.js'
import { createTabDetails } from './tab-details.js'
import { watchTabs } from './tab-events.js'
import { matchesQuery } from './tab-query.js'

const WINDOW_CURRENT = -2

/** The argument as an object of named values; empty for anything else. */
function properties (value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** The address an extension asks to open, in full. */
function openableUrl (extension: Extension, url: unknown): string {
  if (typeof url === 'string' && URL.canParse(url, extension.url)) {
    const full = new URL(url, extension.url)
    if (full.protocol !== 'chrome:' && full.protocol !== 'javascript:') return full.href
  }
  throw new Error('Invalid URL')
}

export function installTabs (core: PlatformCore, callerWindow: CallerWindow): TabDetailsSource {
  const { record, router, host } = core
  const details = createTabDetails(core)
  const events = watchTabs(core, details)

  const tabNamed = (tabId: unknown): WebContents | undefined =>
    typeof tabId === 'number' ? record.tabById(tabId) : undefined

  const frontOfLastFocused = (): WebContents | undefined => {
    const window = record.currentWindow()
    return window === undefined ? undefined : record.frontTab(window)
  }

  /** The tab a call names, or with no id the one in front of the last focused window. */
  const target = (tabId: unknown): WebContents | undefined =>
    typeof tabId === 'number' && tabId !== 0 ? record.tabById(tabId) : frontOfLastFocused()

  /** The window a call from this page or worker means by "current". */
  const windowOfCaller = (call: ExtensionCall): BaseWindow | undefined => {
    const window = callerWindow(call)
    return window !== undefined && !window.isDestroyed() ? window : record.currentWindow()
  }

  const shown = (call: ExtensionCall, tab: WebContents): TabDetails => details.seenBy(call.extension, details.read(tab))

  const inWindow = (window: BaseWindow | undefined): WebContents[] =>
    window === undefined ? [] : record.tabs().filter((tab) => record.windowOf(tab) === window)

  router.handle('tabs.get', (call, tabId: unknown) => {
    const tab = tabNamed(tabId)
    return tab === undefined ? { id: -1 } : shown(call, tab)
  })

  router.handle('tabs.getCurrent', (call) => {
    if (call.type !== 'frame') return undefined
    const sender = call.sender as WebContents
    const tab = tabNamed(sender.id)
    return tab === sender ? shown(call, tab) : undefined
  })

  router.handle('tabs.getAllInWindow', (call, windowId: unknown) => {
    const window = typeof windowId !== 'number' || windowId === WINDOW_CURRENT ? windowOfCaller(call) : record.windowById(windowId)
    return inWindow(window).map((tab) => shown(call, tab))
  })

  router.handle('tabs.query', (call, info: unknown) => {
    const query = properties(info)
    const scope = { currentWindowId: windowOfCaller(call)?.id ?? -1, lastFocusedWindowId: record.currentWindow()?.id ?? -1 }
    return record.tabs()
      .map((tab) => shown(call, tab))
      .filter((seen) => matchesQuery(seen, query, scope))
      .map((seen, index) => ({ ...seen, index }))
  })

  router.handle('tabs.create', async (call, props: unknown) => {
    const asked: Record<string, unknown> = { ...properties(props) }
    if (asked['url'] === undefined || asked['url'] === null || asked['url'] === '') delete asked['url']
    else asked['url'] = openableUrl(call.extension, asked['url'])
    let windowId = asked['windowId']
    if (windowId === WINDOW_CURRENT) {
      const window = windowOfCaller(call)
      windowId = window !== undefined && record.windowById(window.id) === window ? window.id : undefined
    }
    if (windowId === undefined || windowId === null || windowId === 0) windowId = record.lastOrdinaryWindow()?.id
    if (windowId === undefined) delete asked['windowId']
    else asked['windowId'] = windowId
    const tab = await record.createTab(asked as CreateTabDetails)
    if (asked['active'] === true) {
      queueMicrotask(() => {
        try {
          if (!tab.isDestroyed()) record.select(tab)
        } catch (error) {
          console.error('[extensions] could not bring the new tab to the front:', error)
        }
      })
    }
    return shown(call, tab)
  })

  const logLoadFailure = (error: unknown): void => {
    // The message quotes addresses this extension may not see, and the logs need none.
    const { code, errno } = (error ?? {}) as { code?: unknown, errno?: unknown }
    console.error('[extensions] tabs.update could not load the address', code ?? errno ?? '')
  }

  router.handle('tabs.update', (call, first: unknown, second: unknown) => {
    const tabId = typeof first === 'number' ? first : undefined
    const props = properties(typeof first === 'number' ? second : first ?? second)
    const tab = tabId === undefined ? frontOfLastFocused() : record.tabById(tabId)
    if (tab === undefined) return undefined
    const answer = (): TabDetails | undefined => {
      // It may have been closed while the load was starting.
      if (tab.isDestroyed()) return undefined
      if (typeof props['muted'] === 'boolean') tab.setAudioMuted(props['muted'])
      if (props['active'] === true) record.select(tab)
      events.refresh(tab)
      return shown(call, tab)
    }
    if (props['url'] === undefined || props['url'] === null || props['url'] === '') return answer()
    const url = openableUrl(call.extension, props['url'])
    try {
      if (host.navigateTab === undefined) {
        // Settles when the page has loaded, which the answer does not wait for.
        void tab.loadURL(url).catch(logLoadFailure)
      } else {
        // Settles once the navigation is under way: the answer then shows the tab leaving.
        return Promise.resolve(host.navigateTab(tab, url)).catch(logLoadFailure).then(answer)
      }
    } catch (error) {
      logLoadFailure(error)
    }
    return answer()
  })

  router.handle('tabs.reload', (_call, first: unknown, second: unknown) => {
    const tab = target(typeof first === 'number' ? first : undefined)
    if (tab === undefined) return
    if (properties(typeof first === 'object' && first !== null ? first : second)['bypassCache'] === true) tab.reloadIgnoringCache()
    else tab.reload()
  })

  router.handle('tabs.goBack', (_call, tabId: unknown) => { target(tabId)?.navigationHistory.goBack() })
  router.handle('tabs.goForward', (_call, tabId: unknown) => { target(tabId)?.navigationHistory.goForward() })

  router.handle('tabs.remove', (_call, ids: unknown) => {
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      const tab = tabNamed(id)
      if (tab === undefined) continue
      try {
        events.removalAsked(tab.id)
        record.remove(tab)
      } catch (error) {
        console.error('[extensions] could not close a tab:', error)
      }
    }
  })

  const mayStyle = (extension: Extension, url: string, tabId: number): boolean =>
    extensionPolicy().mayStyleTab(extension.manifest, url, extension.id, tabId) === true

  router.handle('tabs.insertCSS', (call, tabId: unknown, info: unknown) => {
    const tab = tabNamed(tabId)
    if (tab === undefined) return
    const next = tab.getURL()
    if (!mayStyle(call.extension, committedUrl(tab) ?? next, tab.id) || !mayStyle(call.extension, next, tab.id)) {
      throw new Error("tabs.insertCSS requires host access to the tab's URL")
    }
    const code = properties(info)['code']
    if (typeof code !== 'string') return
    void tab.insertCSS(code).catch((error: unknown) => {
      console.error('[extensions] tabs.insertCSS failed:', (error as { code?: unknown } | null)?.code ?? '')
    })
  })

  return details
}

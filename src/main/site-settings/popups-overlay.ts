// The bubble under the pop-up chip: what the page in front tried to open and
// was refused, a way to open one of those on purpose, and the choice to keep
// blocking or always allow this site. The page names a row by position; the
// address, the site and the tab are always read here, in main.
import type { WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { CLOSE_LIKE_POPUP } from '../overlays/overlay-types.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { commandById } from '../shortcuts/commands.js'
import { asPopupsCommand, popupsView } from './popups-view.js'
import type { PopupsView } from './popups-view.js'
import { openFromActiveTab } from '../shell/open-from-browser.js'
import { chooseLeave, leaveForOpen } from '../shell/leaving-route.js'
import { sanitizeDirectUrl } from '../browsing/omnibox.js'
import { popupBlocks } from './site-popups.js'
import type { PopupBlocks } from './popup-blocks.js'
import type { TabRecord } from '../shell/tab-types.js'

export const POPUPS_BLOCKED_OVERLAY = 'popups-blocked'
const WIDTH = 340

export function createPopupsBubble ({ window, services, close }: OverlayWindow, blocks: PopupBlocks<WebContents> = popupBlocks): OverlayHandler {
  /** The tab the bubble is about, and the addresses it listed, as they were when it opened. */
  let shown: { tabId: string, origin: string, urls: readonly string[] } | undefined

  /** The tab in front, while it is still the one the bubble was opened for and on the site it listed. */
  function current (): { tabId: string, wc: WebContents, origin: string, urls: readonly string[] } | undefined {
    if (shown === undefined || window.tabs.getState().activeTabId !== shown.tabId) return undefined
    const wc = window.tabs.liveWebContents(shown.tabId)
    if (wc === undefined || originFromUrl(wc.getURL()) !== shown.origin) return undefined
    return { tabId: shown.tabId, wc, origin: shown.origin, urls: shown.urls }
  }

  /**
   * The person opens what the page asked for. The page chose the address, so one that would leave a routed page's sessions is asked
   * about first, as the open itself would have been. Otherwise it goes through the ordinary tab pipeline, which refuses what no tab
   * may open, in the tunnel of the tab that blocked it.
   */
  function openBlocked (wc: WebContents, record: TabRecord | undefined, url: string): void {
    const leave = record === undefined ? undefined : leaveForOpen(record, wc.getURL(), url, record.partition)
    if (leave === undefined) { openFromActiveTab(window.tabs, url); return }
    void chooseLeave(wc, leave).then((choice) => {
      if (choice.kind === 'cancel') return
      if (choice.kind !== 'website') { window.tabs.createTab(url, true, undefined, record?.tunnelChoice); return }
      const target = sanitizeDirectUrl(url)
      if (target !== null) window.tabs.openBlobTab(target, choice.partition, true, undefined, record?.tunnelChoice)
    }).catch((error: unknown) => { console.error('[route] opening a blocked window failed:', error) })
  }

  return {
    show: (): PopupsView | undefined => {
      shown = undefined
      const tabId = window.tabs.getState().activeTabId
      const wc = tabId === null ? undefined : window.tabs.liveWebContents(tabId)
      if (tabId === null || wc === undefined) return undefined
      const origin = originFromUrl(wc.getURL())
      const urls = blocks.list(wc)
      if (origin === null || urls.length === 0) return undefined
      shown = { tabId, origin, urls }
      return popupsView(origin, urls, services.siteSettings.get(origin, 'popups') === 'allow', commandById('siteSettings.open')?.pending !== true)
    },

    request: (command) => {
      const asked = asPopupsCommand(command)
      const open = asked === undefined ? undefined : current()
      if (asked === undefined || open === undefined) return undefined
      if (asked.type === 'open') {
        const url = open.urls[asked.index]
        if (url === undefined) return undefined
        const record = window.tabs.record(open.tabId)
        close()
        openBlocked(open.wc, record, url)
      } else if (asked.type === 'apply') {
        if (asked.allow) {
          services.siteSettings.set(open.origin, 'popups', 'allow')
        } else if (services.siteSettings.get(open.origin, 'popups') === 'allow') {
          // Back to blocking: the default blocks too, or this site keeps a block of its own against a default that allows.
          if (services.settings.get('sites.popups') === 'block') services.siteSettings.forget(open.origin, 'popups')
          else services.siteSettings.set(open.origin, 'popups', 'block')
        }
        // Keeping the block changes nothing: forgetting it would hand the site the default, which may allow.
        close()
      } else {
        if (commandById('siteSettings.open')?.pending === true) return undefined
        close()
        services.commands.run('siteSettings.open', window)
      }
      return undefined
    },

    closed: () => { shown = undefined }
  }
}

export const popupsBlockedOverlay: OverlayDef = {
  name: POPUPS_BLOCKED_OVERLAY,
  placement: { kind: 'anchor', width: WIDTH, align: 'left' },
  surface: 'panel',
  layer: 'popup',
  focus: 'take',
  closeOn: CLOSE_LIKE_POPUP,
  keep: 'fresh',
  height: { initial: 280, min: 180, max: 460 },
  attach: (win) => createPopupsBubble(win)
}

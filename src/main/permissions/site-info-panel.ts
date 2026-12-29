// The site-info popup: what the shield, key and tunnel toolbar icons open. Shares
// its `WebContentsView` lifecycle with ../networks/networks-panel.ts through
// ./popover-view.js; this file owns the site-info content on top of it.
//
// LEFT-ALIGNED, unlike the Available networks popup: the shield and the key sit
// near the LEFT edge of the address pill, so a right-aligned popup would hang off
// the window's own left edge instead of the icon. The tunnel button at the right
// end is placed by the same clamping to the window (`popover-view.ts`).

import type { BaseWindow, View, WebContents } from 'electron'
import type { SiteInfoController } from './site-info-controller.js'
import { registerSiteInfoIpc } from './site-info-ipc.js'
import { registerSiteInfoTabIpc } from './site-info-tab-ipc.js'
import type { InternalPageId } from '../pages/internal-pages.js'
import { popupIsAbout } from './popover-arrival.js'
import { createPopoverView } from './popover-view.js'
import type { PopoverAnchor, PopoverOpen } from './popover-view.js'
import { PANEL_POPOVER_BACKGROUND } from '../shell/theme-colors.js'
import type { SitePermissionsAccess } from '../site-settings/site-permissions-view.js'
import type { FirstPage } from '../shell/window-state.js'

/** Which page the popup opens showing -- the connection row's own switches
 * (`'main'`) or the delivery-evidence page a shield click or the main
 * page's own Web3 Score row leads to (`'web3'`), or the list of tunnels the tunnel button
 * opens (`'tunnels'`), or the Uses page the integration status chip leads to (`'uses'`). The Cookies and site data
 * page is reached only from within the popup once open, never as an entry
 * point, so it has no argv flag of its own. */
export type SiteInfoPage = 'main' | 'web3' | 'tunnels' | 'uses'
export const isSiteInfoPage = (value: string): value is SiteInfoPage => value === 'main' || value === 'web3' || value === 'tunnels' || value === 'uses'

/** What a popup is about: a website, or the tab whose list of tunnels it is. */
export type SiteInfoAbout = { readonly origin: string } | { readonly tab: string }

export interface SiteInfoPanel {
  /** Clicking the icon that opened the popup again closes it, the same
   * `toggle` shape ../networks/networks-panel.ts already has; clicking the other
   * icon while it shows swaps it to that icon's page. Opening it on a
   * DIFFERENT origin never happens through this alone: window.ts closes
   * this popup on every active-tab and active-origin change first
   * (`../shell/window.ts`), so a toggle call always either opens fresh or
   * closes what is already showing the origin it was opened for. */
  toggle: (anchor: PopoverAnchor, origin: string, page: SiteInfoPage, pressedAt?: number) => void
  /** The tunnels page for the tab `tabId` rather than for a website: the tab is fixed for the popup's life, as an origin is. The tunnel button of a new tab, and of every website in a tab, opens it. */
  toggleTab: (anchor: PopoverAnchor, tabId: string, pressedAt?: number) => void
  /** Builds the popup about `about` ahead of the click that usually follows a hover of its icon (`PopoverView.prewarm`). */
  prewarm: (about: SiteInfoAbout, page: SiteInfoPage) => void
  close: () => void
  /** Closes the popup unless it is about what `arrived` names: the first page its tab committed, or the tab. A list the tunnel button opened while a tab's page was loading is still right when the page comes; any other change of origin leaves it stale. */
  closeUnlessAbout: (arrived: FirstPage | null) => void
  /** The popup was just opened while `contents`, a tab's page, had not committed: the page taking the keyboard as it commits does not close it (`PopoverView.holdAgainstArrival`). */
  holdAgainstArrival: (contents: WebContents) => void
  isOpen: () => boolean
  restack: () => void
}

export function createSiteInfoPanel (
  win: BaseWindow,
  contentView: View,
  controller: SiteInfoController,
  userDataPath: string,
  activeWebContents: () => WebContents | undefined,
  reloadActiveTab: () => void,
  openSettings: (path?: string) => void,
  openExtensions: () => void,
  openCertificate: () => void,
  sitePermissions: SitePermissionsAccess,
  openHome: (domain: string) => void,
  openScoreHelp: () => void,
  openSupport: (url: string) => void,
  openInternal: (page: InternalPageId, path: string) => void,
  dirname: string
): SiteInfoPanel {
  /** What the showing popup is about, and for a tab the website it was drawn for, '' for none. Never read from anything
   * the popup's own page sends (this file's own header). */
  let open: { readonly tab: string | null, readonly origin: string, readonly shown: string } = { tab: null, origin: '', shown: '' }
  /** The about and the page travel together, so a popup built ahead serves only a click on the same icon about the same thing. */
  const openOf = (about: SiteInfoAbout, page: SiteInfoPage): PopoverOpen => ({
    key: page,
    extraArgs: [`--orivon-site-info-page=${page}`, ...'origin' in about ? [`--orivon-site-info-origin=${about.origin}`] : []],
    about
  })

  const popover = createPopoverView(win, contentView, {
    dirname,
    entryPath: '/site-info/',
    entry: 'site-info',
    preloadRelPath: '../preload/site-info.js',
    urlArgName: 'orivon-site-info-url',
    align: 'left',
    background: PANEL_POPOVER_BACKGROUND,
    activeContents: activeWebContents,
    registerIpc: (webContents, url, onContentHeight, about) => {
      const of = about as SiteInfoAbout
      if ('tab' in of) {
        registerSiteInfoTabIpc(webContents, url, controller, of.tab, openSettings, onContentHeight, () => { popover.close() }, openInternal)
        return () => {}
      }
      registerSiteInfoIpc(webContents, url, controller, of.origin, userDataPath, activeWebContents, reloadActiveTab, openSettings, openExtensions, onContentHeight, openCertificate, sitePermissions, () => { popover.close() }, openHome, openScoreHelp, openSupport, openInternal)
      return () => {}
    }
  })

  return {
    toggle (anchor, origin, page, pressedAt) {
      open = { tab: null, origin, shown: '' }
      popover.toggle(anchor, openOf({ origin }, page), pressedAt)
    },
    toggleTab (anchor, tabId, pressedAt) {
      open = { tab: tabId, origin: '', shown: controller.tabShownOrigin(tabId) }
      popover.toggle(anchor, openOf({ tab: tabId }, 'tunnels'), pressedAt)
    },
    prewarm: (about, page) => { popover.prewarm(openOf(about, page)) },
    close: popover.close,
    closeUnlessAbout (arrived) {
      if (!popover.isOpen() || !popupIsAbout(open, arrived)) popover.close()
    },
    holdAgainstArrival: popover.holdAgainstArrival,
    isOpen: popover.isOpen,
    restack: popover.restack
  }
}

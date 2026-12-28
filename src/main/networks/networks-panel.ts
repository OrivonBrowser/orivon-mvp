// The Available networks popup, as an in-window panel hanging off the toolbar button of the same name. The
// `WebContentsView` lifecycle (sizing, click-away dismissal, content-height resizing) lives in
// ../permissions/popover-view.js, shared with the site-info popover; this file owns only the cards on top of it.

import type { BaseWindow, View, WebContents } from 'electron'
import { registerNetworksIpc } from './networks-ipc.js'
import type { IntegrationAction } from './networks-ipc.js'
import { createPopoverView } from '../permissions/popover-view.js'
import type { PopoverAnchor } from '../permissions/popover-view.js'
import { PANEL_POPOVER_BACKGROUND } from '../shell/theme-colors.js'
import type { NetworksSource } from './networks-source.js'

export type { PopoverAnchor as PanelAnchor } from '../permissions/popover-view.js'

export interface NetworksPanel {
  /** Pressing the button again while the popup is open closes it, the way every browser's own toolbar popup behaves. */
  toggle: (anchor: PopoverAnchor, pressedAt?: number) => void
  /** Builds the popup ahead of the click that usually follows a hover of its button (`PopoverView.prewarm`). */
  prewarm: () => void
  close: () => void
  isOpen: () => boolean
  restack: () => void
}

export function createNetworksPanel (
  win: BaseWindow,
  contentView: View,
  networks: Pick<NetworksSource, 'view' | 'setSwitch' | 'onChange' | 'reportPath'>,
  dirname: string,
  activeContents: () => WebContents | undefined,
  openIntegrations: () => void = () => {},
  integrationAction: (id: string, action: IntegrationAction) => void = () => {},
  /** Opens the report page at `path`, in a tab of the window. */
  openReport: (path: string) => void = () => {}
): NetworksPanel {
  const popover = createPopoverView(win, contentView, {
    dirname,
    entryPath: '/networks/',
    entry: 'networks',
    preloadRelPath: '../preload/networks.js',
    urlArgName: 'orivon-networks-url',
    align: 'right',
    background: PANEL_POPOVER_BACKGROUND,
    activeContents,
    registerIpc: (webContents, url, onContentHeight) => registerNetworksIpc(webContents, url, networks, onContentHeight, () => { popover.close() }, openReport, undefined, () => { popover.close(); openIntegrations() }, (id, action) => { integrationAction(id, action) })
  })

  return {
    toggle: (anchor, pressedAt) => { popover.toggle(anchor, {}, pressedAt) },
    prewarm: () => { popover.prewarm() },
    close: popover.close,
    isOpen: popover.isOpen,
    restack: popover.restack
  }
}

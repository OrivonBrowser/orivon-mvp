// The wallet popover, hanging off the toolbar button of the same name. The `WebContentsView` lifecycle (sizing, click-away
// dismissal, content-height resizing) is ../permissions/popover-view.ts, shared with the other toolbar popups; this file adds the
// wallet's command channel on top. The view is made fresh on every open and never kept warm, so the balances it reads are read only
// while it is shown.
import type { BaseWindow, View, WebContents } from 'electron'
import { createPopoverView } from '../permissions/popover-view.js'
import type { PopoverAnchor } from '../permissions/popover-view.js'
import { PANEL_POPOVER_BACKGROUND } from '../shell/theme-colors.js'
import { registerWalletPopoverIpc } from './wallet-popover-ipc.js'
import type { WalletPopoverActions } from './wallet-popover-ipc.js'

export interface WalletPopover {
  /** Pressing the button again while the popover is open closes it. */
  toggle: (anchor: PopoverAnchor, pressedAt?: number) => void
  /** Builds the popup ahead of the click that usually follows a hover of its button (`PopoverView.prewarm`). */
  prewarm: () => void
  close: () => void
  isOpen: () => boolean
  restack: () => void
}

/** What the window gives the popover: the view's source, and the places its buttons lead. */
export type WalletPopoverSource = Pick<WalletPopoverActions, 'summary' | 'onBalances' | 'copy' | 'payments' | 'series'>

export interface WalletPopoverPlaces {
  /** A page of the shell, by its address, opened in a tab. */
  readonly openPage: (address: string) => void
  readonly openSettings: () => void
}

export function createWalletPopover (
  win: BaseWindow,
  contentView: View,
  source: WalletPopoverSource,
  places: WalletPopoverPlaces,
  dirname: string,
  activeContents: () => WebContents | undefined
): WalletPopover {
  const popover = createPopoverView(win, contentView, {
    dirname,
    entryPath: '/wallet-popover/',
    entry: 'wallet-popover',
    preloadRelPath: '../preload/wallet-popover.js',
    urlArgName: 'orivon-wallet-popover-url',
    align: 'right',
    background: PANEL_POPOVER_BACKGROUND,
    activeContents,
    registerIpc: (webContents, url, onContentHeight) => registerWalletPopoverIpc(webContents, url, {
      ...source,
      openPage: (address) => { popover.close(); places.openPage(address) },
      openSettings: () => { popover.close(); places.openSettings() },
      close: () => { popover.close() }
    }, onContentHeight)
  })
  return {
    toggle: (anchor, pressedAt) => { popover.toggle(anchor, {}, pressedAt) },
    prewarm: () => { popover.prewarm() },
    close: popover.close,
    isOpen: popover.isOpen,
    restack: popover.restack
  }
}

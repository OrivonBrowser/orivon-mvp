/** App-specific implementation details for extensions. */
export interface ChromeExtensionImpl {
  createTab?(
    details: chrome.tabs.CreateProperties,
  ): Promise<[Electron.WebContents, Electron.BaseWindow]>
  selectTab?(tab: Electron.WebContents, window: Electron.BaseWindow): void
  removeTab?(tab: Electron.WebContents, window: Electron.BaseWindow): void

  /**
   * Populate additional details to a tab descriptor which gets passed back to
   * background pages and content scripts.
   */
  assignTabDetails?(details: chrome.tabs.Tab, tab: Electron.WebContents): void

  /** Orivon patch (UPSTREAM.md patch 84): undefined for a window the extension is not given, a private one. */
  createWindow?(details: chrome.windows.CreateData): Promise<Electron.BaseWindow | undefined>
  removeWindow?(window: Electron.BaseWindow): void

  /**
   * Orivon patch (UPSTREAM.md patch 75): the `type` a window reports. The embedder answers 'popup' for a window an
   * extension created with `windows.create({ type: 'popup' })`; every other window is 'normal'.
   */
  windowType?(window: Electron.BaseWindow): 'normal' | 'popup'

  /**
   * Orivon patch (UPSTREAM.md patch 75): what `windows.update` asks of a window besides its `state`: the
   * bounds, `focused: true` and `drawAttention`.
   */
  updateWindow?(window: Electron.BaseWindow, props: chrome.windows.UpdateInfo): void

  /**
   * Orivon patch: when provided, used by tabs.ts's `update()` instead of
   * calling `tab.loadURL(url)` directly, so a `chrome.tabs.update({ url })`
   * navigation passes through the same URL policy a created tab does.
   */
  navigateTab?(tab: Electron.WebContents, url: string): void | Promise<void>

  /**
   * Orivon patch (UPSTREAM.md patch 65): the window a toolbar's own page (a
   * `<browser-action-list>` host) belongs to, so each window's toolbar shows and acts on that
   * window's active tab.
   */
  windowOf?(contents: Electron.WebContents): Electron.BaseWindow | undefined

  /**
   * Orivon patch (UPSTREAM.md patch 76): whether the page in front of `window` is a tab that some library
   * instance tracks (this one or another's). A click or `chrome.action.openPopup()` with no tab of this
   * instance in front opens a popup with no tab only when this answers false (an Orivon page, a tab of a
   * session no extension is in). Unset: false.
   */
  frontTracked?(window: Electron.BaseWindow): boolean

  /**
   * Orivon patch (UPSTREAM.md patch 70): the pages of the extension that are not tabs and not its popup, such
   * as a side panel's page, with the window each one belongs to. `chrome.runtime.getContexts` lists them.
   */
  extensionContexts?(
    extensionId: string,
  ): Array<{ contextType: 'SIDE_PANEL'; contents: Electron.WebContents; windowId: number }>

  /**
   * Orivon patch (UPSTREAM.md patch 70): a click on one of the extension's context-menu items, called before the
   * extension's `contextMenus.onClicked` is sent. The click is input the person made on the extension.
   */
  menuItemClicked?(extensionId: string, tab: Electron.WebContents): void

  /**
   * Orivon patch (UPSTREAM.md patch 67): when a tab already shows `url`, brings it to the front
   * and answers true. `chrome.runtime.openOptionsPage()` asks before it opens a tab.
   */
  activateTabShowing?(url: string): boolean

  requestPermissions?(
    extension: Electron.Extension,
    permissions: chrome.permissions.Permissions,
  ): Promise<boolean>
}

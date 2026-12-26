// The menu of a right-click on an extension's button.
import { Menu } from 'electron'
import type { BaseWindow, Extension, MenuItem, MenuItemConstructorOptions, Rectangle } from 'electron'
import { extensionPolicy } from '../policy.js'
import type { ContextMenus, PlatformCore } from '../types.js'

interface MenuManifest { homepage_url?: unknown, options_page?: unknown, options_ui?: { page?: unknown } }

/** The address of the extension's options page, on its own origin; undefined without one. */
function optionsUrl (extension: Extension): string | undefined {
  const manifest = extension.manifest as MenuManifest
  const page = manifest.options_page ?? manifest.options_ui?.page
  if (typeof page !== 'string' || page === '') return undefined
  const base = `chrome-extension://${extension.id}/`
  return URL.canParse(page, base) && new URL(page, base).href.startsWith(base) ? new URL(page, base).href : undefined
}

/** The extension's homepage when it is a web address, else its store page. */
function homepage (extension: Extension): string {
  const url = (extension.manifest as MenuManifest).homepage_url
  if (typeof url === 'string' && URL.canParse(url) && /^https?:$/.test(new URL(url).protocol)) return url
  return `https://chrome.google.com/webstore/detail/${extension.id}`
}

function ownMenu (core: PlatformCore, extension: Extension, items: MenuItem[], window: BaseWindow | undefined): Array<MenuItemConstructorOptions | MenuItem> {
  const open = (url: string): void => {
    const windowId = window === undefined || window.isDestroyed() ? undefined : window.id
    core.record.createTab(windowId === undefined ? { url } : { url, windowId })
      .catch((error: unknown) => { console.error('[extensions] could not open a tab from a button\'s menu:', error) })
  }
  const options = optionsUrl(extension)
  return [
    { label: extension.name, click: () => { open(homepage(extension)) } },
    { type: 'separator' },
    ...items,
    ...(items.length === 0 ? [] : [{ type: 'separator' as const }]),
    { label: 'Options', enabled: options !== undefined, click: () => { if (options !== undefined) open(options) } }
  ]
}

/** Shows the menu under the button. Throws for an extension that is not loaded. */
export function showActionMenu (core: PlatformCore, menus: Pick<ContextMenus, 'actionItems'>, extensionId: string, anchor: Rectangle, window: BaseWindow | undefined): void {
  const extension = core.session.extensions.getExtension(extensionId)
  if (extension == null) throw new Error(`Unregistered extension '${extensionId}'`)
  const items = menus.actionItems(extensionId, window)
  const build = extensionPolicy().buildActionMenu
  const template = build === undefined ? ownMenu(core, extension, items, window) : build(extensionId, items, core.session)
  const at = { x: Math.floor(anchor.x), y: Math.floor(anchor.y + anchor.height) }
  Menu.buildFromTemplate(template).popup(window === undefined ? at : { ...at, window })
}

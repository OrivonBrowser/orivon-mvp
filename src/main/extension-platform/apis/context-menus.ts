// `chrome.contextMenus`: the items extensions add to menus. Each extension's entries are its own, kept in memory
// until it is unloaded: no id or parent of one names anything of another's.
import { Menu, MenuItem } from 'electron'
import type { ContextMenuParams, Extension, MenuItemConstructorOptions, WebContents } from 'electron'
import { extensionPolicy } from '../policy.js'
import type { ContextMenus, PlatformCore, TabDetailsSource } from '../types.js'
import { buildTree, isChecked, matchesAny, radioRun, readEntry, withDescendants } from './context-menu-entries.js'
import type { Branch, Entry, MenuId } from './context-menu-entries.js'
import { menuIcon } from './context-menu-icon.js'

const BUTTON_CONTEXTS = ['all', 'action', 'browser_action', 'page_action']

type Entries = Map<MenuId, Entry>
/** A click on `entry`, one of `extensionId`'s. */
type Click = (extensionId: string, entry: Entry) => void

/** What a right-click can be on, and how the click says so. */
const PAGE_CONTEXTS: ReadonlyArray<readonly [string, (params: ContextMenuParams) => boolean]> = [
  ['all', () => true],
  ['page', (params) => params.pageURL !== ''],
  ['frame', (params) => params.frameURL !== ''],
  ['link', (params) => params.linkURL !== ''],
  ['selection', (params) => params.selectionText !== ''],
  ['editable', (params) => params.isEditable],
  ['image', (params) => params.mediaType === 'image'],
  ['video', (params) => params.mediaType === 'video'],
  ['audio', (params) => params.mediaType === 'audio']
]

function contextsOf (params: ContextMenuParams): Set<string> {
  return new Set(PAGE_CONTEXTS.filter(([, holds]) => holds(params)).map(([name]) => name))
}

function showsOnPage (entry: Entry, contexts: ReadonlySet<string>, params: ContextMenuParams): boolean {
  if (!entry.visible || !entry.contexts.some((context) => contexts.has(context))) return false
  const { matchesPattern } = extensionPolicy()
  const target = params.srcURL || params.linkURL
  if (entry.targetUrlPatterns.length > 0 && target && !matchesAny(entry.targetUrlPatterns, target, matchesPattern)) return false
  const document = params.frameURL || params.pageURL
  return entry.documentUrlPatterns.length === 0 || matchesAny(entry.documentUrlPatterns, document ?? '', matchesPattern)
}

/** Chrome's frame ids: 0 for a tab's own document, the frame's node for one inside it. */
function frameIdOf (params: ContextMenuParams): number | undefined {
  const frame = params.frame
  if (frame === null || frame === undefined) return undefined
  return frame.parent === null ? 0 : frame.frameTreeNodeId
}

export function installContextMenus (core: PlatformCore, details: TabDetailsSource): ContextMenus {
  const { session, router, record, host } = core
  const extensions = session.extensions ?? session
  const stored = new Map<string, Entries>()

  const of = (extensionId: string): Entries => {
    let entries = stored.get(extensionId)
    if (entries === undefined) stored.set(extensionId, entries = new Map())
    return entries
  }

  router.handle('contextMenus.create', ({ extension }, props: unknown) => {
    const entry = readEntry(props)
    if (entry === undefined) return
    const entries = of(extension.id)
    entries.set(entry.id, entry)
    if (entry.type !== 'radio' || !entry.checked) return
    for (const other of radioRun([...entries.values()], entry)) other.checked = other === entry
  }, { permission: 'contextMenus' })

  router.handle('contextMenus.remove', ({ extension }, id: MenuId) => {
    const entries = stored.get(extension.id)
    const entry = entries?.get(id)
    if (entries === undefined || entry === undefined) return
    for (const gone of withDescendants([...entries.values()], entry)) entries.delete(gone.id)
  }, { permission: 'contextMenus' })

  router.handle('contextMenus.removeAll', ({ extension }) => {
    // The extension keeps its place among the others: many clear and fill their menu again.
    stored.get(extension.id)?.clear()
  }, { permission: 'contextMenus' })

  extensions.on('extension-unloaded', (_event, extension) => { stored.delete(extension.id) })

  function clicked (extensionId: string, entry: Entry, tab: WebContents, params: ContextMenuParams | undefined): void {
    try {
      const extension = extensions.getExtension(extensionId)
      if (extension === null || extension === undefined || tab.isDestroyed()) return
      const seen = details.asInvoked(extension, tab)
      if (seen === undefined) {
        console.error(`[extensions] a menu item of ${extensionId} was clicked on an unknown tab`)
        return
      }
      const entries = [...(stored.get(extensionId)?.values() ?? [])]
      const checkable = entry.type === 'checkbox' || entry.type === 'radio'
      const wasChecked = checkable && isChecked(entries, entry)
      if (entry.type === 'checkbox') entry.checked = !wasChecked
      if (entry.type === 'radio') for (const other of radioRun(entries, entry)) other.checked = other === entry

      const frameId = params === undefined ? undefined : frameIdOf(params)
      const info = {
        menuItemId: entry.id,
        ...(entry.parentId === undefined ? {} : { parentMenuItemId: entry.parentId }),
        selectionText: params?.selectionText,
        linkUrl: params?.linkURL,
        srcUrl: params?.srcURL,
        pageUrl: params?.pageURL,
        frameUrl: params?.frameURL,
        mediaType: params?.mediaType,
        editable: params?.isEditable ?? false,
        checked: checkable && entry.checked,
        wasChecked,
        ...(frameId === undefined ? {} : { frameId })
      }
      try {
        host.menuItemClicked?.(extensionId, tab)
      } catch (error) {
        console.error(`[extensions] the shell failed on a menu click of ${extensionId}:`, error)
      }
      router.send(extensionId, 'contextMenus.onClicked', info, seen)
    } catch (error) {
      console.error(`[extensions] a menu click of ${extensionId} failed:`, error)
    }
  }

  function item (extensionId: string, branch: Branch, entries: readonly Entry[], selection: string, click: Click): MenuItem {
    const { entry, children } = branch
    const submenu = entry.type === 'normal' && children.length > 0
    const options: MenuItemConstructorOptions = {
      id: String(entry.id),
      label: selection === '' ? entry.title : entry.title.split('%s').join(selection),
      type: submenu ? 'submenu' : entry.type,
      click: () => { click(extensionId, entry) }
    }
    if (entry.enabled !== undefined) options.enabled = entry.enabled
    if (entry.type === 'checkbox' || entry.type === 'radio') options.checked = isChecked(entries, entry)
    if (submenu) options.submenu = menuOf(children.map((child) => item(extensionId, child, entries, selection, click)))
    return new MenuItem(options)
  }

  function menuOf (items: readonly MenuItem[]): Menu {
    const menu = new Menu()
    for (const each of items) menu.append(each)
    return menu
  }

  /** The extension's items for one right-click: one alone, or all of them under its name. */
  function pageItemsOf (extension: Extension, entries: readonly Entry[], tab: WebContents, params: ContextMenuParams, contexts: ReadonlySet<string>): MenuItem[] {
    const tree = buildTree(entries, (entry) => showsOnPage(entry, contexts, params))
    const click: Click = (id, entry) => { clicked(id, entry, tab, params) }
    const items = tree.map((branch) => item(extension.id, branch, entries, params.selectionText ?? '', click))
    const [first] = items
    if (first === undefined) return []
    const icon = menuIcon(extension)
    if (items.length === 1) {
      // A separator has no place for a picture.
      if (icon !== undefined && first.type !== 'separator') first.icon = icon
      return items
    }
    // The group has no id: no entry can be taken for it, and no parent can name it.
    return [new MenuItem({ label: extension.name, type: 'submenu', submenu: menuOf(items), ...(icon === undefined ? {} : { icon }) })]
  }

  return {
    pageItems: (tab, params) => {
      if (tab.isDestroyed() || tab.session !== session) return []
      const contexts = contextsOf(params)
      const items: MenuItem[] = []
      for (const [extensionId, entries] of stored) {
        try {
          const extension = extensions.getExtension(extensionId)
          if (extension === null || extension === undefined) continue
          items.push(...pageItemsOf(extension, [...entries.values()], tab, params, contexts))
        } catch (error) {
          console.error(`[extensions] could not build the menu items of ${extensionId}:`, error)
        }
      }
      return items
    },

    actionItems: (extensionId) => {
      try {
        const window = record.currentWindow()
        const tab = window === undefined ? undefined : record.frontTab(window)
        const extension = extensions.getExtension(extensionId)
        if (tab === undefined || extension === null || extension === undefined) return []
        const entries = [...(stored.get(extensionId)?.values() ?? [])]
        const tree = buildTree(entries, (entry) => entry.visible && entry.contexts.some((context) => BUTTON_CONTEXTS.includes(context)))
        const click: Click = (id, entry) => { clicked(id, entry, tab, undefined) }
        return tree.map((branch) => item(extensionId, branch, entries, '', click))
      } catch (error) {
        console.error(`[extensions] could not build the button's menu items of ${extensionId}:`, error)
        return []
      }
    }
  }
}

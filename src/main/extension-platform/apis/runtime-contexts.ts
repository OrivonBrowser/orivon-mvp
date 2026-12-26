// `chrome.runtime.getContexts`: every place the calling extension has a page or a worker open in this session.
import type { BaseWindow, Extension, WebContents } from 'electron'
import { committedUrl } from '../committed-url.js'
import type { OffscreenDocuments, PlatformCore, ToolbarActions } from '../types.js'
import { asOptions } from './notification-options.js'

export interface Context {
  contextId: string
  contextType: 'BACKGROUND' | 'OFFSCREEN_DOCUMENT' | 'POPUP' | 'SIDE_PANEL' | 'TAB'
  documentOrigin?: string
  documentUrl?: string
  frameId: number
  incognito: boolean
  tabId: number
  windowId: number
}

type Actions = Pick<ToolbarActions, 'openPopup'>

const windowId = (window: BaseWindow | undefined): number => window === undefined || window.isDestroyed() ? -1 : window.id

export function contextsOf (core: PlatformCore, offscreen: OffscreenDocuments, actions: Actions, extension: Extension): Context[] {
  const origin = `chrome-extension://${extension.id}`
  const found: Context[] = []

  // A page is listed by the document it holds, and one that has none yet by the address it is loading.
  const page = (kind: Context['contextType'], prefix: string, contents: WebContents | undefined, tabId: number, window: number): void => {
    if (contents === undefined || contents.isDestroyed() || contents.session !== core.session) return
    const url = committedUrl(contents) ?? contents.getURL()
    if (!url.startsWith(`${origin}/`)) return
    found.push({
      contextId: `${prefix}:${contents.id}`, contextType: kind, documentOrigin: origin, documentUrl: url,
      frameId: 0, incognito: false, tabId, windowId: window
    })
  }

  for (const [version, worker] of Object.entries(core.session.serviceWorkers.getAllRunning())) {
    if (!worker.scope.startsWith(`${origin}/`)) continue
    found.push({ contextId: `background:${version}`, contextType: 'BACKGROUND', frameId: -1, incognito: false, tabId: -1, windowId: -1 })
  }
  page('OFFSCREEN_DOCUMENT', 'offscreen', offscreen.documentOf(extension.id), -1, -1)
  const open = actions.openPopup()
  if (open !== undefined && open.popup.extensionId === extension.id && !open.popup.isDestroyed()) {
    page('POPUP', 'popup', open.popup.webContents, open.tabId, windowId(open.popup.parent))
  }
  for (const panel of core.host.extensionContexts?.(extension.id) ?? []) page('SIDE_PANEL', 'sidepanel', panel.contents, -1, panel.windowId)
  for (const tab of core.record.tabs()) {
    if (!tab.isDestroyed()) page('TAB', 'tab', tab, tab.id, windowId(core.record.windowOf(tab)))
  }
  return found
}

const listed = { contextTypes: 'contextType', contextIds: 'contextId', tabIds: 'tabId', windowIds: 'windowId', documentUrls: 'documentUrl', documentOrigins: 'documentOrigin' } as const

/** The contexts that match every field of `filter`; a field left out matches all. */
export function filtered (contexts: Context[], filter: unknown): Context[] {
  if (filter === undefined || filter === null) return contexts
  const given = asOptions(filter)
  if (given === undefined) throw new TypeError('Invalid context filter')
  const tests: Array<(context: Context) => boolean> = []
  for (const [name, key] of Object.entries(listed)) {
    const values = given[name]
    if (values === undefined || values === null) continue
    if (!Array.isArray(values)) throw new TypeError(`Invalid context filter: ${name}`)
    tests.push((context) => values.includes(context[key]))
  }
  const incognito = given['incognito']
  if (incognito !== undefined && incognito !== null) tests.push((context) => context.incognito === incognito)
  return contexts.filter((context) => tests.every((test) => test(context)))
}

// `chrome.tabCapture`: the picture and sound of a tab the person used the extension on.
import type { WebContents } from 'electron'
import { extensionPolicy } from '../policy.js'
import type { ExtensionCall, OffscreenDocuments, PlatformCore } from '../types.js'
import { Captures, isWebAddress } from './tab-capture-state.js'

const PERMISSION = { permission: 'tabCapture' }

export function installTabCapture ({ session, record, router }: PlatformCore, offscreen: OffscreenDocuments): void {
  const captures = new Captures(router)

  const liveTab = (id: unknown): WebContents | undefined => {
    const tab = typeof id === 'number' ? record.tabById(id) : undefined
    return tab === undefined || tab.isDestroyed() ? undefined : tab
  }

  const frontTab = (): WebContents | undefined => {
    const window = record.currentWindow()
    const tab = window === undefined ? undefined : record.frontTab(window)
    return tab === undefined || tab.isDestroyed() ? undefined : tab
  }

  const getMediaStreamId = ({ extension }: ExtensionCall, options: unknown): string => {
    const { targetTabId, consumerTabId } = (typeof options === 'object' && options !== null ? options : {}) as Record<string, unknown>
    const tab = targetTabId === undefined || targetTabId === null ? frontTab() : liveTab(targetTabId)
    if (tab === undefined) throw new Error('No tab to capture.')
    if (tab.session !== session) throw new Error('Cannot capture a tab of another session.')
    // The document the tab holds is judged, and the address it shows: a navigation under way makes them differ.
    if (!isWebAddress(tab.getURL()) || !isWebAddress(tab.mainFrame?.url ?? tab.getURL())) {
      throw new Error('Cannot capture this page: only an http(s) tab can be captured.')
    }
    const tabId = tab.id
    if (captures.holds(extension.id, tabId)) throw new Error('Cannot capture a tab with an active stream.')
    if (extensionPolicy().wasInvokedOn(extension.id, tabId) !== true) {
      throw new Error('Extension has not been invoked for the current page (see activeTab permission). Chrome pages cannot be captured.')
    }
    const consumer = consumerTabId === undefined || consumerTabId === null ? offscreen.documentOf(extension.id) : liveTab(consumerTabId)
    if (consumer === undefined) throw new Error('No page to use the stream: create an offscreen document or pass consumerTabId.')
    const streamId = tab.getMediaSourceId(consumer)
    extensionPolicy().recordCaptureGrant(extension.id, tabId)
    captures.start(extension.id, tabId, tab, consumer)
    return streamId
  }

  router.handle('tabCapture.getMediaStreamId', getMediaStreamId, PERMISSION)
  router.handle('tabCapture.getCapturedTabs', ({ extension }) =>
    captures.tabsOf(extension.id).map((tabId) => ({ tabId, status: 'active', fullscreen: false })), PERMISSION)

  const events = session.extensions ?? session
  events.on('extension-unloaded', (_event, extension) => { captures.endAllOf(extension.id) })
}

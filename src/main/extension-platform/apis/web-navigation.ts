// `chrome.webNavigation`: the frames of a tab and what they load.
import { webFrameMain, type WebContents, type WebFrameMain } from 'electron'
import type { PlatformCore, WebNavigation } from '../types.js'
import { frameFields } from './web-frames.js'
import { fields } from './window-requests.js'

/** A frame may go between an event and the reading of it: then this is undefined. */
function frameAt (processId: number, routingId: number): WebFrameMain | undefined {
  return webFrameMain.fromId(processId, routingId) ?? undefined
}

export function installWebNavigation (core: PlatformCore): WebNavigation {
  const { record, router } = core
  const watched = new WeakSet<WebContents>()
  const framesWatched = new WeakSet<WebFrameMain>()

  const send = (event: string, details: Record<string, unknown>): void => {
    router.send(undefined, `webNavigation.${event}`, { ...details, timeStamp: Date.now() })
  }
  /** A listener of Electron's: it must never throw, and a page that is gone is not read. */
  const guarded = <A extends unknown[]>(tab: WebContents, run: (...args: A) => void) => (...args: A): void => {
    try {
      if (!tab.isDestroyed()) run(...args)
    } catch (error) {
      console.error('[extensions] a navigation could not be told:', error)
    }
  }

  const watch = (tab: WebContents): void => {
    if (tab.isDestroyed() || watched.has(tab)) return
    watched.add(tab)
    const tabId = tab.id

    const committed = (event: string, url: string, frame: WebFrameMain | undefined): void => {
      if (frame === undefined) return
      send(event, { tabId, url, ...frameFields(frame), processId: frame.processId, transitionType: '', transitionQualifiers: [] })
    }
    const finished = (event: string, frame: WebFrameMain): void => {
      send(event, { tabId, url: frame.url, ...frameFields(frame), processId: frame.processId })
    }
    const loaded = (frame: WebFrameMain): void => { finished('onDOMContentLoaded', frame) }

    tab.on('did-start-navigation', guarded(tab, (details) => {
      const { frame, url, isSameDocument } = details
      if (isSameDocument || frame === null || frame === undefined) return
      send('onBeforeNavigate', { tabId, url, ...frameFields(frame), processId: frame.processId })
    }))
    tab.on('did-frame-navigate', guarded(tab, (_event, url, _code, _status, _isMainFrame, processId, routingId) => {
      committed('onCommitted', url, frameAt(processId, routingId))
    }))
    tab.on('did-navigate-in-page', guarded(tab, (_event, url, _isMainFrame, processId, routingId) => {
      committed('onHistoryStateUpdated', url, frameAt(processId, routingId))
    }))
    tab.on('did-frame-finish-load', guarded(tab, (_event, _isMainFrame, processId, routingId) => {
      const frame = frameAt(processId, routingId)
      if (frame !== undefined) finished('onCompleted', frame)
    }))
    tab.on('did-fail-provisional-load', guarded(tab, (_event, code, description, url, isMainFrame, processId, routingId) => {
      if (code === 0) return
      const frame = isMainFrame ? undefined : frameAt(processId, routingId)
      if (!isMainFrame && frame === undefined) return
      const where = frame === undefined
        ? { frameId: 0, parentFrameId: -1, frameType: 'outermost_frame', documentLifecycle: 'active' }
        : frameFields(frame)
      send('onErrorOccurred', { tabId, url, error: `net::${description}`, processId, ...where })
    }))
    tab.on('dom-ready', guarded(tab, () => { loaded(tab.mainFrame) }))
    tab.on('frame-created', guarded(tab, (_event, { frame }) => {
      // The top frame is told by the tab's own `dom-ready`.
      if (frame === null || frame === undefined || frame.parent === null || framesWatched.has(frame)) return
      framesWatched.add(frame)
      frame.on('dom-ready', guarded(tab, () => { if (!frame.isDestroyed()) loaded(frame) }))
    }))
  }

  const trackedTab = (id: unknown): WebContents | undefined => {
    const tab = typeof id === 'number' ? record.tabById(id) : undefined
    return tab === undefined || tab.isDestroyed() ? undefined : tab
  }

  /** A frame as `getFrame` answers it; undefined when it went while it was read. */
  const described = (frame: WebFrameMain): Record<string, unknown> | undefined => {
    try {
      return {
        url: frame.url,
        documentId: 'not-implemented',
        errorOccurred: false,
        ...frameFields(frame),
        processId: frame.processId,
        parentDocumentId: undefined
      }
    } catch {
      return undefined
    }
  }
  const framesOf = (tab: WebContents): Array<Record<string, unknown>> => {
    try {
      return tab.mainFrame.framesInSubtree.map(described).filter((frame) => frame !== undefined)
    } catch {
      return []
    }
  }

  record.on('tab-added', (tab) => {
    try {
      watch(tab)
    } catch (error) {
      console.error('[extensions] could not follow the navigations of a tab:', error)
    }
  })

  router.handle('webNavigation.getFrame', (_call, query) => {
    const { tabId, frameId } = fields(query)
    const tab = trackedTab(tabId)
    if (tab === undefined || typeof frameId !== 'number') return null
    return framesOf(tab).find((frame) => frame.frameId === frameId) ?? null
  }, { permission: 'webNavigation' })

  router.handle('webNavigation.getAllFrames', (_call, query) => {
    const tab = trackedTab(fields(query).tabId)
    return tab === undefined ? [] : framesOf(tab)
  }, { permission: 'webNavigation' })

  return {
    targetCreated: (source, target, url) => {
      try {
        if (source.isDestroyed() || target.isDestroyed()) return
        if (record.tabById(source.id) !== source || record.tabById(target.id) !== target) return
        let sourceProcessId = -1
        try {
          sourceProcessId = source.mainFrame.processId
        } catch { /* the source has no frame left */ }
        send('onCreatedNavigationTarget', { sourceTabId: source.id, sourceProcessId, sourceFrameId: 0, url, tabId: target.id })
      } catch (error) {
        console.error('[extensions] a new navigation target could not be told:', error)
      }
    }
  }
}

import * as electron from 'electron'
import type { ExtensionContext } from '../context'
import type { ExtensionEvent } from '../router'
import debug from 'debug'

const d = debug('electron-chrome-extensions:webNavigation')

type DocumentLifecycle = 'prerender' | 'active' | 'cached' | 'pending_deletion'

const getFrame = (frameProcessId: number, frameRoutingId: number) =>
  electron.webFrameMain.fromId(frameProcessId, frameRoutingId)

const getFrameId = (frame: Electron.WebFrameMain) =>
  frame === frame.top ? 0 : frame.frameTreeNodeId

const getParentFrameId = (frame: Electron.WebFrameMain) => {
  const parentFrame = frame?.parent
  return parentFrame ? getFrameId(parentFrame) : -1
}

// TODO(mv3): fenced_frame getter API needed
const getFrameType = (frame: Electron.WebFrameMain) =>
  !frame.parent ? 'outermost_frame' : 'sub_frame'

// TODO(mv3): add WebFrameMain API to retrieve this
const getDocumentLifecycle = (frame: Electron.WebFrameMain): DocumentLifecycle => 'active' as const

const getFrameDetails = (
  frame: Electron.WebFrameMain,
): chrome.webNavigation.GetFrameResultDetails => ({
  // TODO(mv3): implement new properties
  url: frame.url,
  documentId: 'not-implemented',
  documentLifecycle: getDocumentLifecycle(frame),
  errorOccurred: false,
  frameType: getFrameType(frame),
  // FIXME: frameId is missing from @types/chrome
  ...{
    frameId: getFrameId(frame),
  },
  parentDocumentId: undefined,
  parentFrameId: getParentFrameId(frame),
})

export class WebNavigationAPI {
  constructor(private ctx: ExtensionContext) {
    const handle = this.ctx.router.apiHandler()
    // Orivon patch: both handlers now declare `permission: 'webNavigation'`
    // -- router.ts's own onExtensionMessage already refuses a call from an
    // extension whose manifest lacks it. The events this class broadcasts
    // (sendNavigationEvent) are gated the same way, per listener, through
    // the filter extension-host.ts installs with setEventListenerFilter.
    handle('webNavigation.getFrame', this.getFrame.bind(this), { permission: 'webNavigation' })
    handle('webNavigation.getAllFrames', this.getAllFrames.bind(this), { permission: 'webNavigation' })

    this.ctx.store.on('tab-added', this.observeTab.bind(this))
  }

  /** Orivon patch (UPSTREAM.md 29): 'tab-added' fires again for the SAME webContents each time its tab is
   * handed to another window, and a second listener set would send every webNavigation event twice. */
  private observedTabs = new WeakSet<Electron.WebContents>()

  private observeTab(tab: Electron.WebContents) {
    if (this.observedTabs.has(tab)) return
    this.observedTabs.add(tab)
    tab.on('did-start-navigation', this.onBeforeNavigate.bind(this, tab))
    tab.on('did-frame-finish-load', this.onFinishLoad.bind(this, tab))
    tab.on('did-frame-navigate', this.onCommitted.bind(this, tab))
    tab.on('did-navigate-in-page', this.onHistoryStateUpdated.bind(this, tab))
    tab.on('did-fail-provisional-load', this.onFailedLoad.bind(this, tab))

    tab.on('frame-created', (_e, { frame }) => {
      if (!frame || frame.top === frame) return

      frame.on('dom-ready', () => {
        this.onDOMContentLoaded(tab, frame)
      })
    })

    // Main frame dom-ready event
    tab.on('dom-ready', () => {
      if ('mainFrame' in tab) {
        this.onDOMContentLoaded(tab, tab.mainFrame)
      }
    })
  }

  private getFrame(
    event: ExtensionEvent,
    details: chrome.webNavigation.GetFrameDetails,
  ): chrome.webNavigation.GetFrameResultDetails | null {
    const tab = this.ctx.store.getTabById(details.tabId)
    if (!tab) return null

    let targetFrame: Electron.WebFrameMain | undefined

    if (typeof details.frameId === 'number') {
      const mainFrame = tab.mainFrame
      targetFrame = mainFrame.framesInSubtree.find((frame: any) => {
        const isMainFrame = frame === frame.top
        return isMainFrame ? details.frameId === 0 : details.frameId === frame.frameTreeNodeId
      })
    }

    return targetFrame ? getFrameDetails(targetFrame) : null
  }

  private getAllFrames(
    event: ExtensionEvent,
    details: chrome.webNavigation.GetFrameDetails,
  ): chrome.webNavigation.GetAllFrameResultDetails[] | null {
    const tab = this.ctx.store.getTabById(details.tabId)
    if (!tab || !('mainFrame' in tab)) return []
    return (tab as any).mainFrame.framesInSubtree.map(getFrameDetails)
  }

  private sendNavigationEvent = (eventName: string, details: { url: string }) => {
    d(`${eventName} [url: ${details.url}]`)
    this.ctx.router.broadcastEvent(`webNavigation.${eventName}`, details)
  }

  /** Orivon patch (UPSTREAM.md patch 100): a page in `source` opened the tab `target` at `url`. Which of the
   * page's frames asked is not known here, so its main one is named. */
  createdNavigationTarget(source: Electron.WebContents, target: Electron.WebContents, url: string) {
    const details: chrome.webNavigation.WebNavigationSourceCallbackDetails = {
      sourceTabId: source.id,
      sourceProcessId: source.mainFrame?.processId ?? -1,
      sourceFrameId: 0,
      url,
      tabId: target.id,
      timeStamp: Date.now(),
    }
    this.sendNavigationEvent('onCreatedNavigationTarget', details)
  }

  private onFailedLoad = (
    tab: Electron.WebContents,
    _event: Electron.Event,
    errorCode: number,
    errorDescription: string,
    url: string,
    isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number,
  ) => {
    if (!errorCode) return
    const frame = getFrame(frameProcessId, frameRoutingId)
    // A frame that committed nothing may be gone already; only the main one can still be named.
    if (!frame && !isMainFrame) return

    const details = {
      frameId: isMainFrame || !frame ? 0 : getFrameId(frame),
      parentFrameId: isMainFrame || !frame ? -1 : getParentFrameId(frame),
      frameType: isMainFrame ? 'outermost_frame' : 'sub_frame',
      documentLifecycle: 'active' as const,
      processId: frameProcessId,
      tabId: tab.id,
      timeStamp: Date.now(),
      url,
      error: `net::${errorDescription}`,
    }
    this.sendNavigationEvent('onErrorOccurred', details)
  }

  private onBeforeNavigate = (
    tab: Electron.WebContents,
    {
      url,
      isSameDocument,
      frame,
    }: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>,
  ) => {
    if (isSameDocument) return
    if (!frame) return

    const details: chrome.webNavigation.WebNavigationParentedCallbackDetails = {
      frameId: getFrameId(frame),
      frameType: getFrameType(frame),
      documentLifecycle: getDocumentLifecycle(frame),
      parentFrameId: getParentFrameId(frame),
      processId: frame ? frame.processId : -1,
      tabId: tab.id,
      timeStamp: Date.now(),
      url,
    }

    this.sendNavigationEvent('onBeforeNavigate', details)
  }

  private onCommitted = (
    tab: Electron.WebContents,
    _event: Electron.Event,
    url: string,
    _httpResponseCode: number,
    _httpStatusText: string,
    _isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number,
  ) => {
    const frame = getFrame(frameProcessId, frameRoutingId)
    if (!frame) return

    const details: chrome.webNavigation.WebNavigationTransitionCallbackDetails = {
      frameId: getFrameId(frame),
      // NOTE: workaround for property missing in type
      ...{
        parentFrameId: getParentFrameId(frame),
      },
      frameType: getFrameType(frame),
      transitionType: '', // TODO(mv3)
      transitionQualifiers: [], // TODO(mv3)
      documentLifecycle: getDocumentLifecycle(frame),
      processId: frameProcessId,
      tabId: tab.id,
      timeStamp: Date.now(),
      url,
    }
    this.sendNavigationEvent('onCommitted', details)
  }

  private onHistoryStateUpdated = (
    tab: Electron.WebContents,
    event: Electron.Event,
    url: string,
    isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number,
  ) => {
    const frame = getFrame(frameProcessId, frameRoutingId)
    if (!frame) return

    const details: chrome.webNavigation.WebNavigationTransitionCallbackDetails & {
      parentFrameId: number
    } = {
      transitionType: '', // TODO
      transitionQualifiers: [], // TODO
      frameId: getFrameId(frame),
      parentFrameId: getParentFrameId(frame),
      frameType: getFrameType(frame),
      documentLifecycle: getDocumentLifecycle(frame),
      processId: frameProcessId,
      tabId: tab.id,
      timeStamp: Date.now(),
      url,
    }
    this.sendNavigationEvent('onHistoryStateUpdated', details)
  }

  private onDOMContentLoaded = (tab: Electron.WebContents, frame: Electron.WebFrameMain) => {
    const details: chrome.webNavigation.WebNavigationParentedCallbackDetails = {
      frameId: getFrameId(frame),
      parentFrameId: getParentFrameId(frame),
      frameType: getFrameType(frame),
      documentLifecycle: getDocumentLifecycle(frame),
      processId: frame.processId,
      tabId: tab.id,
      timeStamp: Date.now(),
      url: frame.url,
    }
    this.sendNavigationEvent('onDOMContentLoaded', details)
  }

  private onFinishLoad = (
    tab: Electron.WebContents,
    event: Electron.Event,
    isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number,
  ) => {
    const frame = getFrame(frameProcessId, frameRoutingId)
    if (!frame) return

    // Orivon patch (UPSTREAM.md patch 100): the address of the frame that loaded, not of the tab.
    const url = frame.url
    const details: chrome.webNavigation.WebNavigationParentedCallbackDetails = {
      frameId: getFrameId(frame),
      parentFrameId: getParentFrameId(frame),
      frameType: getFrameType(frame),
      documentLifecycle: getDocumentLifecycle(frame),
      processId: frameProcessId,
      tabId: tab.id,
      timeStamp: Date.now(),
      url,
    }
    this.sendNavigationEvent('onCompleted', details)
  }
}

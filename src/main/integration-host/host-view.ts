// One sealed host's view: offscreen, never attached to a window, in the host's own session, loading the integration's document
// from its own pinned bundle. Nobody watches it, so a dialog, a popup, a download, a permission and every navigation away are
// refused rather than shown.
import { WebContentsView } from 'electron'
import type { MessagePortMain, Session, WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { INTEGRATION_HOST_AGENT_ARGUMENT, INTEGRATION_HOST_ENTRY_ARGUMENT, INTEGRATION_HOST_NATIVE_ARGUMENT, INTEGRATION_HOST_NET_ARGUMENT, INTEGRATION_HOST_PACKAGE_ARGUMENT, INTEGRATION_HOST_PORT_CHANNEL, INTEGRATION_HOST_PROVIDES_ARGUMENT, INTEGRATION_HOST_TUNNEL_DATAGRAMS_ARGUMENT, INTEGRATION_HOST_READY_CHANNEL, INTEGRATION_HOST_TUNNEL_ARGUMENT } from '../channels.js'
import { lockNavigation } from '../shell/lock-navigation.js'
import { componentLaunchArgument } from './component-launch.js'
import type { ComponentLaunch } from './component-launch.js'
import { createHostConsoleLimit, relayedLevel } from './host-console.js'
import { assertHostConfined, openHostSession } from './host-session.js'
import type { HostSessionSpec } from './host-session.js'
import type { OpenedHost } from './host-process.js'
import { loadWithin } from './load-within.js'

export interface HostViewSpec extends HostSessionSpec {
  /** The document to load: the declaration's own entry, so the first load never meets a redirect that the navigation lock refuses. */
  readonly entryUrl: string
  /**
   * The preload that checks the document is the declared entry and stands `window.orivonIntegration` in it. When given, the host
   * is not open until that preload says so; absent only where a page is measured with no integration surface at all.
   */
  readonly preload?: string
  /** The declaration declares a socket kind: its preload is told so, and stands `orivonIntegration.net` and the routed fetch; a component's document is given the sockets for its Worker only. */
  readonly egress?: boolean
  /** What the page may provide: each declared code with the functions it must implement. Absent, the page may provide nothing. */
  readonly provides?: Readonly<Record<string, readonly string[]>>
  /** The declaration is a tunnel that declares a socket kind: its preload is also told so, and stands `orivonIntegration.provideTunnel`. */
  readonly tunnel?: boolean
  /** The tunnel's declared `kinds` holds `udp`, so its `provideTunnel` takes an opener of datagram channels. */
  readonly tunnelDatagrams?: boolean
  /** The row is an AI agent's: its preload is told so, and stands `orivonIntegration.agent`. A component's document never is. */
  readonly agent?: boolean
  /** Its declaration names programs: its preload is told so, and stands `orivonIntegration.native`. A component's document never is. */
  readonly native?: boolean
  /** The package the integration belongs to, by the browser's record of its address: a test build hands the page host the value it was given under this name and no other. A component's document is never told it. */
  readonly packageName?: string
  /** Called with the web contents before the first load, so whatever answers a request of the document is in place when its script first runs. */
  readonly beforeLoad?: (contents: WebContents) => void
  /** What a component's host document runs; the preload reads it from a launch argument. */
  readonly component?: ComponentLaunch
  /** Calls off the load, for a host that is stopped while its document is still loading. */
  readonly signal?: AbortSignal
  /** Written over every line the page's console is relayed as: a private session's host takes the site's addresses out of what a page quotes (a stack names its own script). */
  readonly hide?: (text: string) => string
}

export interface HostView {
  /** Never read: held so the view is not collected while its web contents are in use, which would destroy them. */
  readonly view: WebContentsView
  readonly session: Session
  readonly webContents: WebContents
  /** Closes the view. What the session holds is cleared by `clearHostStorage`, when the integration goes. */
  readonly close: () => void
}

const SIZE = { width: 800, height: 600 }
/** How long a document's preload may take to report itself ready after the document has loaded. */
const READY_TIMEOUT_MS = 5_000

/**
 * Every web contents a host (or a panel of one) runs in. The checks that count a site's open pages read it, because a hidden
 * document that Orivon opened itself is not a page the person has open; it is decided here, never by the name of a partition.
 */
const hostContents = new WeakSet<WebContents>()

export function isIntegrationHost (contents: WebContents): boolean {
  return hostContents.has(contents)
}

/** Records a web contents as an integration's, for the panels of a host that are not the host's own view. */
export function markIntegrationHost (contents: WebContents): void {
  hostContents.add(contents)
}

function reportFailures (label: string, contents: WebContents, hide: (text: string) => string = (text) => text): (text: string) => void {
  const say = createHostConsoleLimit((text, level) => { console[level](`[orivon][integration-host ${label}] ${text}`) })
  contents.on('console-message', (details) => {
    const level = relayedLevel(details)
    // Hidden before the line is cut to its length, so an address the cut falls in is not left half-written.
    if (level !== null) say(hide(details.message), level)
  })
  contents.on('render-process-gone', (_event, details) => {
    console.error(`[orivon][integration-host ${label}] ${hide(`the renderer died: ${details.reason} (exit ${String(details.exitCode)})`)}`)
  })
  // For what the browser says of the page, which is within the page's own allowance of lines.
  return (text) => { say(hide(text), 'warn') }
}

/** Watches for the preload's ready message from the main frame; the listener is in place before the load, which can finish first. */
export function watchReady (contents: WebContents): () => Promise<void> {
  let seen = false
  let wake: (() => void) | undefined
  contents.ipc.on(INTEGRATION_HOST_READY_CHANNEL, (event) => {
    if (event.senderFrame === null || event.senderFrame !== contents.mainFrame) return
    seen = true
    wake?.()
  })
  return async () => {
    if (seen) return
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('the host\'s preload never reported ready')) }, READY_TIMEOUT_MS)
      wake = () => { clearTimeout(timer); resolve() }
    })
  }
}

/** What the preload of a host is told at launch: the entry, what the page may provide, and each thing the browser gave this host from its own record. A component's document is never told the tunnel or the agent. */
function launchArguments (spec: HostViewSpec): string[] {
  const page = spec.component === undefined
  return [
    `${INTEGRATION_HOST_ENTRY_ARGUMENT}${spec.entryUrl}`,
    `${INTEGRATION_HOST_PROVIDES_ARGUMENT}${JSON.stringify(spec.provides ?? {})}`,
    ...(spec.component === undefined ? [] : [componentLaunchArgument(spec.component)]),
    ...(spec.egress === true ? [INTEGRATION_HOST_NET_ARGUMENT] : []),
    ...(spec.egress === true && page && spec.tunnel === true ? [INTEGRATION_HOST_TUNNEL_ARGUMENT] : []),
    ...(spec.egress === true && page && spec.tunnel === true && spec.tunnelDatagrams === true ? [INTEGRATION_HOST_TUNNEL_DATAGRAMS_ARGUMENT] : []),
    ...(spec.agent === true && page ? [INTEGRATION_HOST_AGENT_ARGUMENT] : []),
    ...(spec.native === true && page ? [INTEGRATION_HOST_NATIVE_ARGUMENT] : []),
    ...(spec.packageName !== undefined && page ? [`${INTEGRATION_HOST_PACKAGE_ARGUMENT}${spec.packageName}`] : [])
  ]
}

/** Opens the host. The session is confined and checked once more right before the first load. */
export async function openHostView (spec: HostViewSpec): Promise<HostView> {
  const hostSession = await openHostSession(spec)
  const view = new WebContentsView({
    webPreferences: {
      session: hostSession,
      ...(spec.preload === undefined ? {} : { preload: spec.preload, additionalArguments: launchArguments(spec) }),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: true,
      backgroundThrottling: false,
      spellcheck: false,
      // Nobody watches a host: a native alert box could never be answered, and the page must not be able to raise one.
      disableDialogs: true
    }
  })
  const { webContents } = view
  hostContents.add(webContents)
  const close = (): void => {
    if (!webContents.isDestroyed()) webContents.close()
  }
  try {
    view.setBounds({ x: 0, y: 0, ...SIZE })
    webContents.setAudioMuted(true)
    // The other belt against a connection the handler and the seal never see: WebRTC's own dial.
    webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    const note = reportFailures(spec.declarationId, webContents, spec.hide)
    // Before the first load: no popup, and no navigation away from the document it is loaded with.
    lockNavigation(webContents, undefined, (url) => { note(`refused a navigation to ${url}`) })
    spec.beforeLoad?.(webContents)
    const whenReady = spec.preload === undefined ? undefined : watchReady(webContents)
    await assertHostConfined(hostSession, spec.tunnelOf)
    await loadWithin(async () => { await webContents.loadURL(spec.entryUrl) }, spec.signal)
    if (originFromUrl(webContents.getURL()) !== spec.origin) throw new Error('the host document did not settle at the integration\'s origin')
    if (webContents.getURL() !== new URL(spec.entryUrl).href) throw new Error('the host document is not the declared entry')
    await whenReady?.()
  } catch (error) {
    close()
    throw error
  }
  return { view, session: hostSession, webContents, close }
}

/** The host as the adapter sees it: its renderer, a way to hand the document its end of the channel, and when it is gone. */
export function openedHostOf (host: HostView): OpenedHost {
  const { webContents } = host
  return {
    pid: webContents.getOSProcessId(),
    deliverPort: (port) => { webContents.mainFrame.postMessage(INTEGRATION_HOST_PORT_CHANNEL, null, [port as MessagePortMain]) },
    close: host.close,
    onGone: (listener) => {
      if (webContents.isDestroyed()) { listener(0); return }
      webContents.once('destroyed', () => { listener(0) })
      webContents.on('render-process-gone', (_event, details) => { listener(details.exitCode) })
    }
  }
}

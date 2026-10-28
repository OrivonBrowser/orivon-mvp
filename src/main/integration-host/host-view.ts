// One sealed host's view: offscreen, never attached to a window, in the host's own session, loading the integration's document
// from its own pinned bundle. Nobody watches it, so a dialog, a popup, a download, a permission and every navigation away are
// refused rather than shown.
import { WebContentsView } from 'electron'
import type { Session, WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { lockNavigation } from '../shell/lock-navigation.js'
import { assertHostConfined, openHostSession } from './host-session.js'
import type { HostSessionSpec } from './host-session.js'

export interface HostViewSpec extends HostSessionSpec {
  /** The document to load: the declaration's own entry, so the first load never meets a redirect that the navigation lock refuses. */
  readonly entryUrl: string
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

function reportFailures (label: string, contents: WebContents): void {
  contents.on('console-message', (details) => {
    if (details.level === 'warning' || details.level === 'error') console.error(`[orivon][integration-host ${label}] ${details.message}`)
  })
  contents.on('render-process-gone', (_event, details) => {
    console.error(`[orivon][integration-host ${label}] the renderer died: ${details.reason} (exit ${String(details.exitCode)})`)
  })
}

/** Opens the host. The session is confined and checked once more right before the first load. */
export async function openHostView (spec: HostViewSpec): Promise<HostView> {
  const hostSession = await openHostSession(spec)
  const view = new WebContentsView({
    webPreferences: {
      session: hostSession,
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
  const close = (): void => {
    if (!webContents.isDestroyed()) webContents.close()
  }
  try {
    view.setBounds({ x: 0, y: 0, ...SIZE })
    webContents.setAudioMuted(true)
    // The other belt against a connection the handler and the seal never see: WebRTC's own dial.
    webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    // Before the first load: no popup, and no navigation away from the document it is loaded with.
    lockNavigation(webContents)
    reportFailures(spec.declarationId, webContents)
    await assertHostConfined(hostSession, spec.tunnelOf)
    await webContents.loadURL(spec.entryUrl)
    if (originFromUrl(webContents.getURL()) !== spec.origin) throw new Error('the host document did not settle at the integration\'s origin')
  } catch (error) {
    close()
    throw error
  }
  return { view, session: hostSession, webContents, close }
}

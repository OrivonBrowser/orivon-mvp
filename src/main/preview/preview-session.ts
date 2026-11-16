// The session one preview runs in, and the lockdown of the view that shows it. Everything that keeps a preview from reaching anything
// is here or in the policy its pages are served with (`preview-serve.ts`): a session in memory with no cache, no permission to give,
// no download to take, every request refused but the preview's own, a proxy that leads nowhere for whatever a policy cannot name
// (WebRTC's connections, resource hints), and a view that cannot leave its address or open a window. The same belts as the isolated web
// contexts (`../sessions/web-context-host.ts`), where the reasons for the discard-port proxy are written down.

import { session as electronSession, WebContentsView } from 'electron'
import type { Session, WebContents } from 'electron'
import { markOwnProxy } from '../route/own-proxy.js'
import type { PreviewHooks } from './preview-ports.js'
import { navigationStaysInside, previewPartition } from './preview-rules.js'

/** The discard port on loopback: nothing answers there, so a connection the session's own network stack makes outside the handlers below dies. */
const ESCAPE_PROXY = 'http://127.0.0.1:9'

const refusal = (): Response => new Response('Orivon: a preview reaches nothing but its own files', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } })

/** The session of `slot`, made once and set up before anything loads in it. */
export async function configurePreviewSession (slot: number, hooks: PreviewHooks): Promise<Session> {
  const target = electronSession.fromPartition(previewPartition(slot), { cache: false })
  // Its proxy is the one set below, which confines it harder than a tunnel's front would.
  markOwnProxy(target)
  // Not redundant with the permission gate every session gets: that one allows some permissions browser-wide and asks the person for others, and a
  // preview may be given none of them. Devices are answered separately by Chromium, so they have their own line.
  target.setDevicePermissionHandler(() => false)
  target.setPermissionCheckHandler(() => false)
  target.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
  target.setDisplayMediaRequestHandler((_request, callback) => { callback(null) })
  target.removeAllListeners('will-download')
  target.on('will-download', (event) => { event.preventDefault() })
  // The one listener a session may have: a request that leaves the preview is cancelled here, WebSocket handshakes among them.
  target.webRequest.onBeforeRequest((details, callback) => {
    if (hooks.allows(details.url)) {
      callback({})
      return
    }
    hooks.blocked(details.url)
    callback({ cancel: true })
  })
  // Awaited before anything loads: the belt for what the handlers do not see must be live from the first request.
  await target.setProxy({ mode: 'fixed_servers', proxyRules: ESCAPE_PROXY, proxyBypassRules: '<-loopback>' })
  if (target.protocol.isProtocolHandled('https')) target.protocol.unhandle('https')
  target.protocol.handle('https', async (request) => await hooks.answer(request))
  if (target.protocol.isProtocolHandled('http')) target.protocol.unhandle('http')
  target.protocol.handle('http', (request) => {
    hooks.blocked(request.url)
    return refusal()
  })
  return target
}

/** Empties a session of everything a preview left in it: connections first, then storage, cookies and cache. */
export async function wipePreviewSession (target: Session): Promise<void> {
  await target.closeAllConnections()
  await target.clearData()
}

const PREVIEW_PREFERENCES = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webSecurity: true,
  webviewTag: false,
  navigateOnDragDrop: false
} as const

/** The view a preview is shown in: no preload, so the page has no `orivon` object and nothing of the shell's, and the same web preferences as every tab otherwise. */
export function makePreviewView (target: Session): WebContentsView {
  return new WebContentsView({ webPreferences: { session: target, ...PREVIEW_PREFERENCES } })
}

/**
 * The view an inspection runs a page in: the preferences of a preview's view, drawn off screen into memory and never attached to a window,
 * so it cannot be seen or heard. No one answers a dialog of an unseen page, so none is raised, and its timers keep their pace. Its sound is
 * muted by the view (`preview-inspect-view.ts`), which does not reach speech: on Windows and macOS `speechSynthesis` goes through the
 * system's voice service, outside the page's own audio. Blink lets a page speak only under the autoplay policy, so an inspection, which never
 * has a user's activation, is given the policy that asks for one. Autoplay of media with sound fails in it too, a small loss of fidelity
 * against a page that nobody hears. What a page may do with a print dialog or a modal is stopped in the page's own policy (`INSPECT_SANDBOX`).
 */
export function makeInspectionView (target: Session): WebContentsView {
  return new WebContentsView({
    webPreferences: { session: target, ...PREVIEW_PREFERENCES, offscreen: true, backgroundThrottling: false, disableDialogs: true, spellcheck: false, autoplayPolicy: 'document-user-activation-required' }
  })
}

/** Keeps a preview's view on its own files: a navigation, a redirect or a frame that leaves them is stopped, no window opens, and no connection of the page's goes through a WebRTC policy that would let it use UDP. */
export function lockPreview (contents: WebContents, cid: string, blocked: (url?: string) => void): void {
  contents.setWindowOpenHandler((details) => {
    blocked(details.url)
    return { action: 'deny' }
  })
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  const refuse = (event: { preventDefault: () => void, url: string }, mainFrame: boolean): void => {
    if (navigationStaysInside(event.url, cid, mainFrame)) return
    blocked(event.url)
    event.preventDefault()
  }
  contents.on('will-navigate', (event) => { refuse(event, true) })
  contents.on('will-redirect', (event) => { refuse(event, event.isMainFrame) })
  contents.on('will-frame-navigate', (event) => { refuse(event, event.isMainFrame) })
}

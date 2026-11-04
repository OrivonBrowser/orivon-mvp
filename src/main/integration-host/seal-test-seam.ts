// Test builds only: opens the seal probe's page in a sealed host, or in a control session that has none of the host's belts,
// so an end-to-end run can measure which of the page's attempts reach a loopback probe in each. Gated on the compiled-in flag
// of the developer grant, so an ordinary build carries none of it: scripts/check-dev-grant-absent.mjs looks for the global
// below in the output. Reachable only from Node code already running in this process (Playwright's evaluate()).
import { net, session as electronSession, WebContentsView } from 'electron'
import type { Session, WebContents } from 'electron'
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import { hostPartition } from './host-partition.js'
import { openHostView } from './host-view.js'
import type { HostView } from './host-view.js'
import { clearHostStorage } from './host-session.js'
import type { TunnelOf } from './host-session.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** `control`: no belt of the host at all. `belts`: the host with the page's own policy header taken off, so the session's belts are what is measured. `sealed`: the host as shipped. */
export type SealMode = 'control' | 'belts' | 'sealed'

export interface SealRequest {
  readonly mode: SealMode
  /** The folder of a loader store holding the probe's pinned bundle. */
  readonly folder: string
  readonly origin: string
  readonly declarationId: string
  readonly bundleHash: string
  /** Where the dictionary download is aimed instead of the address the host sets (every mode; the host's own address is checked by the unit test). */
  readonly dictionaryUrl?: string
}

export interface SealSeam {
  open: (request: SealRequest) => Promise<string>
  /** Calls the page's global function `name` with one argument and returns what it reports. */
  call: (id: string, name: string, argument?: unknown) => Promise<unknown>
  /** Types into the page's field with real key events. */
  type: (id: string, text: string) => Promise<void>
  resolveProxy: (id: string, url: string) => Promise<string>
  /** Opens a connection ahead of a request, through the session's own call: the page's preconnect hint is not acted on by this build, so this is what shows where a preconnect would go. */
  preconnect: (id: string, url: string) => void
  tunnelOf: (id: string) => string | undefined
  partitionOf: (id: string) => string | undefined
  /** The operating-system process of the host's renderer. */
  pidOf: (id: string) => number
  /** What the page wrote to its console since it was opened: the engine says there when it ignores a call, such as print() in a sandbox with no modals. */
  consoleOf: (id: string) => string[]
  /** Clears everything the session of the request's declaration holds, as removing the integration does. */
  clearStorage: (request: Pick<SealRequest, 'origin' | 'declarationId'>) => Promise<void>
  startNetLog: (id: string, path: string) => Promise<void>
  stopNetLog: (id: string) => Promise<void>
  close: (id: string) => Promise<void>
}

declare global {
  // Undefined except inside a process this seam was installed in.
  var __orivonDevIntegrationHostSeal: SealSeam | undefined
}

interface Open {
  readonly session: Session
  readonly webContents: WebContents
  readonly close: () => void
  readonly host: HostView | undefined
  readonly partition: string | undefined
  readonly console: string[]
}

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json' }

/** The probe's files answered as they are, with no policy header: what a page gets from a session that has none of the host's belts. */
function plainHandler (folder: string, origin: string): (request: Request) => Promise<Response> {
  const storage = nodeLoaderStorageIn(folder)
  return async (request) => {
    const url = new URL(request.url)
    if (url.origin !== origin) return await net.fetch(request, { bypassCustomProtocolHandlers: true })
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    const bytes = await storage.readAsset(origin, path)
    if (bytes === undefined) return new Response('not found', { status: 404 })
    const headers: Record<string, string> = { 'content-type': TYPES[path.slice(path.lastIndexOf('.') + 1)] ?? 'application/octet-stream' }
    if (path === '/sw.js') headers['service-worker-allowed'] = '/'
    return new Response(new Uint8Array(bytes), { headers })
  }
}

function plainView (control: Session): WebContentsView {
  return new WebContentsView({ webPreferences: { session: control, sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false, disableDialogs: true } })
}

async function openControl (request: SealRequest): Promise<Open> {
  const control = electronSession.fromPartition(`seal-control-${Math.random().toString(36).slice(2)}`, { cache: false })
  if (request.dictionaryUrl !== undefined) {
    control.setSpellCheckerDictionaryDownloadURL(request.dictionaryUrl)
    control.setSpellCheckerLanguages(['en-US'])
    control.setSpellCheckerEnabled(true)
  }
  control.protocol.handle('https', plainHandler(request.folder, request.origin))
  const view = plainView(control)
  // A popup is allowed to open here, hidden, because the probe measures whether the request leaves.
  view.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false } }))
  const messages: string[] = []
  view.webContents.on('console-message', (details) => { messages.push(details.message) })
  await view.webContents.loadURL(`${request.origin}/`)
  return { session: control, webContents: view.webContents, close: () => { view.webContents.close() }, host: undefined, partition: undefined, console: messages }
}

/** Answers every document of the session without a Content-Security-Policy, so the page has no policy of its own and only the session's belts are measured. A response from `protocol.handle` never reaches `onHeadersReceived`, so the handler is wrapped as it is registered. */
function withoutPagePolicy (target: Session): void {
  const { protocol } = target
  const handle = protocol.handle.bind(protocol)
  protocol.handle = (scheme, handler) => {
    handle(scheme, async (request) => {
      const response = await handler(request)
      const headers = new Headers(response.headers)
      headers.delete('content-security-policy')
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
    })
  }
}

async function openHost (request: SealRequest, tunnelOf: TunnelOf): Promise<Open> {
  const partition = hostPartition(request.origin, request.declarationId)
  if (partition === null) throw new Error('not a declaration a host can be made for')
  if (request.mode === 'belts') withoutPagePolicy(electronSession.fromPartition(partition, { cache: false }))
  const host = await openHostView({ origin: request.origin, declarationId: request.declarationId, entryUrl: `${request.origin}/`, source: { storage: nodeLoaderStorageIn(request.folder), bundleHash: request.bundleHash }, tunnelOf })
  if (request.dictionaryUrl !== undefined) host.session.setSpellCheckerDictionaryDownloadURL(request.dictionaryUrl)
  const messages: string[] = []
  host.webContents.on('console-message', (details) => { messages.push(details.message) })
  return { session: host.session, webContents: host.webContents, close: host.close, host, partition, console: messages }
}

/** Installs the seam when this is a test build. */
export function installSealSeamGlobal (tunnelOf: TunnelOf): void {
  if (!SEAM_ENABLED) return
  const opened = new Map<string, Open>()
  let counter = 0
  const find = (id: string): Open => {
    const found = opened.get(id)
    if (found === undefined) throw new Error('no such seal run')
    return found
  }
  globalThis.__orivonDevIntegrationHostSeal = {
    open: async (request) => {
      const made = request.mode === 'control' ? await openControl(request) : await openHost(request, tunnelOf)
      counter += 1
      const id = String(counter)
      opened.set(id, made)
      return id
    },
    call: async (id, name, argument) => await find(id).webContents.executeJavaScript(`window[${JSON.stringify(name)}](${JSON.stringify(argument ?? null)})`) as unknown,
    type: async (id, text) => {
      const { webContents } = find(id)
      await webContents.executeJavaScript('document.getElementById("field").focus()')
      webContents.focus()
      for (const character of text) webContents.sendInputEvent({ type: 'char', keyCode: character })
      await webContents.insertText(text)
    },
    resolveProxy: async (id, url) => await find(id).session.resolveProxy(url),
    preconnect: (id, url) => { find(id).session.preconnect({ url, numSockets: 1 }) },
    tunnelOf: (id) => { const { session } = find(id); return tunnelOf(session) },
    partitionOf: (id) => find(id).partition,
    pidOf: (id) => find(id).webContents.getOSProcessId(),
    consoleOf: (id) => [...find(id).console],
    clearStorage: async (request) => {
      const partition = hostPartition(request.origin, request.declarationId)
      if (partition === null) throw new Error('not a declaration a host can be made for')
      await clearHostStorage(electronSession.fromPartition(partition, { cache: false }))
    },
    startNetLog: async (id, path) => { await find(id).session.netLog.startLogging(path) },
    stopNetLog: async (id) => { await find(id).session.netLog.stopLogging() },
    close: async (id) => {
      const found = find(id)
      opened.delete(id)
      found.close()
    }
  }
}

// One page of Workers over Electron: an offscreen view in a session in memory, sealed as a host's is (`host-session.ts`), loading the browser's blank
// document. Its preload (src/preload/integration-shared-host.ts) starts and ends the Workers; it runs no script of anybody else.
import { createHash } from 'node:crypto'
import { WebContentsView } from 'electron'
import type { MessagePortMain } from 'electron'
import type { AppRequestHandler } from '../../loader/serve/serve.js'
import { INTEGRATION_SHARED_END_CHANNEL, INTEGRATION_SHARED_REPORT_CHANNEL, INTEGRATION_SHARED_START_CHANNEL } from '../channels.js'
import { lockNavigation } from '../shell/lock-navigation.js'
import { assertHostConfined, sealPartition, serveThrough } from './host-session.js'
import type { TunnelOf } from './host-session.js'
import { markIntegrationHost, watchReady } from './host-view.js'
import type { SharedPageHandle } from './shared-host.js'
import { SHARED_HOST_ORIGIN, SHARED_HOST_URL, readPageSays } from './shared-wire.js'

export interface SharedPageSpec {
  /** The group the page is for; it names the session and nothing else reads it. */
  readonly group: string
  readonly answer: AppRequestHandler
  readonly preload: string
  readonly tunnelOf: TunnelOf
}

export async function openSharedPage ({ group, answer, preload, tunnelOf }: SharedPageSpec): Promise<SharedPageHandle> {
  const name = `orivon-shared-hosts-${createHash('sha256').update(group).digest('hex').slice(0, 32)}`
  // Marked as a host's session under a name no principal has, so what asks which integration a session is for gets none it knows.
  const session = await sealPartition(name, name, { origin: SHARED_HOST_ORIGIN, tunnelOf })
  serveThrough(session, answer)
  const view = new WebContentsView({
    webPreferences: { session, preload, sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false, spellcheck: false, disableDialogs: true }
  })
  const contents = view.webContents
  markIntegrationHost(contents)
  const close = (): void => {
    if (!contents.isDestroyed()) contents.close()
  }
  let says: Parameters<SharedPageHandle['onSays']>[0] = () => {}
  try {
    contents.setAudioMuted(true)
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    lockNavigation(contents)
    contents.ipc.on(INTEGRATION_SHARED_REPORT_CHANNEL, (event, data: unknown) => {
      if (event.senderFrame === null || event.senderFrame !== contents.mainFrame) return
      const read = readPageSays(data)
      if (read !== undefined) says(read)
    })
    const whenReady = watchReady(contents)
    await assertHostConfined(session, tunnelOf)
    await contents.loadURL(SHARED_HOST_URL)
    if (contents.getURL() !== SHARED_HOST_URL) throw new Error('the page of Workers is not the browser\'s own document')
    await whenReady()
  } catch (error) {
    close()
    throw error
  }
  return {
    pid: contents.getOSProcessId(),
    start: (start, port) => {
      if (!contents.isDestroyed()) contents.mainFrame.postMessage(INTEGRATION_SHARED_START_CHANNEL, start, [port as MessagePortMain])
    },
    end: (id) => {
      if (!contents.isDestroyed()) contents.mainFrame.postMessage(INTEGRATION_SHARED_END_CHANNEL, id)
    },
    // The view is held here: one that is collected takes its contents with it.
    close: () => { view.setVisible(false); close() },
    onSays: (listener) => { says = listener },
    onGone: (listener) => {
      if (contents.isDestroyed()) { listener(0); return }
      contents.once('destroyed', () => { listener(0) })
      contents.on('render-process-gone', (_event, details) => { listener(details.exitCode) })
    }
  }
}

// What the specs of an installed app in a partition of its own read of a page's grants call: which pages show the origin, the session
// each one runs in, what the page's grants call answered (the refusal's message too), and each call the broker's control handler
// received from a page of the origin with the frame and the session it came from. The handler is wrapped in the main process of the
// driven browser only, to read what it was given; it answers exactly as before.
import type { ElectronApplication } from 'playwright'
import { partitionFor } from '../../src/broker/grants/origin-hash.js'
import { CONTROL_CHANNEL } from '../../src/main/channels.js'

/** One page that shows the origin, as the main process sees it. */
export interface OriginPage { readonly id: number, readonly url: string, readonly line: string }

/** Wraps the broker's control handler so each call from a page of `origin` is noted (`controlCallsOf`); says what it did. */
export async function noteControlCalls (app: ElectronApplication, origin: string): Promise<string> {
  return await app.evaluate(({ ipcMain, session }, { channel, prefix, partition }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
    const original = handlers?.get(channel)
    if (handlers === undefined || original === undefined) return 'no control handler to wrap'
    const holder = globalThis as unknown as { __ownControlCalls?: string[] }
    if (holder.__ownControlCalls !== undefined) return 'already wrapped'
    const log: string[] = []
    holder.__ownControlCalls = log
    handlers.set(channel, async (...args: unknown[]) => {
      const event = args[0] as { sender: Electron.WebContents, senderFrame: { url: string } | null }
      const envelope = args[1] as { method?: string } | undefined
      let note = ''
      try {
        const sender = event.sender
        if (sender.getURL().startsWith(prefix)) {
          const own = sender.session === session.fromPartition(partition)
          note = `wc=${String(sender.id)} ${String(envelope?.method)} url=${sender.getURL()} frame=${String(event.senderFrame?.url)} frameIsMainFrame=${String(event.senderFrame !== null && event.senderFrame === sender.mainFrame)} sessionIsTheOrigins=${String(own)} sessionIsShared=${String(sender.session === session.defaultSession)}`
        }
      } catch (error) {
        note = `noted nothing: ${String(error)}`
      }
      const result = await original(...args) as { ok?: boolean, code?: string, message?: string } | undefined
      if (note !== '') log.push(`${note} -> ${result?.ok === true ? 'ok' : `${String(result?.code)} ${String(result?.message)}`}`)
      return result
    })
    return 'wrapped'
  }, { channel: CONTROL_CHANNEL, prefix: origin, partition: partitionFor(origin) })
}

/** Every control call noted since `noteControlCalls`, oldest first. */
export async function controlCallsOf (app: ElectronApplication): Promise<string[]> {
  return await app.evaluate(() => (globalThis as unknown as { __ownControlCalls?: string[] }).__ownControlCalls ?? ['no calls noted'])
}

/** Each page whose address starts with `origin`: its id, type, address, the session it runs in and the frame the broker would be asked about. */
export async function pagesOfOrigin (app: ElectronApplication, origin: string): Promise<OriginPage[]> {
  return await app.evaluate(({ webContents, session }, { prefix, partition }) => webContents.getAllWebContents()
    .filter((contents) => !contents.isDestroyed() && contents.getURL().startsWith(prefix))
    .map((contents) => {
      let frame = 'no frame'
      try { frame = `${contents.mainFrame.url} frames=${String(contents.mainFrame.frames.length)}` } catch (error) { frame = `frame threw ${String(error)}` }
      const own = contents.session === session.fromPartition(partition)
      const shared = contents.session === session.defaultSession
      return {
        id: contents.id,
        url: contents.getURL(),
        line: `wc=${String(contents.id)} type=${contents.getType()} url=${contents.getURL()} frame=${frame} sessionIsTheOrigins=${String(own)} sessionIsShared=${String(shared)} attributedByTheLiveCheck=${String(own)}`
      }
    }), { prefix: origin, partition: partitionFor(origin) })
}

/** What the page `id` shows of itself and what its grants call answered, asked two ways: directly, as a driver's evaluated code (which the preload refuses, a caller of no page script), and through the page's own `readGrants` when its script defined one, the refusal's code and message included. */
export async function grantsOf (app: ElectronApplication, id: number, ms = 8_000): Promise<string> {
  return await app.evaluate(async ({ webContents }, { target, limit }) => {
    const page = webContents.fromId(target)
    if (page === undefined || page.isDestroyed()) return 'no page'
    const code = `(async () => {
      const direct = await window.orivon.app.grants().then((list) => 'granted:' + list.map((grant) => grant.capability).join(','), (error) => 'rejected ' + (error && error.code) + ' "' + (error && error.message) + '"')
      const own = typeof window.readGrants === 'function' ? await window.readGrants() : 'no function of the page'
      return location.pathname + ' ' + document.readyState + ' top=' + String(window.top === window) + ' opener=' + (window.opener === null ? 'none' : 'kept') + ' | direct: ' + direct + ' | the page\\'s own function: ' + own
    })()`
    try {
      return String(await Promise.race([page.executeJavaScript(code), new Promise((resolve) => { setTimeout(resolve, limit, 'no answer') })]))
    } catch (error) {
      return `threw ${String(error)}`
    }
  }, { target: id, limit: ms })
}

/** What the page `id`'s own `readGrants` answers: `granted:<kinds>` or `rejected:<code> <message>`, or why it could not be asked. */
export async function ownGrantsOf (app: ElectronApplication, id: number, ms = 8_000): Promise<string> {
  return await app.evaluate(async ({ webContents }, { target, limit }) => {
    const page = webContents.fromId(target)
    if (page === undefined || page.isDestroyed()) return 'no page'
    try {
      return String(await Promise.race([page.executeJavaScript('typeof window.readGrants === "function" ? window.readGrants() : "no function of the page"'), new Promise((resolve) => { setTimeout(resolve, limit, 'no answer') })]))
    } catch (error) {
      return `threw ${String(error)}`
    }
  }, { target: id, limit: ms })
}

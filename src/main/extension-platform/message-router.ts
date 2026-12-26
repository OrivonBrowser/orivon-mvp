// Carries calls and events between the extensions of one session and the main process: who may call what, who hears what.
import { ipcMain } from 'electron'
import type { Extension, Session, ServiceWorkerMain, WebContents } from 'electron'
import { asCallingExtension } from './calling-extension.js'
import { createEventDelivery } from './event-delivery.js'
import { createExtensionLookup } from './extension-wait.js'
import { frameAddress, isFromExtension, isSandboxed, sessionOf } from './message-sender.js'
import type { CallEvent, FrameAddress, NoticeEvent } from './message-sender.js'
import { EXTENSION_CALL_CHANNEL, EXTENSION_LISTEN_CHANNEL, EXTENSION_UNLISTEN_CHANNEL, OWN_SESSION, TOOLBAR_CALL_CHANNEL } from './messages.js'
import { extensionPolicy } from './policy.js'
import { createSubscriptions } from './subscriptions.js'
import type { CallHandler, HandlerOptions, MessageRouter } from './types.js'

type ToolbarHandler = Parameters<MessageRouter['handleToolbar']>[1]

/** What one session's messages are answered by. Extensions and the toolbar have a table each, so neither reaches the other's. */
interface SessionRoutes {
  readonly call: (event: CallEvent, extensionId: unknown, name: unknown, args: unknown[]) => Promise<unknown>
  readonly toolbar: (sender: WebContents, name: string, args: unknown[]) => unknown
  readonly listen: (event: NoticeEvent, extensionId: string, eventName: string) => void
  readonly unlisten: (event: NoticeEvent, extensionId: string, eventName: string) => void
}

const routes = new WeakMap<Session, SessionRoutes>()
let attached = false

export function createMessageRouter (session: Session): MessageRouter {
  const handlers = new Map<string, { run: CallHandler, permission: string | undefined }>()
  const toolbarHandlers = new Map<string, ToolbarHandler>()
  const lookup = createExtensionLookup(session)
  const subscriptions = createSubscriptions()
  const deliver = createEventDelivery(session)

  const call: SessionRoutes['call'] = async (event, extensionId, name, args) => {
    const label = typeof name === 'string' ? name : '(unnamed)'
    const id = typeof extensionId === 'string' ? extensionId : undefined
    const refuse = (why: string): Error => new Error(`${label} ${why}`)
    if (!isFromExtension(event, id)) throw refuse(`refused: sender is not extension ${String(id)}`)
    const handler = typeof name === 'string' ? handlers.get(name) : undefined
    if (handler === undefined) throw refuse('is not a registered handler')
    let frame: FrameAddress | undefined
    if (event.type !== 'service-worker') {
      frame = frameAddress(event)
      if (frame === undefined) throw refuse('refused: sender frame is gone')
      if (frame.origin === 'null') throw refuse('refused: sender frame has an opaque origin')
    }
    const extension: Extension | undefined = id === undefined || id === '' ? undefined : await lookup.whenLoaded(id)
    if (extension === undefined) throw refuse('was sent from an unknown extension context')
    if (frame !== undefined && isSandboxed(extension.manifest, frame.url)) throw refuse('refused: sender frame is a declared sandbox page')
    const { permission, run } = handler
    if (permission !== undefined && !extensionPolicy().holds(extension.id, permission)) {
      throw refuse(`requires an extension with ${permission} permissions`)
    }
    const type = event.type === 'service-worker' ? 'service-worker' : 'frame'
    const sender = event.type === 'service-worker' ? event.serviceWorker : event.sender
    return await asCallingExtension(extension.id, async () => await run({ type, sender, extension }, ...args))
  }

  /** The subscription a listener message names, or undefined when its sender may not speak for that extension. */
  const heard = (event: NoticeEvent, extensionId: string): { page: WebContents | null, url: string | undefined } | undefined => {
    if (!isFromExtension(event, extensionId)) return undefined
    if (event.type === 'service-worker') return { page: null, url: undefined }
    const frame = frameAddress(event)
    if (frame === undefined || frame.origin === 'null') return undefined
    const extension = lookup.loaded(extensionId)
    if (extension !== undefined && isSandboxed(extension.manifest, frame.url)) return undefined
    return { page: event.sender, url: frame.url }
  }

  const listen: SessionRoutes['listen'] = (event, extensionId, eventName) => {
    const from = heard(event, extensionId)
    if (from === undefined) return
    const subscriber = { extensionId, page: from.page }
    if (lookup.loaded(extensionId) !== undefined) {
      subscriptions.add(eventName, subscriber)
      return
    }
    const waiting = subscriptions.expect(eventName, subscriber)
    if (waiting === undefined) return
    void lookup.whenLoaded(extensionId).then((extension) => {
      if (!subscriptions.claim(waiting)) return
      if (extension === undefined) console.error(`[extensions] ${eventName}: no extension ${extensionId} is loaded to listen for it`)
      else if (from.url === undefined || !isSandboxed(extension.manifest, from.url)) subscriptions.add(eventName, subscriber)
    }).catch((error: unknown) => { console.error(`[extensions] could not listen for ${eventName}:`, error) })
  }

  const unlisten: SessionRoutes['unlisten'] = (event, extensionId, eventName) => {
    const from = heard(event, extensionId)
    if (from !== undefined) subscriptions.remove(eventName, { extensionId, page: from.page })
  }

  routes.set(session, {
    call,
    listen,
    unlisten,
    toolbar: (sender, name, args) => {
      const run = toolbarHandlers.get(name)
      if (run === undefined) throw new Error(`${name} is not a registered handler`)
      return run(sender, ...args)
    }
  })

  session.extensions.on('extension-unloaded', (_event, extension) => { subscriptions.forgetExtension(extension.id) })
  watchWorkers(session)
  attachOnce()

  return {
    handle: (name, run, options?: HandlerOptions) => { handlers.set(name, { run, permission: options?.permission }) },
    handleToolbar: (name, run) => { toolbarHandlers.set(name, run) },
    send: (extensionId, event, ...args) => {
      for (const subscriber of subscriptions.of(event, extensionId)) deliver(subscriber, event, args)
    }
  }
}

async function onCall (event: CallEvent, extensionId: unknown, name: unknown, ...args: unknown[]): Promise<unknown> {
  const from = sessionOf(event)
  return await (from === undefined ? undefined : routes.get(from))?.call(event, extensionId, name, args)
}

async function onToolbarCall (event: CallEvent, sessionName: unknown, name: unknown, ...args: unknown[]): Promise<unknown> {
  const label = typeof name === 'string' ? name : '(unnamed)'
  if (event.type === 'service-worker' || !extensionPolicy().isToolbar(event.sender) || typeof sessionName !== 'string') {
    throw new Error(`${label} refused: sender is not allowed to call a remote session`)
  }
  const target = sessionName === OWN_SESSION ? sessionOf(event) : extensionPolicy().sessionNamed(sessionName)
  const found = target === undefined ? undefined : routes.get(target)
  return await found?.toolbar(event.sender, label, args)
}

/** A plain `on` listener: a throw would end the browser, and the sender chooses both names. */
function onNotice (kind: 'listen' | 'unlisten'): (event: NoticeEvent, extensionId: unknown, eventName: unknown) => void {
  return (event, extensionId, eventName) => {
    try {
      if (typeof extensionId !== 'string' || typeof eventName !== 'string') return
      const from = sessionOf(event)
      if (from !== undefined) routes.get(from)?.[kind](event, extensionId, eventName)
    } catch (error) {
      console.error(`[extensions] could not ${kind}:`, error)
    }
  }
}

const onListen = onNotice('listen')
const onUnlisten = onNotice('unlisten')

/** One set for the process, whatever the number of sessions: a message finds its router by its sender's session. */
function attachOnce (): void {
  if (attached) return
  attached = true
  ipcMain.handle(EXTENSION_CALL_CHANNEL, onCall)
  ipcMain.handle(TOOLBAR_CALL_CHANNEL, onToolbarCall)
  ipcMain.on(EXTENSION_LISTEN_CHANNEL, onListen)
  ipcMain.on(EXTENSION_UNLISTEN_CHANNEL, onUnlisten)
}

/** A service worker speaks on its own `ipc`, which exists once the worker is starting. */
function watchWorkers (session: Session): void {
  const wired = new WeakSet<ServiceWorkerMain>()
  session.serviceWorkers.on('running-status-changed', ({ runningStatus, versionId }) => {
    if (runningStatus !== 'starting') return
    try {
      const worker = session.serviceWorkers.getWorkerFromVersionID(versionId)
      if (worker === undefined || wired.has(worker) || worker.isDestroyed() || !worker.scope.startsWith('chrome-extension://')) return
      wired.add(worker)
      worker.ipc.handle(EXTENSION_CALL_CHANNEL, onCall)
      worker.ipc.handle(TOOLBAR_CALL_CHANNEL, onToolbarCall)
      worker.ipc.on(EXTENSION_LISTEN_CHANNEL, onListen)
      worker.ipc.on(EXTENSION_UNLISTEN_CHANNEL, onUnlisten)
    } catch (error) {
      console.error('[extensions] could not listen to a service worker:', error)
    }
  })
}

// What a Worker that hosts an integration does before the integration's script runs, over a scope handed in (so it runs under vitest). In one turn: the
// runtime of a page host (`integration-host-surface.ts`) takes the channel, `self.orivonIntegration` is stood as a page's `window.orivonIntegration` is,
// what the platform would let the script reach is taken off the scope, and the script runs. No Electron, directly or through an import.
import { LIMITS } from '../contracts/index.js'
import { createHostConsoleLimit } from '../main/integration-host/host-console.js'
import { SHARED_TEXT_LIMIT } from '../main/integration-host/shared-wire.js'
import type { WorkerSays } from '../main/integration-host/shared-wire.js'
import type { HostSecretsBridge } from './integration-host-secrets.js'
import { installHostSecrets } from './integration-host-secrets-world.js'
import { createHostRuntime } from './integration-host-surface.js'
import type { ChannelEnd } from './integration-host-surface.js'
import { installHostTestValue } from './integration-host-test-value.js'
import { installHostApi } from './integration-host-world.js'
import { toOrivonError } from './orivon-error.js'
import { installSurfaceCodeStream } from './surface/main-world-code-stream.js'
import { installSurfaceErrors } from './surface/main-world-errors.js'

/** What the page sends a Worker once, with its channel. */
export interface WorkerStart {
  readonly script: string
  readonly provides: Readonly<Record<string, readonly string[]>>
  readonly testValue?: Readonly<Record<string, string>>
}

export interface WorkerScope {
  onmessage: ((event: { readonly data: unknown, readonly ports: readonly unknown[] }) => void) | null
  postMessage: (message: WorkerSays) => void
  importScripts: (url: string) => void
  addEventListener: (type: string, listener: (event: { readonly message?: unknown, readonly reason?: unknown, readonly preventDefault?: () => void }) => void) => void
  readonly console: { warn: (...args: unknown[]) => void, error: (...args: unknown[]) => void }
  readonly navigator: object
}

/**
 * What no hosted script may reach: the network, storage, another Worker, a way to a sibling of this process, a device, its own end, and the page: every Worker of
 * the page shares its event loop, so a script that could post to it without bound would hold up the start and the end of the others.
 */
export const BARRED_GLOBALS = ['postMessage', 'fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource', 'indexedDB', 'caches', 'cookieStore', 'BroadcastChannel', 'Worker', 'SharedWorker', 'RTCPeerConnection', 'webkitRequestFileSystem', 'webkitRequestFileSystemSync', 'webkitResolveLocalFileSystemURL', 'webkitResolveLocalFileSystemSyncURL', 'Notification', 'close'] as const
export const BARRED_NAVIGATOR = ['storage', 'storageBuckets', 'locks', 'serviceWorker', 'gpu', 'usb', 'hid', 'serial', 'setAppBadge', 'clearAppBadge'] as const

/** Takes `name` off `target` and every prototype of it. False when something still answers to it, so nothing is run beside what could not be taken. */
function take (target: object, name: string): boolean {
  for (let holder: object | null = target; holder !== null; holder = Object.getPrototypeOf(holder) as object | null) {
    if (!Object.hasOwn(holder, name)) continue
    if (!Reflect.deleteProperty(holder, name)) Reflect.defineProperty(holder, name, { value: undefined })
  }
  return (target as Record<string, unknown>)[name] === undefined
}

function textOf (value: unknown): string {
  try {
    if (value instanceof Error) return value.stack ?? value.message
    return typeof value === 'string' ? value : JSON.stringify(value) ?? String(value)
  } catch {
    return 'a value that cannot be written'
  }
}

/** A Worker is given no keystore: what a page host is answered when the computer has none. */
const noSecrets = async (): Promise<never> => { throw toOrivonError('unavailable', { message: 'an integration hosted as a Worker keeps no secret' }) }
const NO_SECRETS: HostSecretsBridge = { secretsAvailable: async () => false, secretsEncrypt: noSecrets, secretsDecrypt: noSecrets }

/** Waits for the start, then runs it. A second message is not read. */
export function bootWorker (scope: WorkerScope): void {
  scope.onmessage = (event) => {
    scope.onmessage = null
    const port = event.ports[0]
    if (port !== undefined) run(scope, event.data as WorkerStart, port as ChannelEnd)
  }
}

function run (scope: WorkerScope, start: WorkerStart, port: ChannelEnd): void {
  // Held before the script runs, so nothing it does to the scope changes what the browser says through it.
  const post = scope.postMessage.bind(scope)
  const importScripts = scope.importScripts.bind(scope)
  const say = (message: WorkerSays): void => { post(message) }
  // Bounded here, before a line costs the page anything; the page bounds what it passes on again.
  const lines = createHostConsoleLimit((message, level) => { say({ kind: 'console', level, message }) }, undefined, { messageLimit: SHARED_TEXT_LIMIT })
  const line = (level: 'warn' | 'error', args: readonly unknown[]): void => { lines(args.map(textOf).join(' '), level) }
  try {
    // The engine passes every line of a Worker's own console to its page: only the two levels that are written are kept, and through the bound.
    const console = scope.console as unknown as Record<string, unknown>
    for (const name of Object.keys(console)) if (typeof console[name] === 'function') console[name] = () => {}
    scope.console.warn = (...args) => { line('warn', args) }
    scope.console.error = (...args) => { line('error', args) }
    scope.addEventListener('error', (failure) => { line('error', [failure.message]); failure.preventDefault?.() })
    scope.addEventListener('unhandledrejection', (failure) => { line('error', ['unhandled rejection:', failure.reason]); failure.preventDefault?.() })
    const runtime = createHostRuntime(start.provides)
    runtime.accept(port)
    installHostSecrets(NO_SECRETS, scope)
    if (start.testValue !== undefined) installHostTestValue(start.testValue, scope)
    for (const install of [installSurfaceErrors, installSurfaceCodeStream]) install(LIMITS, scope)
    installHostApi(runtime.bridge, scope as { orivonIntegration?: unknown })
    const left = [...BARRED_GLOBALS.filter((name) => !take(scope, name)), ...BARRED_NAVIGATOR.filter((name) => !take(scope.navigator, name)).map((name) => `navigator.${name}`)]
    if (left.length > 0) {
      say({ kind: 'failed', reason: `the Worker could not be closed to ${left.join(', ')}` })
      return
    }
  } catch (error) {
    say({ kind: 'failed', reason: textOf(error) })
    return
  }
  try {
    importScripts(start.script)
  } catch (error) {
    // As a page's script that throws: it is logged, and the host is up with whatever the script provided before.
    line('error', [error])
  }
  if (!take(scope, 'importScripts')) {
    say({ kind: 'failed', reason: 'the Worker could not be closed to importScripts' })
    return
  }
  say({ kind: 'up' })
}

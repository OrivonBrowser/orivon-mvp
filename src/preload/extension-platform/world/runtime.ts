import type { PlatformCrx } from './types.js'

/** `chrome.runtime`'s calls and native-messaging port, `chrome.storage`'s managed and sync areas, and `chrome.extension`. */
export function runtimeWorld (): void {
  const crx = (globalThis as unknown as { __crx: PlatformCrx }).__crx
  const connect = crx.call('runtime.connectNative')
  const disconnect = crx.loose('runtime.disconnectNative')
  // Taken now: the page may close off its globals before it first calls these.
  const { Array, Error, Promise, Uint8Array, console, crypto } = globalThis

  // Orivon starts no desktop program: main refuses, and the port disconnects with its words, as Chrome's does for a
  // program that is not there.
  const connectNative = (application: unknown): object => {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
    const listeners = { message: [] as unknown[], disconnect: [] as Array<(port: object) => void> }
    const event = (list: unknown[]): object => ({
      addListener: (callback: unknown): void => { if (typeof callback === 'function') list.push(callback) },
      removeListener: (callback: unknown): void => {
        const index = list.indexOf(callback)
        if (index !== -1) list.splice(index, 1)
      }
    })
    let open = true
    const port = {
      name: '',
      postMessage: (): void => {},
      disconnect: (): void => {
        if (!open) return
        open = false
        void disconnect(id)
      },
      onMessage: event(listeners.message),
      onDisconnect: event(listeners.disconnect)
    }
    connect(id, application).catch((error: Error) => {
      if (!open) return
      open = false
      if (listeners.disconnect.length === 0) console.error('Unchecked runtime.lastError: ' + error.message)
      for (const listener of [...listeners.disconnect]) crx.withLastError(error.message, () => { listener(port) })
    })
    return port
  }

  crx.define('runtime', (base) => ({
    ...base,
    connectNative,
    sendNativeMessage: crx.loose('runtime.sendNativeMessage'),
    openOptionsPage: crx.loose('runtime.openOptionsPage'),
    getContexts: crx.loose('runtime.getContexts')
  }))

  // Managed storage is an empty store no one may write. A callback runs at once.
  const reads = (value: () => unknown) => (...args: unknown[]): unknown => {
    const callback = args[args.length - 1]
    if (typeof callback !== 'function') return Promise.resolve(value())
    try {
      callback(value())
    } catch (error) {
      console.error(error)
    }
    return undefined
  }
  const refused = 'This is a read-only store.'
  const writes = (...args: unknown[]): unknown => {
    const callback = args[args.length - 1]
    if (typeof callback !== 'function') return Promise.reject(new Error(refused))
    crx.withLastError(refused, () => { callback() })
    return undefined
  }
  const managed = {
    get: reads(() => ({})),
    getKeys: reads(() => []),
    getBytesInUse: reads(() => 0),
    set: writes,
    remove: writes,
    clear: writes,
    setAccessLevel: writes,
    onChanged: { addListener: () => {}, removeListener: () => {}, hasListener: () => false, hasListeners: () => false }
  }
  crx.define('storage', (base) => {
    const storage: Record<string, unknown> = { ...base, managed }
    // Nothing is synced between computers: the sync area is the local one.
    if (storage.local === undefined) delete storage.sync
    else storage.sync = storage.local
    return storage
  })

  crx.define('extension', (base) => ({
    ...base,
    isAllowedFileSchemeAccess: crx.inert('extension.isAllowedFileSchemeAccess', false),
    isAllowedIncognitoAccess: crx.inert('extension.isAllowedIncognitoAccess', false),
    getViews: () => []
  }))
}

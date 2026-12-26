// Gives an extension's pages and service workers `chrome.*`: the namespaces the main process answers, then the browser's
// own additions, then the lock. Runs in a session preload, for frames and workers alike.
import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { EXTENSION_SANDBOX_PAGE_QUERY_CHANNEL } from '../../main/channels.js'
import { createBridge } from './bridge.js'
import { PLATFORM_WORLD_APIS } from './world/index.js'
import { closeWorld } from './world/close.js'

const EXTENSION_SCHEME = 'chrome-extension://'

/** The extension whose page or worker this preload runs in; undefined anywhere else. */
function extensionContext (): string | undefined {
  // A worker's preload realm has no `location`: its address is read from the worker's own world.
  const worker = typeof location === 'undefined'
  let href: unknown
  try {
    href = worker ? contextBridge.executeInMainWorld({ func: () => self.location.href }) : location.href
  } catch {
    return undefined
  }
  if (typeof href !== 'string' || !href.startsWith(EXTENSION_SCHEME)) return undefined
  if (!worker && isSandboxed()) return undefined
  return href.slice(EXTENSION_SCHEME.length).split(/[/?#]/)[0]
}

/** A manifest sandbox page gets nothing: it is meant to run code the extension does not trust. */
function isSandboxed (): boolean {
  if (typeof self !== 'undefined' && self.origin === 'null') return true
  try {
    return ipcRenderer.sendSync(EXTENSION_SANDBOX_PAGE_QUERY_CHANNEL) === true
  } catch {
    return false
  }
}

/** Sends one function to the page as source text, or calls it where the two worlds are one. */
function runInPage (func: () => void): void {
  const failed = (error: unknown): void => { console.error('extension API setup failed', error) }
  try {
    if (!process.contextIsolated) func()
    else if (typeof contextBridge.executeInMainWorld === 'function') contextBridge.executeInMainWorld({ func })
    else webFrame.executeJavaScript(`(${func.toString()})()`).catch(failed)
  } catch (error) {
    failed(error)
  }
}

/** `additions` are functions sent to the page as source text, run after the platform's own namespaces. Does nothing outside an extension's own page or worker. */
export function installExtensionApis (additions: ReadonlyArray<() => void>): void {
  try {
    const extensionId = extensionContext()
    if (extensionId === undefined) return
    const bridge = createBridge(extensionId)
    if (process.contextIsolated) {
      contextBridge.exposeInMainWorld('__crxBridge', bridge)
    } else {
      console.warn('context isolation is off: extension APIs are set up in the preload realm')
      Object.assign(globalThis, { __crxBridge: bridge })
    }
    for (const func of [...PLATFORM_WORLD_APIS, ...additions, closeWorld]) runInPage(func)
  } catch (error) {
    console.error('extension API setup failed', error)
  }
}

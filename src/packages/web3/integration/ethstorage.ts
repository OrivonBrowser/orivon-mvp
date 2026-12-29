// The EthStorage of the hidden page: files kept in EthStorage are read when the package's own setting is on, and the request goes out through the
// page's `fetch`. The declaration asks for no network kind, so the host has no `net` and no grant to reach EthStorage's server: the setting is off
// until a page of the package turns it on, and none does yet. A file in EthStorage then answers that EthStorage files are off.
import type { WorkerLike } from '../client/ethstorage/checker.js'
import { createEthStorage } from '../client/ethstorage/ethstorage.js'
import type { CheckedEthStorage } from '../client/ethstorage/ethstorage.js'
import { WEB3_ETHSTORAGE_WORKER_PATH } from './declaration.js'

/** The one place the page starts a worker: the script is the one the bundle carries, served from the integration's own origin. */
function startWorker (): WorkerLike {
  const worker = new Worker(WEB3_ETHSTORAGE_WORKER_PATH, { name: 'orivon-web3-ethstorage' })
  const port: WorkerLike = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage: (message) => { worker.postMessage(message) },
    terminate: () => { worker.terminate() }
  }
  worker.onmessage = (event) => { port.onmessage?.(event) }
  worker.onerror = (event) => { port.onerror?.(event) }
  worker.onmessageerror = (event) => { port.onmessageerror?.(event) }
  return port
}

/** The key of the package's own setting in the storage of the integration's origin, and the value that turns EthStorage files on. */
export const ETHSTORAGE_SETTING = 'ethstorage'
export const ETHSTORAGE_ON = 'on'

/** Whether the package's setting is on: off when the storage holds no value or cannot be read. */
function settingOn (): boolean {
  try {
    return globalThis.localStorage.getItem(ETHSTORAGE_SETTING) === ETHSTORAGE_ON
  } catch {
    return false
  }
}

/** EthStorage files are on while the package's own setting is, read at each ask. */
export function ethstorageOf (on: () => boolean = settingOn): CheckedEthStorage {
  return createEthStorage({
    enabled: on,
    fetch: (url, init) => fetch(url, init),
    makeWorker: startWorker
  })
}

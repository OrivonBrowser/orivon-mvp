// The EthStorage of the hidden page: files kept in EthStorage are read when the integration holds the network, which is the browser's own
// grant of it to this integration and nothing the page decides, and the request goes out through the page's routed `fetch`, which the browser
// dials with its own sockets and the person's route. Without the network the page has no way to ask EthStorage, and a file in it answers that
// EthStorage files are off.
import type { OrivonIntegrationHost } from '../contracts/index.js'
import type { WorkerLike } from '../protocols/web3/ethstorage/checker.js'
import { createEthStorage } from '../protocols/web3/ethstorage/ethstorage.js'
import type { CheckedEthStorage } from '../protocols/web3/ethstorage/ethstorage.js'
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

/**
 * The page is told only whether its host holds a network, never which servers. EthStorage's is the one server the declaration names, so holding any is
 * holding it; `ethstorage.test.ts` fails when the declaration names another, since a host holding only that one would read as having EthStorage on.
 */
export function ethstorageOf (surface: Pick<OrivonIntegrationHost, 'net'>): CheckedEthStorage {
  return createEthStorage({
    enabled: () => surface.net !== undefined,
    fetch: (url, init) => fetch(url, init),
    makeWorker: startWorker
  })
}

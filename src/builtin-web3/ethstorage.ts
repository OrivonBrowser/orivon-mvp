// The EthStorage of the hidden page: files kept in EthStorage are read when the integration holds EthStorage's server, which is the browser's own
// grant of it to this integration and nothing the page decides, and the request goes out through the page's routed `fetch`, which the browser
// dials with its own sockets and the person's route. Without that server the page has no way to ask EthStorage, and a file in it answers that
// EthStorage files are off.
import type { OrivonIntegrationHost } from '../contracts/index.js'
import type { WorkerLike } from '../protocols/web3/ethstorage/checker.js'
import { createEthStorage } from '../protocols/web3/ethstorage/ethstorage.js'
import type { CheckedEthStorage } from '../protocols/web3/ethstorage/ethstorage.js'
import { ETHSTORAGE_HOST } from '../protocols/web3/ethstorage/pieces.js'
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

/** EthStorage files are on while `net.servers` names EthStorage's server: the list is fixed for the host's life, since a change of the servers held ends the host. */
export function ethstorageOf (surface: Pick<OrivonIntegrationHost, 'net'>): CheckedEthStorage {
  return createEthStorage({
    enabled: () => surface.net?.servers?.includes(ETHSTORAGE_HOST) === true,
    fetch: (url, init) => fetch(url, init),
    makeWorker: startWorker
  })
}

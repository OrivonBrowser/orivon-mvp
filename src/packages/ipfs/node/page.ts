// The IPFS node's hidden page: it holds the node's API port, and runs the node's component at the first connection (`lifecycle.ts`), on the browser's sockets under
// the grants its declaration asks for and on files it keeps in its own storage. It answers no code yet: the reads and the pins are still the browser's.
import { socketNetOf } from '@orivon/shim/wasi-p2/addresses.js'
import type { OrivonIntegrationHost, OrivonNet } from '../../../contracts/index.js'
import { featureOptions } from '../../../protocols/ipfs-node/protocol.js'
import type { FromNode } from '../../../protocols/local-node/protocol.js'
import { NODE_API_PORT, STORAGE_WORKER_PATH } from './declaration.js'
import { createNodeLifecycle } from './lifecycle.js'
import { packedReader } from './packed.js'
import { NODE_PINS } from './pins.js'
import { KEY_SECRET_NAME } from './import-offered.js'
import { importWhenReady } from './import-when-ready.js'
import { nodeMayStart } from '../../../integrations/offer-wait.js'
import { keySecretOf } from './secret.js'
import { startPageNode } from './start.js'
import { createPageFs } from './storage/page-fs.js'
import { remoteBackend } from './storage/rpc.js'
import { publishPlanOf } from './config.js'

/** Without a connection for this long the component is stopped and the memory it holds given back. */
const IDLE_MS = 10 * 60 * 1000

interface Host extends OrivonIntegrationHost {
  readonly net?: OrivonIntegrationHost['net'] & Pick<OrivonNet, 'listen' | 'udpBind'>
}

const surface = (window as unknown as { orivonIntegration?: Host }).orivonIntegration
if (surface?.net === undefined) throw new Error('this page is run by the browser as an integration that holds the network')
const host = surface
const net = surface.net

const worker = new Worker(STORAGE_WORKER_PATH, { name: 'orivon-ipfs-storage' })
const fs = createPageFs(remoteBackend(worker))
const read = packedReader(NODE_PINS.files)
const options = featureOptions(NODE_PINS.features)
const cipher = { get: () => window.localStorage.getItem(KEY_SECRET_NAME), set: (value: string) => { window.localStorage.setItem(KEY_SECRET_NAME, value) } }

/** What the node says of its start, as the words the person reads of it. */
function said (message: FromNode): void {
  if (message.type === 'failed') host.condition('node', message.message)
}

const lifecycle = createNodeLifecycle({
  net: socketNetOf(net),
  apiPort: NODE_API_PORT,
  idleMs: IDLE_MS,
  condition: (id, words) => { host.condition(id, words) },
  start: async (nodeNet) => {
    const secret = publishPlanOf(options) === undefined ? undefined : await keySecretOf(host.secrets, cipher)
    return await startPageNode({ apiPort: NODE_API_PORT, options, ...(secret === undefined ? {} : { secret }) }, { fs, net: nodeNet, read, post: said })
  }
})

// An earlier node's files, when the browser lends them, are copied in before the node ever runs on this storage. While the browser has an earlier node it cannot lend
// yet the page waits and asks again; the node then starts only when the earlier node was carried or there is none, and the browser, which was told how the copy ended, is
// the one that says so on the report. After a carry that failed the node stays down and the port is not held (the condition says why), so no identity is made beside an
// earlier one still owed; the next start asks again.
void importWhenReady({
  fetch: async (input, init) => await fetch(input, init),
  fs,
  keep: (name, value) => { window.localStorage.setItem(name, value) },
  forget: (name) => { window.localStorage.removeItem(name) },
  sleep: async (ms) => await new Promise<void>((resolve) => { setTimeout(resolve, ms) }),
  condition: (id, words) => { host.condition(id, words) }
}).then(async (end) => { if (nodeMayStart(end)) await lifecycle.hold() })
window.addEventListener('pagehide', () => { void lifecycle.close() })

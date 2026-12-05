// The IPFS node's hidden page: it holds the node's API port, and runs the node's component at the first connection (`lifecycle.ts`), on the browser's sockets under
// the grants its declaration asks for and on files it keeps in its own storage. It provides the read group (`get`, `stat`) and the store group (`add`, `pin`, `unpin`, `pins` and the three steps
// of an import) of `IPFS_0_1` and `IPFS_0_2`, over the verifying reader on the node's own endpoint, and lets go of what a retired space kept when the browser says so.
import { socketNetOf } from '@orivon/shim/wasi-p2/addresses.js'
import type { OrivonIntegrationHost, OrivonNet } from '../../../contracts/index.js'
import { featureOptions } from '../../../protocols/ipfs-node/protocol.js'
import type { FromNode } from '../../../protocols/local-node/protocol.js'
import { NODE_API_PORT, NODE_ENDPOINT, STORAGE_WORKER_PATH } from './declaration.js'
import { emptyStore } from './clear-store.js'
import { createForget, PENDING_FORGETS } from './forget.js'
import { KEPT_SPACES, createKeptSpaces } from './kept-spaces.js'
import { ImportBook } from './imports.js'
import { PinTurns, createKeeps } from './keep.js'
import { createNodeLifecycle } from './lifecycle.js'
import { createNodeReader } from './node-reader.js'
import { createProvided } from './provided.js'
import { createReads } from './read.js'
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
const held = importWhenReady({
  fetch: async (input, init) => await fetch(input, init),
  fs,
  keep: (name, value) => { window.localStorage.setItem(name, value) },
  forget: (name) => { window.localStorage.removeItem(name) },
  sleep: async (ms) => await new Promise<void>((resolve) => { setTimeout(resolve, ms) }),
  condition: (id, words) => { host.condition(id, words) }
}).then(async (end) => { if (nodeMayStart(end)) await lifecycle.hold() })
window.addEventListener('pagehide', () => { void lifecycle.close() })

// The reads and the keeps go to the node over the page's own `fetch`, which the browser holds to the declared loopback pattern; the node wakes at the first connection.
const reader = createNodeReader(async (url, init) => await fetch(url, init))
const kept = createKeptSpaces({ read: () => JSON.parse(window.localStorage.getItem(KEPT_SPACES) ?? '[]') as string[], write: (spaces) => { window.localStorage.setItem(KEPT_SPACES, JSON.stringify(spaces)) } })
const keeps = createKeeps({ endpoint: NODE_ENDPOINT, send: async (url, init) => await fetch(url, init), readBack: reader, pinTurns: new PinTurns(), readied: () => { void forget.retry() }, kept: kept.note })
const imports = new ImportBook({ log: (line) => { console.log(line) }, error: (code, reason) => code === 'invalid' ? host.refusal(reason) : code === 'limit' ? host.limit(reason) : host.unavailable(reason) })
const provided = createProvided({ reads: createReads({ reader }), keeps, imports, refusal: host.refusal, limit: host.limit, unavailable: host.unavailable })
host.provide('IPFS_0_1', provided.IPFS_0_1)
host.provide('IPFS_0_2', provided.IPFS_0_2)
// The spaces the browser retired are written down in this page's own storage until the node has let go of what it held in them.
const forget = createForget({ keeps, reader, kept, pending: { read: () => JSON.parse(window.localStorage.getItem(PENDING_FORGETS) ?? '[]') as string[], write: (spaces) => { window.localStorage.setItem(PENDING_FORGETS, JSON.stringify(spaces)) } }, log: (line) => { console.log(line) } })
// The browser stops owing the spaces once they are written down, and keeps owing any the storage could not take; letting go of the pins is the retry's.
host.onForget(async (spaces, cleared) => {
  if (!forget.record(spaces, cleared)) throw new Error('the retired spaces could not be written down')
  // A clear retires every space, and what the node holds for any of them is in its store, listed or not: the store goes, and only then does the browser stop owing the clear. The start waits for an earlier node to be moved in first.
  if (cleared === true) {
    await held.catch(() => {})
    await emptyStore({ lifecycle, fs })
  }
  void forget.retry()
})
// What was retired while the node could not be asked is let go of once it is held, and again at each health check that passes.
void held.then(() => forget.retry())

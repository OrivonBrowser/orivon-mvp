// The worker of the replication case of e2e-app-pear-desktop-wasm.test.ts: put in place of the template's workers/main.js
// before the app is built, so the template's own main process and page drive it, and run as it is by the native peer.
// It takes `topic` and `bootstrap` as the template's worker does. A third argument `writer` and a fourth, a folder, make it
// write BLOCKS blocks of 4 KiB into a Corestore there and announce the core. Without them it is the reader: its `topic` ends
// `:<core key in hex>`, and at the first line sent to it, it finds the writer, reads every block into its own Corestore and
// says the tree hash and the time.
// A `topic` that ends `:write` makes the one without arguments the writer instead: at the first line sent to it, it writes the
// blocks, announces the core and says `wrote <core key> <tree hash>`; the reader is then given `<name>:<core key>`.
/* global Bare */
const b4a = require('b4a')
const Corestore = require('corestore')
const crypto = require('hypercore-crypto')
const FramedStream = require('framed-stream')
const Hyperswarm = require('hyperswarm')

const BLOCKS = 2000
const [topic, bootstrap, role, folder] = Bare.argv.slice(2)
const block = (i) => b4a.alloc(4096, `block ${i} `)

const ipc = new FramedStream(Bare.IPC)
const tell = (event) => ipc.write(b4a.from(JSON.stringify(event)))
const id = (key) => b4a.toString(key, 'hex').slice(0, 8)

let go
const asked = new Promise((resolve) => { go = resolve })
ipc.on('data', () => go())
ipc.on('error', () => {})

async function main () {
  const writer = role === 'writer'
  const writesLater = !writer && topic.endsWith(':write')
  const store = new Corestore(writer ? folder : 'replicate-' + id(crypto.hash(b4a.from(topic))))
  await store.ready()
  const swarm = new Hyperswarm({ bootstrap: bootstrap.split(',') })
  swarm.on('connection', (socket) => {
    socket.on('error', () => {})
    store.replicate(socket)
  })
  if (writesLater) {
    tell({ type: 'ready', id: id(swarm.keyPair.publicKey), topic: b4a.toString(crypto.hash(b4a.from(topic)), 'hex') })
    await asked
    const core = store.get({ name: 'shared-' + topic })
    await core.ready()
    const started = Date.now()
    for (let i = core.length; i < BLOCKS; i += 100) await core.append(Array.from({ length: Math.min(100, BLOCKS - i) }, (_, k) => block(i + k)))
    await swarm.join(core.discoveryKey, { server: true, client: false }).flushed()
    tell({ type: 'message', from: 'you', text: `wrote ${b4a.toString(core.key, 'hex')} ${b4a.toString(await core.treeHash(), 'hex')} in ${Date.now() - started} ms` })
    return
  }
  if (writer) {
    const core = store.get({ name: 'shared' })
    await core.ready()
    for (let i = 0; i < BLOCKS; i += 100) await core.append(Array.from({ length: Math.min(100, BLOCKS - i) }, (_, k) => block(i + k)))
    await swarm.join(core.discoveryKey, { server: true, client: false }).flushed()
    tell({ type: 'ready', id: id(swarm.keyPair.publicKey), topic: b4a.toString(core.key, 'hex'), text: b4a.toString(await core.treeHash(), 'hex') })
    return
  }
  const core = store.get({ key: b4a.from(topic.split(':')[1], 'hex') })
  await core.ready()
  tell({ type: 'ready', id: id(swarm.keyPair.publicKey), topic: b4a.toString(core.discoveryKey, 'hex') })
  await asked
  const asking = Date.now()
  const found = store.findingPeers()
  swarm.join(core.discoveryKey, { server: false, client: true })
  swarm.flush().then(found, found)
  await core.update({ wait: true })
  if (core.length !== BLOCKS) throw new Error('length ' + core.length)
  const started = Date.now()
  await core.download({ start: 0, end: BLOCKS }).done()
  const ms = Date.now() - started
  for (let i = 0; i < BLOCKS; i++) if (!b4a.equals(await core.get(i, { wait: false }), block(i))) throw new Error('wrong block ' + i)
  tell({ type: 'message', from: 'you', text: `read ${b4a.toString(await core.treeHash(), 'hex')} in ${ms} ms, ${started - asking} ms to find` })
}

main().catch((error) => tell({ type: 'error', text: `${error.code} ${error.message} ${error.path || ''} ${error.stack}` }))

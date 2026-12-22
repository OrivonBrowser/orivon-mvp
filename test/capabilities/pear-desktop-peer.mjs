// The native side of e2e-bare-pear-desktop.test.ts, run by plain Node outside Orivon: a HyperDHT testnet on this machine (never
// the public DHT) and one Hyperswarm peer on it that speaks the template's frames. Its dependencies are the built template's own,
// loaded from the folder in the first argument, so this repository takes none of them.
//
// Arguments: <node_modules of the template> <time limit in ms>. Standard input takes one JSON command a line: {"type":"join",
// "topic":"<name>"} and {"type":"send","text":"..."}; its end leaves the swarm and exits. Standard output carries one JSON event
// a line: testnet, joined, peer, message, error.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const [modules, limit] = process.argv.slice(2)
const need = createRequire(join(modules, 'peer.js'))
const createTestnet = need('hyperdht/testnet')
const Hyperswarm = need('hyperswarm')
const FramedStream = need('framed-stream')
const crypto = need('hypercore-crypto')

const say = (event) => { process.stdout.write(`${JSON.stringify(event)}\n`) }
const short = (key) => key.toString('hex').slice(0, 8)

setTimeout(() => { say({ type: 'error', text: 'the time limit passed' }); process.exit(1) }, Number(limit)).unref()

const testnet = await createTestnet(3)
const bootstrap = testnet.bootstrap.map((node) => `${node.host}:${node.port}`)
const swarm = new Hyperswarm({ bootstrap })
const peers = new Set()

swarm.on('connection', (socket) => {
  const id = short(socket.remotePublicKey)
  const peer = new FramedStream(socket)
  peers.add(peer)
  say({ type: 'peer', id, joined: true, peers: peers.size })
  peer.on('data', (data) => say({ type: 'message', from: id, text: data.toString() }))
  peer.on('error', () => {})
  socket.on('error', () => {})
  peer.on('close', () => {
    peers.delete(peer)
    say({ type: 'peer', id, joined: false, peers: peers.size })
  })
})

async function run (command) {
  if (command.type === 'join') {
    const topic = crypto.hash(Buffer.from(command.topic))
    swarm.join(topic, { client: true, server: true })
    await swarm.flush()
    say({ type: 'joined', topic: topic.toString('hex'), id: short(swarm.keyPair.publicKey) })
  }
  if (command.type === 'send') for (const peer of peers) peer.write(Buffer.from(command.text))
}

const input = createInterface({ input: process.stdin })
input.on('line', (line) => { run(JSON.parse(line)).catch((error) => say({ type: 'error', text: error.message })) })
input.on('close', async () => {
  await swarm.destroy().catch(() => {})
  await testnet.destroy().catch(() => {})
  process.exit(0)
})

say({ type: 'testnet', bootstrap: bootstrap.join(',') })

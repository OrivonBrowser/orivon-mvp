// The native side of e2e-app-pear-desktop-wasm.test.ts, run by plain Node outside Orivon: a HyperDHT testnet on this machine
// (never the public DHT) and the app's own workers/main.js under native Bare, started through bare-sidecar as the app's
// Electron main starts it. Every dependency is the app project's own, so this repository takes none of them.
//
// Arguments: <app project folder> <time limit in ms> [<host:port,host:port> of a DHT that already runs; then none is made here]. Standard input takes one JSON command a line: {"type":"join",
// "topic":"<name>","args":[...]} (the arguments after the two) and {"type":"send","text":"..."}; its end ends the worker and exits. Standard output carries one JSON event
// a line: testnet, then every event of the worker, and `stderr` and `exit` of it.
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const [folder, limit, dht] = process.argv.slice(2)
const project = resolve(folder)
const need = createRequire(join(project, 'package.json'))
const createTestnet = need('hyperdht/testnet')
const Sidecar = need('bare-sidecar')
const FramedStream = need('framed-stream')

const say = (event) => { process.stdout.write(`${JSON.stringify(event)}\n`) }

setTimeout(() => { say({ type: 'error', text: 'the time limit passed' }); process.exit(1) }, Number(limit)).unref()

const testnet = dht === undefined ? await createTestnet(3, { host: '127.0.0.1' }) : undefined
const bootstrap = dht ?? testnet.bootstrap.map((node) => `${node.host}:${node.port}`).join(',')
let worker
let framed

function startWorker (topic, args = []) {
  worker = new Sidecar(join(project, 'workers', 'main.js'), [topic, bootstrap, ...args])
  framed = new FramedStream(worker)
  framed.on('data', (data) => say(JSON.parse(data.toString())))
  framed.on('error', () => {})
  worker.stderr?.on('data', (data) => say({ type: 'stderr', text: data.toString() }))
  worker.on('exit', (code) => say({ type: 'exit', code }))
}

const input = createInterface({ input: process.stdin })
input.on('line', (line) => {
  const command = JSON.parse(line)
  if (command.type === 'join') startWorker(command.topic, command.args)
  if (command.type === 'send') framed.write(Buffer.from(JSON.stringify(command)))
})
input.on('close', async () => {
  worker?.kill()
  await testnet?.destroy().catch(() => {})
  process.exit(0)
})

say({ type: 'testnet', bootstrap })

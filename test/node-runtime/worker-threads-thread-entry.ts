// Bundled against the shim by ./e2e-node-workers-vm.test.ts as the app's /thread.js: the file a `worker_threads` `Worker`
// of ./worker-threads-entry.ts runs. What it sees of `isMainThread`, `threadId`, `parentPort`, `workerData` and the
// environment data its parent set, and what it does when the page tells it to: echo a value, use a `MessagePort` it was
// handed, listen on a `BroadcastChannel`, or read its environment data. The `mode` in `workerData` picks the life it
// leads: serve until the page ends it, finish by itself, throw, exit with a code, or serve a port that came in `workerData`.
// Run under Node 24 as a `Worker` file, this file gives the same answers.

import process from 'process'
import { BroadcastChannel, getEnvironmentData, isMainThread, parentPort, setEnvironmentData, threadId, workerData } from 'worker_threads'
import type { MessagePort } from 'worker_threads'

/** What the page tells a thread that serves. */
type Command =
  | { readonly cmd: 'echo', readonly value: unknown }
  | { readonly cmd: 'use-port', readonly port: MessagePort }
  | { readonly cmd: 'listen', readonly name: string }
  | { readonly cmd: 'environment', readonly keys: readonly string[] }

interface ThreadData {
  readonly mode: 'serve' | 'finish' | 'throw' | 'exit' | 'data-port'
  readonly port?: MessagePort
  readonly [key: string]: unknown
}

const data = workerData as ThreadData | undefined
const port = parentPort

if (port === null) throw new Error('this file is a thread, and has no parent port')

/** What a `workerData` value is, as a program tells it from another: JSON cannot show a `Map`, a `Date` or a typed array. */
function describe (value: unknown): unknown {
  if (value instanceof Map) return { map: [...value] }
  if (value instanceof Date) return { date: value.getTime() }
  if (value instanceof Uint8Array) return { bytes: Array.from(value), type: value.constructor.name }
  if (Array.isArray(value)) return value.map(describe)
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, describe(entry)]))
  return value
}

/** What environment data holds under `key`: the value, or that there is none (a `undefined` would not survive the page's report). */
function seen (key: string): unknown {
  const value = getEnvironmentData(key)
  return value === undefined ? { missing: true } : describe(value)
}

if (data?.mode === 'throw') throw new Error('thread failed on purpose')
if (data?.mode === 'exit') process.exit(3)

const { port: portInData, ...plainData } = data ?? { mode: 'serve' }

port.postMessage({
  kind: 'start',
  isMainThread,
  threadId,
  parentPortCanPost: typeof port.postMessage === 'function',
  workerData: describe(plainData),
  environment: { greeting: seen('greeting'), shape: seen('shape'), unset: seen('unset') }
})

if (data?.mode === 'data-port' && portInData !== undefined) {
  // A port that came in `workerData` works as one that came in a message. What keeps the thread running while the page uses it
  // is a listener on `parentPort`, as in a pool's worker; the port is the one under test.
  port.on('message', () => {})
  portInData.on('message', (value: unknown) => { portInData.postMessage({ echoed: value, threadId }) })
  portInData.postMessage({ hello: 'from the thread', threadId })
}

if (data?.mode === 'serve') {
  // A `message` listener on `parentPort` keeps a thread alive, as in Node: the page ends this one.
  port.on('message', (command: Command) => {
    if (command.cmd === 'echo') {
      port.postMessage({ kind: 'echo', value: describe(command.value), threadId })
    } else if (command.cmd === 'use-port') {
      const given = command.port
      given.on('message', (value: unknown) => { given.postMessage({ echoed: value, threadId }) })
      given.postMessage({ hello: 'from the thread', threadId })
      port.postMessage({ kind: 'port-held', isPort: typeof given.postMessage === 'function' && typeof given.on === 'function' })
    } else if (command.cmd === 'listen') {
      const channel = new BroadcastChannel(command.name)
      // The platform registers a channel some moments after it is made, so a message another channel posts at once may not reach it. The thread says it is there on the channel itself until it hears the page, as a program that cannot tell when its peer is ready must.
      const announce = setInterval(() => { channel.postMessage({ announce: threadId }) }, 10)
      channel.onmessage = ((event: { data: unknown }) => {
        clearInterval(announce)
        channel.postMessage({ heard: event.data, threadId })
      }) as unknown as typeof channel.onmessage
      port.postMessage({ kind: 'listening', name: channel.name })
    } else if (command.cmd === 'environment') {
      const before = Object.fromEntries(command.keys.map((key) => [key, seen(key)]))
      setEnvironmentData('thread-only', 'set in the thread')
      port.postMessage({ kind: 'environment', before, afterSet: seen('thread-only') })
    }
  })
}

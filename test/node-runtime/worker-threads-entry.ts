// Bundled against the shim by ./e2e-node-workers-vm.test.ts into the fixture app's page script: what a program counts on
// from `worker_threads` beyond a bare `Worker`. A `Worker` started from a file of the app with `workerData`, answering through
// `parentPort`, and the lives it can lead; a `MessageChannel` port passed in a message's and in `workerData`'s `transferList`
// and used from the thread; a `BroadcastChannel` between the page and a thread; `markAsUntransferable`; `setEnvironmentData`
// and `getEnvironmentData`; and `threadId` and `isMainThread` on both sides. Each step returns its own error rather than
// throwing, so a red test names the call that failed. Run under Node 24 itself (the thread file's path swapped for a real one)
// this file gives the same answers to every case but the ones marked Orivon's in the spec, so the expected values there are
// Node's own.

import { BroadcastChannel, MessageChannel, Worker, getEnvironmentData, isMainThread, isMarkedAsUntransferable, markAsUntransferable, parentPort, setEnvironmentData, threadId, workerData } from 'worker_threads'
import type { MessagePort, Transferable } from 'worker_threads'

/** The app's file a thread runs; the page serves it at this path. */
const THREAD_FILE = '/thread.js'
/** How long a step waits for a thread before it names what it waited for: the bound of a failure, never a value. */
const WAIT_MS = 30_000

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | number | undefined
  readonly message: string
}

export interface WorkerThreadsResults {
  /** The page's own side: `isMainThread`, `threadId`, `parentPort` and `workerData`, and the environment data of a page that set none. */
  readonly page?: Outcome<{ isMainThread: boolean, threadId: number, parentPort: null, workerData: null, environmentUnset: string, workerIsFunction: boolean }>
  /** A thread that serves: what it saw on start, how it answers an echo, its id on both sides, the events the page saw, and how `terminate()` ends it. */
  readonly serve?: Outcome<{ start: unknown, echo: unknown, threadIdOnPage: number, onlineEvents: number, errorEvents: number, terminated: number, exitCode: number }>
  /** A thread that ends by itself, one that throws, and one that calls `process.exit(3)`: the messages, errors and exit code the page saw of each. */
  readonly ends?: Outcome<{
    finish: { threadId: number, startedAs: number, exitCode: number, errorEvents: number }
    thrown: { threadId: number, errors: Array<{ name: string, message: string }>, exitCode: number }
    exited: { threadId: number, exitCode: number, errorEvents: number }
  }>
  /** A `MessageChannel` port handed to a thread in a message's transfer list: what each side hears, and a buffer transferred over it. */
  readonly ports?: Outcome<{
    held: unknown
    hello: unknown
    echoed: unknown
    buffer: { lengthBefore: number, lengthAfter: number, echoedLength: number, echoedBytes: number[] }
  }>
  /** A port that went in `workerData` and the `transferList` of the `Worker`'s options. */
  readonly dataPort?: Outcome<{ hello: unknown, echoed: unknown, start: unknown }>
  /** A `BroadcastChannel` the page and a thread both open: what the page heard from the thread and the thread from the page, and what the page's channel refuses. */
  readonly broadcast?: Outcome<{ name: string, listening: unknown, announcement: unknown, answer: unknown, afterClose: string, uncloneable: string }>
  /** Environment data the page set before it started a thread, what the thread saw, what a later `setEnvironmentData` does and what the thread's own does. */
  readonly environment?: Outcome<{
    page: { greeting: unknown, unset: string, shape: boolean }
    start: unknown
    thread: unknown
    pageAfter: { late: unknown, threadOnly: string }
  }>
  /** `markAsUntransferable`: which buffers are marked, what a transfer of a marked and of a plain buffer does on a port, what a clone of a marked one gives, and what `structuredClone` does. */
  readonly untransferable?: Outcome<{
    marks: { marked: boolean, plain: boolean }
    refused: Failure
    lengthAfterRefusal: number
    cloned: { receivedLength: number, originalLength: number }
    plainTransferred: { lengthBefore: number, lengthAfter: number }
    structuredClone: { threw: boolean, lengthAfter: number }
  }>
  /** A marked buffer in the `transferList` of a `Worker`: the constructor refuses it. */
  readonly workerRefuses?: Outcome<{ refused: Failure, bufferLength: number }>
  readonly error?: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

function failure (error: unknown): Failure {
  const thrown = error as { name: string, code?: string | number, message: string }
  return { name: thrown.name, code: thrown.code, message: thrown.message }
}

/** What `call` throws: the case fails when it throws nothing. */
function thrownBy (call: () => unknown): Failure {
  try { call() } catch (error) { return failure(error) }
  throw new Error('the call did not throw')
}

/** `promise`, or a rejection that names what it waited for once `WAIT_MS` has passed. */
async function within<T> (label: string, promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error(`timed out waiting for ${label}`)) }, WAIT_MS) })
  try { return await Promise.race([promise, limit]) } finally { clearTimeout(timer) }
}

/** Messages that arrive on `source`, handed out in the order they came, each waited for with `next`. */
class Inbox {
  private readonly queue: unknown[] = []
  private readonly waiting: Array<(value: unknown) => void> = []

  constructor (listen: (deliver: (value: unknown) => void) => void) {
    listen((value) => {
      const waiter = this.waiting.shift()
      if (waiter === undefined) this.queue.push(value)
      else waiter(value)
    })
  }

  async next (label: string): Promise<unknown> {
    if (this.queue.length > 0) return this.queue.shift()
    return await within(label, new Promise((resolve) => { this.waiting.push(resolve) }))
  }
}

function portInbox (port: MessagePort): Inbox {
  return new Inbox((deliver) => { port.on('message', deliver) })
}

/** A thread over ./worker-threads-thread-entry.ts and everything the page sees of it. */
class Thread {
  readonly worker: Worker
  readonly inbox: Inbox
  readonly exited: Promise<number>
  /** Settles when the first `'error'` event has come. */
  readonly errored: Promise<void>
  /** The thread's id, read as the thread starts: a `Worker` that has ended reads -1. */
  readonly id: number
  onlineEvents = 0
  readonly errors: Array<{ name: string, message: string }> = []

  constructor (data: Record<string, unknown>, transferList: Transferable[] = []) {
    this.worker = new Worker(THREAD_FILE, { workerData: data, transferList })
    this.id = this.worker.threadId
    this.inbox = new Inbox((deliver) => { this.worker.on('message', deliver) })
    this.worker.on('online', () => { this.onlineEvents += 1 })
    this.errored = new Promise((resolve) => { this.worker.once('error', () => { resolve() }) })
    this.worker.on('error', (error: Error) => { this.errors.push({ name: error.name, message: error.message }) })
    this.exited = new Promise((resolve) => { this.worker.on('exit', resolve) })
  }

  /** The next message, which must be of `kind`: a thread answers in the order it was asked. */
  async next (kind: string): Promise<Record<string, unknown>> {
    const message = await this.inbox.next(`the ${kind} message of thread ${this.id}`) as Record<string, unknown>
    if (message.kind !== kind) throw new Error(`expected a ${kind} message, got ${JSON.stringify(message)}`)
    return message
  }

  post (message: unknown, transferList?: readonly unknown[]): void {
    // Node's own types ask for its MessagePort in the transfer list, not the one a bundled app has.
    ;(this.worker.postMessage as (value: unknown, list?: readonly unknown[]) => void)(message, transferList)
  }

  async exitCode (): Promise<number> {
    return await within(`thread ${this.id} to exit`, this.exited)
  }
}

function page (): NonNullable<WorkerThreadsResults['page']> {
  return {
    isMainThread,
    threadId,
    parentPort: parentPort as null,
    workerData: workerData as null,
    environmentUnset: String(getEnvironmentData('never set')),
    workerIsFunction: typeof Worker === 'function'
  }
}

async function serve (): Promise<NonNullable<WorkerThreadsResults['serve']>> {
  const thread = new Thread({
    mode: 'serve',
    text: 'hello thread',
    numbers: [1, 2, 3],
    when: new Date(86_400_000),
    table: new Map([['one', 1]]),
    bytes: new Uint8Array([7, 8, 9]),
    nested: { deep: { flag: true } }
  })
  const start = await thread.next('start')
  thread.post({ cmd: 'echo', value: { list: [1, 'two'], when: new Date(1000), bytes: new Uint8Array([4, 5]) } })
  const echo = await thread.next('echo')
  const threadIdOnPage = thread.worker.threadId
  const terminated = await thread.worker.terminate()
  const exitCode = await thread.exitCode()
  return { start, echo, threadIdOnPage, onlineEvents: thread.onlineEvents, errorEvents: thread.errors.length, terminated, exitCode }
}

async function ends (): Promise<NonNullable<WorkerThreadsResults['ends']>> {
  // A thread with no listener has nothing to wait for and ends by itself, with code 0. Its message may arrive after `'exit'`, so it is read once the thread has ended.
  const finishing = new Thread({ mode: 'finish' })
  const finishCode = await finishing.exitCode()
  const finishStart = await finishing.next('start')
  const throwing = new Thread({ mode: 'throw' })
  const thrownCode = await throwing.exitCode()
  // Waited for beside the exit, so the case does not depend on which of the two comes first.
  await within('the error event of the thread that threw', throwing.errored)
  const exiting = new Thread({ mode: 'exit' })
  const exitedCode = await exiting.exitCode()
  return {
    finish: { threadId: finishing.id, startedAs: finishStart.threadId as number, exitCode: finishCode, errorEvents: finishing.errors.length },
    thrown: { threadId: throwing.id, errors: throwing.errors, exitCode: thrownCode },
    exited: { threadId: exiting.id, exitCode: exitedCode, errorEvents: exiting.errors.length }
  }
}

async function ports (): Promise<NonNullable<WorkerThreadsResults['ports']>> {
  const thread = new Thread({ mode: 'serve' })
  await thread.next('start')
  const channel = new MessageChannel()
  const inbox = portInbox(channel.port1)
  thread.post({ cmd: 'use-port', port: channel.port2 }, [channel.port2])
  const held = await thread.next('port-held')
  const hello = await inbox.next('the thread\'s hello on the port')
  channel.port1.postMessage({ question: 'ping', list: [1, 2] })
  const echoed = await inbox.next('the thread\'s echo on the port')
  // A buffer in the transfer list of a port's `postMessage` leaves the page and arrives whole in the thread.
  const buffer = new Uint8Array([1, 2, 3, 4]).buffer
  const lengthBefore = buffer.byteLength
  channel.port1.postMessage(buffer, [buffer as unknown as ArrayBuffer])
  const lengthAfter = buffer.byteLength
  const echoedBuffer = (await inbox.next('the thread\'s echo of the buffer')) as { echoed: ArrayBuffer }
  channel.port1.close()
  await thread.worker.terminate()
  return {
    held,
    hello,
    echoed,
    buffer: { lengthBefore, lengthAfter, echoedLength: echoedBuffer.echoed.byteLength, echoedBytes: Array.from(new Uint8Array(echoedBuffer.echoed)) }
  }
}

async function dataPort (): Promise<NonNullable<WorkerThreadsResults['dataPort']>> {
  const channel = new MessageChannel()
  const inbox = portInbox(channel.port1)
  const thread = new Thread({ mode: 'data-port', label: 'a port in workerData', port: channel.port2 }, [channel.port2 as unknown as Transferable])
  const start = await thread.next('start')
  const hello = await inbox.next('the thread\'s hello on the port')
  channel.port1.postMessage('ping')
  const echoed = await inbox.next('the thread\'s echo on the port')
  channel.port1.close()
  await thread.worker.terminate()
  return { hello, echoed, start }
}

async function broadcast (): Promise<NonNullable<WorkerThreadsResults['broadcast']>> {
  const name = 'orivon-e2e-node-broadcast'
  const thread = new Thread({ mode: 'serve' })
  await thread.next('start')
  const channel = new BroadcastChannel(name)
  const inbox = new Inbox((deliver) => { channel.onmessage = ((event: { data: unknown }) => { deliver(event.data) }) as unknown as typeof channel.onmessage })
  thread.post({ cmd: 'listen', name })
  const listening = await thread.next('listening')
  const announcement = await inbox.next('the thread\'s announcement on the channel')
  channel.postMessage({ greeting: 'from the page', numbers: [1, 2] })
  // Announcements the thread sent before it heard the page may still arrive: the answer is the message that says what was heard.
  let answer = await inbox.next('the thread\'s answer on the channel')
  while ('announce' in (answer as object)) answer = await inbox.next('the thread\'s answer on the channel')
  const uncloneable = thrownBy(() => { channel.postMessage(() => 1) }).name
  channel.close()
  const afterClose = thrownBy(() => { channel.postMessage('too late') }).name
  await thread.worker.terminate()
  return { name: channel.name, listening, announcement, answer, afterClose, uncloneable }
}

async function environment (): Promise<NonNullable<WorkerThreadsResults['environment']>> {
  setEnvironmentData('greeting', 'hello from the page')
  setEnvironmentData('shape', { list: [1, 2], when: new Date(5), table: new Map([['k', 'v']]) })
  setEnvironmentData('unset', 'to be removed')
  setEnvironmentData('unset', undefined)
  const pageSees = { greeting: getEnvironmentData('greeting'), unset: String(getEnvironmentData('unset')), shape: getEnvironmentData('shape') instanceof Object }
  const thread = new Thread({ mode: 'serve' })
  const start = await thread.next('start')
  // Set after the thread started: the thread keeps the copy it was given.
  setEnvironmentData('late', 'set after the thread started')
  thread.post({ cmd: 'environment', keys: ['late', 'greeting', 'thread-only'] })
  const inThread = await thread.next('environment')
  const pageAfter = { late: getEnvironmentData('late'), threadOnly: String(getEnvironmentData('thread-only')) }
  await thread.worker.terminate()
  return { page: pageSees, start: start.environment, thread: inThread, pageAfter }
}

async function untransferable (): Promise<NonNullable<WorkerThreadsResults['untransferable']>> {
  const channel = new MessageChannel()
  const inbox = portInbox(channel.port2)
  const marked = new ArrayBuffer(8)
  markAsUntransferable(marked)
  const marks = { marked: isMarkedAsUntransferable(marked), plain: isMarkedAsUntransferable(new ArrayBuffer(8)) }
  const refused = thrownBy(() => { channel.port1.postMessage(marked, [marked as unknown as ArrayBuffer]) })
  const lengthAfterRefusal = marked.byteLength
  // Left out of the transfer list, the marked buffer is copied as any other.
  channel.port1.postMessage(marked)
  const copy = (await inbox.next('the copy of the marked buffer')) as ArrayBuffer
  const cloned = { receivedLength: copy.byteLength, originalLength: marked.byteLength }
  const plain = new ArrayBuffer(8)
  channel.port1.postMessage(plain, [plain as unknown as ArrayBuffer])
  const plainTransferred = { lengthBefore: 8, lengthAfter: plain.byteLength }
  await inbox.next('the plain buffer')
  const viaClone = new ArrayBuffer(8)
  markAsUntransferable(viaClone)
  let threw = false
  try { structuredClone(viaClone, { transfer: [viaClone] }) } catch { threw = true }
  channel.port1.close()
  return { marks, refused, lengthAfterRefusal, cloned, plainTransferred, structuredClone: { threw, lengthAfter: viaClone.byteLength } }
}

/** Last: a refused constructor may count against the thread ids in Node, and no case after it reads one. */
async function workerRefuses (): Promise<NonNullable<WorkerThreadsResults['workerRefuses']>> {
  const buffer = new ArrayBuffer(16)
  markAsUntransferable(buffer)
  const refused = thrownBy(() => new Worker(THREAD_FILE, { workerData: { mode: 'finish', buffer }, transferList: [buffer as unknown as ArrayBuffer] }))
  return { refused, bufferLength: buffer.byteLength }
}

async function run (): Promise<WorkerThreadsResults> {
  return {
    page: await attempt(page),
    serve: await attempt(serve),
    ends: await attempt(ends),
    ports: await attempt(ports),
    dataPort: await attempt(dataPort),
    broadcast: await attempt(broadcast),
    environment: await attempt(environment),
    untransferable: await attempt(untransferable),
    workerRefuses: await attempt(workerRefuses)
  }
}

;(globalThis as unknown as { workerThreadsE2e: { run: () => Promise<WorkerThreadsResults> } }).workerThreadsE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}

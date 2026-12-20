// Bundled against the shim by ./e2e-node-zlib-buffer-stream.test.ts into the fixture app's page script: the parts of `stream`
// a program counts on besides `pipe`. `compose` of transforms and of a generator, `duplexPair`, the `isReadable`, `isWritable`,
// `isErrored`, `isDisturbed` and `isDestroyed` checks, `stream/promises` `pipeline` with generator stages and `finished`,
// `addAbortSignal`, the default high water marks, and that a stream another module hands back (`zlib`, `Readable.from`) is
// an instance of these classes and goes through these functions. Run under Node 24 itself this file gives the same answers
// to every case, so the expected values in the spec are Node's own.

import * as stream from 'stream'
import * as streamPromises from 'stream/promises'
import * as zlib from 'zlib'

/** The members of `stream` the cases call that its type declarations leave out or type for one kind of stream. */
interface StreamFunctions {
  compose: (...streams: unknown[]) => stream.Duplex
  isReadable: (target: unknown) => boolean | null
  isWritable: (target: unknown) => boolean | null
  isErrored: (target: unknown) => boolean
  isDisturbed: (target: unknown) => boolean
  isDestroyed: (target: unknown) => boolean
}

const { compose: composeStreams, isReadable, isWritable, isErrored, isDisturbed, isDestroyed } = stream as unknown as StreamFunctions

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, or what a stream failed with, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

/** The `is*` functions' answers for one stream at one moment: `null` where the stream is not of that kind. */
interface Checks {
  readonly readable: boolean | null
  readonly writable: boolean | null
  readonly errored: boolean
  readonly disturbed: boolean
  readonly destroyed: boolean
}

export interface StreamResults {
  /** `compose` of two transforms, and of an async generator function with a transform: what it is and what came out for what went in. */
  readonly compose?: Outcome<{ isDuplex: boolean, transforms: string, generatorAndTransform: string, noStreams: Failure }>
  /** `duplexPair`: two duplexes, what is written to one is read from the other, in both directions, and an end on one reaches the other. */
  readonly duplexPair?: Outcome<{ isArray: boolean, length: number, bothDuplex: boolean, toB: string, toA: string, bEnded: boolean }>
  /** The five checks of a readable that nothing has read, one that has been read from, one that ended, one destroyed and one destroyed with an error. */
  readonly readableChecks?: Outcome<{ fresh: Checks, read: Checks, ended: Checks, destroyed: Checks, failed: Checks }>
  /** The five checks of a writable that is open, one that has ended and one destroyed with an error. */
  readonly writableChecks?: Outcome<{ open: Checks, ended: Checks, failed: Checks }>
  /** `stream/promises`: `pipeline` with an async generator in the middle, an async function as the last stage, and `finished`. */
  readonly promises?: Outcome<{ sunk: string[], returned: string, finishedAnswer: string, finishedRejects: Failure, pipelineRejects: Failure }>
  /** `addAbortSignal`: the stream it returns, what it failed with when the signal aborted, one already aborted, and a bad signal. */
  readonly abort?: Outcome<{ returnsStream: boolean, error: Failure, hasCause: boolean, destroyed: boolean, alreadyAborted: Failure, badSignal: Failure }>
  /** The default high water marks, as they are, as set (and what a new stream takes) and as a bad value is refused. */
  readonly highWaterMark?: Outcome<{ bytes: number, objects: number, setBytes: number, newReadable: number, newObjectWritable: number, notANumber: Failure }>
  /** What `instanceof` says of the streams `zlib`, `Readable.from` and the functions above hand back, and that they work together. */
  readonly instances?: Outcome<{ zlibStream: Record<string, boolean>, brotliStream: Record<string, boolean>, zstdStream: Record<string, boolean>, readableFrom: Record<string, boolean>, composed: Record<string, boolean>, pipedThroughZlib: string }>
  readonly error?: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

function failure (error: unknown): Failure {
  const thrown = error as { name: string, code?: string, message: string }
  return { name: thrown.name, code: thrown.code, message: thrown.message }
}

/** What `call` throws: the case fails when it throws nothing. */
function thrownBy (call: () => unknown): Failure {
  try { call() } catch (error) { return failure(error) }
  throw new Error('the call did not throw')
}

/** What `promise` rejects with: the case fails when it resolves. */
async function rejectedWith (promise: Promise<unknown>): Promise<Failure> {
  try { await promise } catch (error) { return failure(error) }
  throw new Error('the promise did not reject')
}

/** What `once(emitter, event)` waits for. */
async function onceEvent (emitter: NodeJS.EventEmitter, event: string): Promise<unknown[]> {
  return await new Promise((resolve) => { emitter.once(event, (...args: unknown[]) => { resolve(args) }) })
}

/** All the text `readable` emits, in order. */
async function textOf (readable: NodeJS.ReadableStream): Promise<string> {
  let text = ''
  for await (const chunk of readable) text += String(chunk)
  return text
}

/** A transform that gives each chunk to `change`. */
function transformWith (change: (text: string) => string): stream.Transform {
  return new stream.Transform({ transform (chunk: Buffer, _encoding, callback) { callback(null, change(String(chunk))) } })
}

/** The five checks as they are now. */
function checks (target: stream.Readable | stream.Writable): Checks {
  return {
    readable: isReadable(target),
    writable: isWritable(target),
    errored: isErrored(target),
    disturbed: isDisturbed(target),
    destroyed: isDestroyed(target)
  }
}

async function compose (): Promise<NonNullable<StreamResults['compose']>> {
  const shout = composeStreams(transformWith((text) => text.toUpperCase()), transformWith((text) => `${text}!`))
  shout.end('quiet words')
  const generated = composeStreams(async function * (source: AsyncIterable<Buffer>) {
    for await (const chunk of source) yield String(chunk).split('').reverse().join('')
  }, transformWith((text) => `<${text}>`))
  generated.end('abc')
  return {
    isDuplex: shout instanceof stream.Duplex,
    transforms: await textOf(shout),
    generatorAndTransform: await textOf(generated),
    noStreams: thrownBy(() => composeStreams())
  }
}

async function duplexPair (): Promise<NonNullable<StreamResults['duplexPair']>> {
  const pair = stream.duplexPair()
  const [a, b] = pair
  const toB = onceEvent(b, 'data')
  a.write('ping')
  const toBText = String((await toB)[0])
  const toA = onceEvent(a, 'data')
  b.write('pong')
  const toAText = String((await toA)[0])
  const ended = onceEvent(b, 'end')
  a.end()
  b.resume()
  await ended
  return { isArray: Array.isArray(pair), length: pair.length, bothDuplex: a instanceof stream.Duplex && b instanceof stream.Duplex, toB: toBText, toA: toAText, bEnded: b.readableEnded }
}

async function closed (target: stream.Readable | stream.Writable): Promise<void> {
  await onceEvent(target, 'close')
}

async function readableChecks (): Promise<NonNullable<StreamResults['readableChecks']>> {
  // A readable that holds a chunk and never ends, so each check is read at a moment nothing else is moving.
  const open = (): stream.Readable => { const readable = new stream.Readable({ read () {} }); readable.push('chunk'); return readable }
  const fresh = open()
  const freshChecks = checks(fresh)
  const read = open()
  read.read()
  const readChecks = checks(read)
  const ended = open()
  ended.push(null)
  ended.resume()
  await closed(ended)
  const destroyed = open()
  destroyed.destroy()
  await closed(destroyed)
  const failed = open()
  failed.on('error', () => {})
  failed.destroy(new Error('failed on purpose'))
  await closed(failed)
  for (const left of [fresh, read]) left.destroy()
  return { fresh: freshChecks, read: readChecks, ended: checks(ended), destroyed: checks(destroyed), failed: checks(failed) }
}

async function writableChecks (): Promise<NonNullable<StreamResults['writableChecks']>> {
  const sink = (): stream.Writable => new stream.Writable({ write (_chunk, _encoding, callback) { callback() } })
  const open = sink()
  const openChecks = checks(open)
  const ended = sink()
  ended.end('last')
  await closed(ended)
  const failed = sink()
  failed.on('error', () => {})
  failed.destroy(new Error('failed on purpose'))
  await closed(failed)
  open.destroy()
  return { open: openChecks, ended: checks(ended), failed: checks(failed) }
}

async function promises (): Promise<NonNullable<StreamResults['promises']>> {
  const sunk: string[] = []
  const collecting = new stream.Writable({ write (chunk: Buffer, _encoding, callback) { sunk.push(String(chunk)); callback() } })
  await streamPromises.pipeline(
    stream.Readable.from(['a', 'b', 'c']),
    async function * (source: AsyncIterable<string>) { for await (const chunk of source) yield chunk.toUpperCase() },
    collecting
  )
  const returned = await streamPromises.pipeline(
    stream.Readable.from(['x', 'y']),
    async function * (source: AsyncIterable<string>) { for await (const chunk of source) yield `${chunk}${chunk}` },
    async function (source: AsyncIterable<string>) { let joined = ''; for await (const chunk of source) joined += chunk; return joined }
  )
  const readable = stream.Readable.from(['finished'])
  readable.resume()
  const finishedAnswer = String(await streamPromises.finished(readable))
  const failing = new stream.Readable({ read () {} })
  const finishedFails = rejectedWith(streamPromises.finished(failing))
  failing.destroy(new Error('failed on purpose'))
  const pipelineFails = rejectedWith(streamPromises.pipeline(
    stream.Readable.from(['a']),
    async function * (source: AsyncIterable<string>) { for await (const chunk of source) { if (chunk !== '') throw new Error('a stage failed') } },
    new stream.PassThrough()
  ))
  return { sunk, returned: returned as unknown as string, finishedAnswer, finishedRejects: await finishedFails, pipelineRejects: await pipelineFails }
}

async function abort (): Promise<NonNullable<StreamResults['abort']>> {
  const controller = new AbortController()
  const target = new stream.Readable({ read () {} })
  const returned = stream.addAbortSignal(controller.signal, target)
  const failed = new Promise<Error>((resolve) => { target.once('error', resolve) })
  controller.abort()
  const error = await failed
  const preAborted = new AbortController()
  preAborted.abort()
  const late = new stream.Readable({ read () {} })
  late.on('error', () => {})
  stream.addAbortSignal(preAborted.signal, late)
  await onceEvent(late, 'close')
  return {
    returnsStream: returned === target,
    error: failure(error),
    hasCause: (error as { cause?: unknown }).cause === controller.signal.reason,
    destroyed: target.destroyed,
    alreadyAborted: failure(late.errored ?? new Error('the stream has no error')),
    badSignal: thrownBy(() => stream.addAbortSignal({} as AbortSignal, new stream.Readable({ read () {} })))
  }
}

function highWaterMark (): NonNullable<StreamResults['highWaterMark']> {
  const bytes = stream.getDefaultHighWaterMark(false)
  const objects = stream.getDefaultHighWaterMark(true)
  try {
    stream.setDefaultHighWaterMark(false, 1024)
    stream.setDefaultHighWaterMark(true, 4)
    return {
      bytes,
      objects,
      setBytes: stream.getDefaultHighWaterMark(false),
      newReadable: new stream.Readable().readableHighWaterMark,
      newObjectWritable: new stream.Writable({ objectMode: true }).writableHighWaterMark,
      notANumber: thrownBy(() => { stream.setDefaultHighWaterMark(false, 'big' as unknown as number) })
    }
  } finally {
    stream.setDefaultHighWaterMark(false, bytes)
    stream.setDefaultHighWaterMark(true, objects)
  }
}

/** Whether `value` is an instance of each of `stream`'s classes, and of `Stream` itself. */
function instanceOfEach (value: unknown): Record<string, boolean> {
  return {
    Stream: value instanceof stream.Stream,
    Readable: value instanceof stream.Readable,
    Writable: value instanceof stream.Writable,
    Duplex: value instanceof stream.Duplex,
    Transform: value instanceof stream.Transform
  }
}

async function instances (): Promise<NonNullable<StreamResults['instances']>> {
  const piped: string[] = []
  await streamPromises.pipeline(
    stream.Readable.from(['zlib ', 'between ', 'streams']),
    zlib.createBrotliCompress(),
    zlib.createBrotliDecompress(),
    new stream.Writable({ write (chunk: Buffer, _encoding, callback) { piped.push(String(chunk)); callback() } })
  )
  const gzip = zlib.createGzip()
  const brotli = zlib.createBrotliCompress()
  const zstd = zlib.createZstdCompress()
  const answers = {
    zlibStream: instanceOfEach(gzip),
    brotliStream: instanceOfEach(brotli),
    zstdStream: instanceOfEach(zstd),
    readableFrom: instanceOfEach(stream.Readable.from(['a'])),
    composed: instanceOfEach(composeStreams(new stream.PassThrough(), new stream.PassThrough())),
    pipedThroughZlib: piped.join('')
  }
  gzip.destroy()
  brotli.destroy()
  zstd.destroy()
  return answers
}

async function run (): Promise<StreamResults> {
  return {
    compose: await attempt(compose),
    duplexPair: await attempt(duplexPair),
    readableChecks: await attempt(readableChecks),
    writableChecks: await attempt(writableChecks),
    promises: await attempt(promises),
    abort: await attempt(abort),
    highWaterMark: await attempt(highWaterMark),
    instances: await attempt(instances)
  }
}

;(globalThis as unknown as { streamE2e: { run: () => Promise<StreamResults> } }).streamE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}

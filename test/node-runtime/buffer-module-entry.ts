// Bundled against the shim by ./e2e-node-zlib-buffer-stream.test.ts into the fixture app's page script: the parts of
// `buffer` a program counts on besides `Buffer.from`. `transcode` between encodings, the size limits `constants` and
// `kMaxLength` name, `resolveObjectURL` of a URL the page made for a `Blob`, and the error Node throws, by class, `code` and
// message, for a call with a wrong argument. Run under Node 24 itself this file gives the same answers to every case, so the
// expected values in the spec are Node's own.

import * as bufferModule from 'buffer'
import { Buffer } from 'buffer'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

export interface BufferResults {
  /** `transcode` of one text between `utf8`, `ucs2`, `latin1` and `ascii`, as hexadecimal bytes, and its refusals. */
  readonly transcode?: Outcome<{ toUcs2: string, toLatin1: string, toAscii: string, fromUcs2: string, fromLatin1: string, isBuffer: boolean, notABuffer: Failure, unsupportedPair: Failure }>
  /** The four names of the two size limits, and whether `buffer.constants` is the one object `buffer.constants` names. */
  readonly limits?: Outcome<{ maxLength: number, maxStringLength: number, kMaxLength: number, kStringMaxLength: number, sameCaps: boolean }>
  /** What `resolveObjectURL` answers for the page's own `blob:` URL, for the same URL once revoked, and for URLs it never made. */
  readonly resolve?: Outcome<{
    isBlob: boolean
    isBufferBlob: boolean
    size: number
    type: string
    bytes: number[]
    text: string
    revoked: string
    unknownNodeData: string
    notAUrl: string
  }>
  /** Calls given a wrong argument: the error class, `code` and message of each, keyed by what was called. */
  readonly errors?: Outcome<Record<string, Failure>>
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

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

function transcode (): NonNullable<BufferResults['transcode']> {
  // The text has a letter Latin-1 holds, a sign it does not, a character past the first plane and plain ASCII.
  const text = Buffer.from('h\u00e9llo \u20ac \u{1F600} ab')
  const transcoded = bufferModule.transcode(text, 'utf8', 'ucs2')
  return {
    toUcs2: hex(transcoded),
    toLatin1: hex(bufferModule.transcode(text, 'utf8', 'latin1')),
    toAscii: hex(bufferModule.transcode(text, 'utf8', 'ascii')),
    fromUcs2: hex(bufferModule.transcode(Buffer.from('h\u00e9llo \u20ac', 'ucs2'), 'ucs2', 'utf8')),
    fromLatin1: hex(bufferModule.transcode(Buffer.from([0x68, 0xe9, 0x6c]), 'latin1', 'utf8')),
    isBuffer: Buffer.isBuffer(transcoded),
    notABuffer: thrownBy(() => bufferModule.transcode('text' as unknown as Buffer, 'utf8', 'ucs2')),
    unsupportedPair: thrownBy(() => bufferModule.transcode(Buffer.from('x'), 'base64' as 'utf8', 'ucs2'))
  }
}

function limits (): NonNullable<BufferResults['limits']> {
  return {
    maxLength: bufferModule.constants.MAX_LENGTH,
    maxStringLength: bufferModule.constants.MAX_STRING_LENGTH,
    kMaxLength: bufferModule.kMaxLength,
    kStringMaxLength: bufferModule.kStringMaxLength,
    sameCaps: bufferModule.constants.MAX_LENGTH === bufferModule.kMaxLength && bufferModule.constants.MAX_STRING_LENGTH === bufferModule.kStringMaxLength
  }
}

async function resolve (): Promise<NonNullable<BufferResults['resolve']>> {
  const source = new Uint8Array([0, 1, 2, 250, 255, 0x68, 0x69])
  const url = URL.createObjectURL(new Blob([source], { type: 'application/x-fixture' }))
  const found = bufferModule.resolveObjectURL(url)
  if (found === undefined) throw new Error(`resolveObjectURL(${url}) answered undefined`)
  const bytes = Array.from(new Uint8Array(await found.arrayBuffer()))
  const textUrl = URL.createObjectURL(new Blob(['h\u00e9llo'], { type: 'text/plain' }))
  const text = await bufferModule.resolveObjectURL(textUrl)?.text()
  URL.revokeObjectURL(url)
  URL.revokeObjectURL(textUrl)
  return {
    isBlob: found instanceof Blob,
    isBufferBlob: found instanceof bufferModule.Blob,
    size: found.size,
    type: found.type,
    bytes,
    text: text ?? 'undefined',
    revoked: String(bufferModule.resolveObjectURL(url)),
    unknownNodeData: String(bufferModule.resolveObjectURL('blob:nodedata:00000000-0000-4000-8000-000000000000')),
    notAUrl: String(bufferModule.resolveObjectURL('not a url'))
  }
}

function errors (): NonNullable<BufferResults['errors']> {
  const four = (): Buffer => Buffer.alloc(4)
  return {
    // A read that starts inside the buffer and ends past it, a write of a value that does not fit the width, a fractional offset.
    readPastEnd: thrownBy(() => four().readUInt32LE(2)),
    readOffsetPastEnd: thrownBy(() => four().readUInt8(4)),
    writeTooBig: thrownBy(() => four().writeUInt8(300, 0)),
    fractionalOffset: thrownBy(() => four().readInt8(1.5)),
    // A buffer too small for the width read.
    readWiderThanBuffer: thrownBy(() => Buffer.alloc(1).readUInt32LE(0)),
    readEmpty: thrownBy(() => Buffer.alloc(0).readUInt8(0)),
    // An offset or a length outside the `ArrayBuffer` a view is made over.
    viewOffsetOutside: thrownBy(() => Buffer.from(new ArrayBuffer(8), 9)),
    viewLengthOutside: thrownBy(() => Buffer.from(new ArrayBuffer(8), 2, 20)),
    // Arguments of the wrong value or kind.
    negativeSize: thrownBy(() => Buffer.alloc(-1)),
    numberToFrom: thrownBy(() => Buffer.from(5 as unknown as string)),
    unknownEncoding: thrownBy(() => Buffer.from('a', 'nope' as BufferEncoding)),
    swapOddLength: thrownBy(() => Buffer.alloc(3).swap16()),
    concatNotAList: thrownBy(() => Buffer.concat('x' as unknown as Buffer[])),
    copyBeforeStart: thrownBy(() => four().copy(Buffer.alloc(2), -1)),
    byteLengthOfNumber: thrownBy(() => Buffer.byteLength(5 as unknown as string))
  }
}

async function run (): Promise<BufferResults> {
  return {
    transcode: await attempt(transcode),
    limits: await attempt(limits),
    resolve: await attempt(resolve),
    errors: await attempt(errors)
  }
}

;(globalThis as unknown as { bufferE2e: { run: () => Promise<BufferResults> } }).bufferE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}

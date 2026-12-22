// What a Node library counts on from `zlib`, `buffer` and `stream` in a bundled app page, beyond their everyday members.
// `zlib`: Brotli and Zstandard through the callback, the synchronous and the stream forms, writing the bytes Node writes and
// reading what Node wrote, Node's errors for bad input, `crc32` and the Brotli and Zstandard keys of `zlib.constants`.
// `buffer`: `transcode`, the size limits, `resolveObjectURL` of a `blob:` URL the page made, and the error Node throws for a
// wrong argument. `stream`: `compose`, `duplexPair`, the `is*` checks, `stream/promises`, `addAbortSignal`, the default high
// water marks, and that the streams other modules hand back are instances of the same classes. One launch runs every case,
// each category in its own bundle, and the expected values are the answers Node 24 gives to the same code.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-zlib-buffer-stream.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { ZlibResults } from './zlib-compression-entry.js'
import type { BufferResults } from './buffer-module-entry.js'
import type { StreamResults } from './stream-utilities-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://node-zlib-buffer-stream-e2e.orivon.test'
const MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.node-zlib-buffer-stream-e2e',
  name: 'node zlib, buffer and stream e2e fixture',
  version: '1.0.0',
  entry: 'index.html',
  assets: ['zlib.js', 'buffer.js', 'stream.js'],
  capabilities: {}
}
/** The sentence the zlib entry compresses. */
const TEXT = 'The quick brown fox jumps over the lazy dog, again and again and again: na\u00efve caf\u00e9, 5 \u20ac.'
/** What Node 24.11.1's own zlib writes for TEXT, in base64. Node's callback form of Zstandard pledges no size, so its frame has no content size and is not the synchronous form's. */
const NODE_BROTLI = 'G1sAUJwJdqyVgYuz8LB2obITV4KsELYj/fPpZKbbraBLkgotSmAZVvbmARcfIoUXKVKvARtwnvA6L7DIOu3vEGp0voloYY3hHuImbMPGMab6hct6IpQF'
const NODE_ZSTD_CALLBACK = 'KLUv/QBYpQIAxARUaGUgcXVpY2sgYnJvd24gZm94IGp1bXBzIG92ZXIgdGhlIGxhenkgZG9nLCBhZ2FpbiBhbmQ6IG5hw692ZSBjYWbDqSwgNSDigqwuAQBWpEAB'
const NODE_ZSTD = 'KLUv/SBcpQIAxARUaGUgcXVpY2sgYnJvd24gZm94IGp1bXBzIG92ZXIgdGhlIGxhenkgZG9nLCBhZ2FpbiBhbmQ6IG5hw692ZSBjYWbDqSwgNSDigqwuAQBWpEAB'
const NODE_ZSTD_LEVEL_19 = 'KLUv/SRcpQIAxARUaGUgcXVpY2sgYnJvd24gZm94IGp1bXBzIG92ZXIgdGhlIGxhenkgZG9nLCBhZ2FpbiBhbmQ6IG5hw692ZSBjYWbDqSwgNSDigqwuAQBWpEABgbRUVQ=='

let app: ElectronApplication | undefined
let zlib: ZlibResults
let buffer: BufferResults
let stream: StreamResults
let zlibDetail = ''
let bufferDetail = ''
let streamDetail = ''

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const entry = async (name: string): Promise<Uint8Array> => await bundleForApp(fileURLToPath(new URL(name, import.meta.url)))
  const page = '<!doctype html><html><head><title>node zlib buffer stream fixture</title>' +
    '<script src="/zlib.js"></script><script src="/buffer.js"></script><script src="/stream.js"></script></head>' +
    '<body><h1>node zlib buffer stream fixture</h1></body></html>'
  const served = await serveApp(app, ORIGIN, MANIFEST, null, {
    '/index.html': new TextEncoder().encode(page),
    '/zlib.js': await entry('./zlib-compression-entry.ts'),
    '/buffer.js': await entry('./buffer-module-entry.ts'),
    '/stream.js': await entry('./stream-utilities-entry.ts')
  })
  expect(served, 'the fixture is registered for serving').toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${ORIGIN}/`, 'node zlib buffer stream fixture')
  for (const global of ['zlibE2e', 'bufferE2e', 'streamE2e'] as const) await waitForPageGlobal(view, global)
  zlib = await evaluateRetrying(view, async () => await (globalThis as unknown as { zlibE2e: { run: () => Promise<ZlibResults> } }).zlibE2e.run(), 60_000)
  buffer = await evaluateRetrying(view, async () => await (globalThis as unknown as { bufferE2e: { run: () => Promise<BufferResults> } }).bufferE2e.run(), 60_000)
  stream = await evaluateRetrying(view, async () => await (globalThis as unknown as { streamE2e: { run: () => Promise<StreamResults> } }).streamE2e.run(), 60_000)
  zlibDetail = JSON.stringify(zlib)
  bufferDetail = JSON.stringify(buffer)
  streamDetail = JSON.stringify(stream)
}, 300_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The failure a step recorded, narrowed to the part of it a program tells failures apart by. */
const kindOf = (failure: { name: string, code?: string | undefined } | undefined): string => `${failure?.name} ${failure?.code}`

it('[app:node-zlib-brotli-zstd-and-crc32] zlib compresses and decompresses with Brotli and Zstandard in the callback, synchronous and stream forms, writes Node\'s bytes and reads Node\'s, fails with Node\'s codes on bad input, and crc32 and zlib.constants answer as Node\'s', () => {
  expect(zlib.error, zlibDetail).toBeUndefined()
  // A round trip that wrote the bytes Node's own zlib wrote for the same call, and read them back to the text. The page holds
  // the Node-made bytes too, and the literal here is what it must hold, so editing the page's constant cannot make a pass.
  const asNodeWrote = (payload: string): object => ({ compressed: payload, nodeMade: payload, restored: TEXT })
  // Brotli: the callback and the synchronous form write the bytes Node writes and read them back, and a payload Node wrote reads here.
  expect(zlib.brotliCallback, zlibDetail).toEqual(asNodeWrote(NODE_BROTLI))
  expect(zlib.brotliSync, zlibDetail).toEqual(asNodeWrote(NODE_BROTLI))
  expect(zlib.brotliNodeMade).toEqual({ sync: TEXT, callback: TEXT })
  expect(zlib.brotliStream).toEqual({ restored: TEXT, compressedBytes: 87 })
  expect(zlib.brotliErrors).toEqual({
    notBrotli: { name: 'Error', code: 'ERR__ERROR_FORMAT_PADDING_2', errno: -15, message: 'Decompression failed' },
    notBrotliCallback: { name: 'Error', code: 'ERR__ERROR_FORMAT_PADDING_2', errno: -15, message: 'Decompression failed' },
    cutShort: { name: 'Error', code: 'Z_BUF_ERROR', errno: -5, message: 'unexpected end of file' },
    notData: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "buffer" argument must be of type string or an instance of Buffer, TypedArray, DataView, or ArrayBuffer. Received type number (5)' },
    badParameter: { name: 'Error', code: 'ERR_ZLIB_INITIALIZATION_FAILED', message: 'Initialization failed' }
  })
  // Zstandard: the callback form writes a frame with no content size, the synchronous form one with it, and both are Node's.
  expect(zlib.zstdCallback, zlibDetail).toEqual(asNodeWrote(NODE_ZSTD_CALLBACK))
  expect(zlib.zstdSync, zlibDetail).toEqual({ default: asNodeWrote(NODE_ZSTD), level19: asNodeWrote(NODE_ZSTD_LEVEL_19) })
  expect(zlib.zstdStream).toEqual({ restored: TEXT })
  expect(zlib.zstdErrors).toEqual({
    notZstd: { name: 'Error', code: 'ZSTD_error_prefix_unknown', errno: 10, message: 'Unknown frame descriptor' },
    badParameter: { name: 'Error', code: 'ERR_ZLIB_INITIALIZATION_FAILED', message: 'Setting parameter failed' }
  })
  expect(zlib.crc32).toEqual({
    hello: 222957957,
    text: 924091467,
    textAsBuffer: 924091467,
    bytes: 3057449933,
    continued: 222957957,
    empty: 0,
    notData: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received type number (5)' },
    notNumber: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "value" argument must be of type number. Received type string (\'b\')' }
  })
  expect(zlib.constants).toEqual({
    BROTLI_PARAM_QUALITY: 1,
    BROTLI_PARAM_MODE: 0,
    BROTLI_MODE_TEXT: 1,
    BROTLI_MODE_FONT: 2,
    BROTLI_MIN_QUALITY: 0,
    BROTLI_MAX_QUALITY: 11,
    BROTLI_OPERATION_FLUSH: 1,
    BROTLI_OPERATION_FINISH: 2,
    BROTLI_PARAM_SIZE_HINT: 5,
    ZSTD_c_compressionLevel: 100,
    ZSTD_c_checksumFlag: 201,
    ZSTD_d_windowLogMax: 100,
    ZSTD_CLEVEL_DEFAULT: 3,
    ZSTD_e_continue: 0,
    ZSTD_e_flush: 1,
    ZSTD_e_end: 2,
    ZSTD_error_prefix_unknown: 10,
    ZSTD_error_corruption_detected: 20
  })
})

it('[app:node-buffer-transcode-limits-and-object-urls] buffer.transcode converts between utf8, ucs2, latin1 and ascii to Node\'s bytes, constants.MAX_LENGTH and MAX_STRING_LENGTH equal kMaxLength and kStringMaxLength, resolveObjectURL turns a blob: URL the page made into a Blob of its bytes, and a Buffer method refused for its argument throws Node\'s class, code and message', () => {
  expect(buffer.error, bufferDetail).toBeUndefined()
  expect(buffer.transcode, bufferDetail).toEqual({
    toUcs2: '6800e9006c006c006f002000ac2020003dd800de200061006200',
    toLatin1: '68e96c6c6f203f203f206162',
    toAscii: '683f6c6c6f203f203f206162',
    fromUcs2: '68c3a96c6c6f20e282ac',
    fromLatin1: '68c3a96c',
    isBuffer: true,
    notABuffer: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "source" argument must be an instance of Buffer or Uint8Array. Received type string (\'text\')' },
    unsupportedPair: { name: 'Error', code: 'U_ILLEGAL_ARGUMENT_ERROR', message: 'Unable to transcode Buffer [U_ILLEGAL_ARGUMENT_ERROR]' }
  })
  expect(buffer.limits, bufferDetail).toEqual({ maxLength: 9007199254740991, maxStringLength: 536870888, kMaxLength: 9007199254740991, kStringMaxLength: 536870888, sameCaps: true })
  expect(buffer.resolve, bufferDetail).toEqual({
    isBlob: true,
    isBufferBlob: true,
    size: 7,
    type: 'application/x-fixture',
    bytes: [0, 1, 2, 250, 255, 104, 105],
    text: 'h\u00e9llo',
    revoked: 'undefined',
    unknownNodeData: 'undefined',
    notAUrl: 'undefined'
  })
  const range = (message: string): object => ({ name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message })
  const bounds = (message: string): object => ({ name: 'RangeError', code: 'ERR_BUFFER_OUT_OF_BOUNDS', message })
  expect(buffer.errors, bufferDetail).toEqual({
    readPastEnd: range('The value of "offset" is out of range. It must be >= 0 and <= 0. Received 2'),
    readOffsetPastEnd: range('The value of "offset" is out of range. It must be >= 0 and <= 3. Received 4'),
    writeTooBig: range('The value of "value" is out of range. It must be >= 0 and <= 255. Received 300'),
    fractionalOffset: range('The value of "offset" is out of range. It must be an integer. Received 1.5'),
    readWiderThanBuffer: bounds('Attempt to access memory outside buffer bounds'),
    readEmpty: bounds('Attempt to access memory outside buffer bounds'),
    viewOffsetOutside: bounds('"offset" is outside of buffer bounds'),
    viewLengthOutside: bounds('"length" is outside of buffer bounds'),
    negativeSize: range('The value of "size" is out of range. It must be >= 0 && <= 9007199254740991. Received -1'),
    numberToFrom: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object. Received type number (5)' },
    unknownEncoding: { name: 'TypeError', code: 'ERR_UNKNOWN_ENCODING', message: 'Unknown encoding: nope' },
    swapOddLength: { name: 'RangeError', code: 'ERR_INVALID_BUFFER_SIZE', message: 'Buffer size must be a multiple of 16-bits' },
    concatNotAList: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "list" argument must be an instance of Array. Received type string (\'x\')' },
    copyBeforeStart: range('The value of "targetStart" is out of range. It must be >= 0. Received -1'),
    byteLengthOfNumber: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "string" argument must be of type string or an instance of Buffer or ArrayBuffer. Received type number (5)' }
  })
})

it('[app:node-stream-compose-checks-and-abort] stream.compose, duplexPair, the is* checks, stream/promises pipeline with generator stages and finished, addAbortSignal, and the default high water marks answer as Node\'s, and the streams zlib and Readable.from hand back are instances of the same stream classes', () => {
  expect(stream.error, streamDetail).toBeUndefined()
  const compose = stream.compose as { isDuplex?: boolean, transforms?: string, generatorAndTransform?: string, noStreams?: { name: string, code?: string } }
  expect(compose, streamDetail).toHaveProperty('transforms')
  expect(compose.isDuplex).toBe(true)
  expect(compose.transforms).toBe('QUIET WORDS!')
  expect(compose.generatorAndTransform).toBe('<cba>')
  // Without a stream the shim words the message its own way; the class and the code are Node's.
  expect(kindOf(compose.noStreams)).toBe('TypeError ERR_MISSING_ARGS')
  expect(stream.duplexPair).toEqual({ isArray: true, length: 2, bothDuplex: true, toB: 'ping', toA: 'pong', bEnded: true })
  const readable = (state: object): object => ({ writable: null, errored: false, destroyed: false, ...state })
  expect(stream.readableChecks, streamDetail).toEqual({
    fresh: readable({ readable: true, disturbed: false }),
    read: readable({ readable: true, disturbed: true }),
    ended: readable({ readable: false, disturbed: true, destroyed: true }),
    destroyed: readable({ readable: false, disturbed: true, destroyed: true }),
    failed: readable({ readable: false, disturbed: true, destroyed: true, errored: true })
  })
  const writable = (state: object): object => ({ readable: null, errored: false, disturbed: false, ...state })
  expect(stream.writableChecks, streamDetail).toEqual({
    open: writable({ writable: true, destroyed: false }),
    ended: writable({ writable: false, destroyed: true }),
    failed: writable({ writable: false, destroyed: true, errored: true })
  })
  expect(stream.promises, streamDetail).toEqual({
    sunk: ['A', 'B', 'C'],
    returned: 'xxyy',
    finishedAnswer: 'undefined',
    finishedRejects: { name: 'Error', message: 'failed on purpose' },
    pipelineRejects: { name: 'Error', message: 'a stage failed' }
  })
  const aborted = { name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' }
  expect(stream.abort, streamDetail).toEqual({
    returnsStream: true,
    error: aborted,
    hasCause: true,
    destroyed: true,
    alreadyAborted: aborted,
    badSignal: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "signal" argument must be an instance of AbortSignal. Received an instance of Object' }
  })
  expect(stream.highWaterMark, streamDetail).toEqual({
    bytes: 65536,
    objects: 16,
    setBytes: 1024,
    newReadable: 1024,
    newObjectWritable: 4,
    notANumber: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "value" argument must be of type number. Received type string (\'big\')' }
  })
  const duplex = { Stream: true, Readable: true, Writable: true, Duplex: true, Transform: true }
  expect(stream.instances, streamDetail).toEqual({
    zlibStream: duplex,
    brotliStream: duplex,
    zstdStream: duplex,
    readableFrom: { Stream: true, Readable: true, Writable: false, Duplex: false, Transform: false },
    composed: { ...duplex, Transform: false },
    pipedThroughZlib: 'zlib between streams'
  })
})

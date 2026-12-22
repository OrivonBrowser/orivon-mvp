// Bundled against the shim by ./e2e-node-zlib-buffer-stream.test.ts into the fixture app's page script: the parts of
// `zlib` a program counts on beyond gzip and deflate. Brotli through the callback, the synchronous and the stream forms,
// a payload Node made with Brotli, Zstandard through the same forms, the bytes Node writes for the same input, the errors
// Node raises for bad input, `crc32` and the Brotli and Zstandard keys of `zlib.constants`. Run under Node 24 itself this
// file gives the same answers to every case, so the expected values in the spec are Node's own.

import * as zlib from 'zlib'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly errno: number | undefined
  readonly message: string
}

/** A round trip: the compressed bytes in base64, the bytes Node's own zlib wrote for the same call, and what decompressing the first gave back. */
interface RoundTrip {
  readonly compressed: string
  readonly nodeMade: string
  readonly restored: string
}

export interface ZlibResults {
  /** `brotliCompress` and `brotliDecompress` with a callback. */
  readonly brotliCallback?: Outcome<RoundTrip>
  /** `brotliCompressSync` and `brotliDecompressSync`. */
  readonly brotliSync?: Outcome<RoundTrip>
  /** `brotliDecompressSync` and `brotliDecompress` of the bytes Node wrote, which this file holds as base64. */
  readonly brotliNodeMade?: Outcome<{ sync: string, callback: string }>
  /** `createBrotliCompress` piped into `createBrotliDecompress`, written in two chunks. */
  readonly brotliStream?: Outcome<{ restored: string, compressedBytes: number }>
  /** What `brotliDecompressSync` and `brotliDecompress` throw for bytes that are not Brotli, and for a stream cut short. */
  readonly brotliErrors?: Outcome<{ notBrotli: Failure, notBrotliCallback: Failure, cutShort: Failure, notData: Failure, badParameter: Failure }>
  /** `zstdCompress` and `zstdDecompress` with a callback. */
  readonly zstdCallback?: Outcome<RoundTrip>
  /** `zstdCompressSync` and `zstdDecompressSync`, with the default level and with level 19 and a checksum. */
  readonly zstdSync?: Outcome<{ default: RoundTrip, level19: RoundTrip }>
  /** `createZstdCompress` piped into `createZstdDecompress`. */
  readonly zstdStream?: Outcome<{ restored: string }>
  /** What `zstdDecompressSync` throws for bytes that are not Zstandard, and for a parameter out of range. */
  readonly zstdErrors?: Outcome<{ notZstd: Failure, badParameter: Failure }>
  /** `crc32` of strings, buffers and typed arrays, continued from an earlier value, and its refusals. */
  readonly crc32?: Outcome<{ hello: number, text: number, textAsBuffer: number, bytes: number, continued: number, empty: number, notData: Failure, notNumber: Failure }>
  /** Some Brotli and Zstandard keys of `zlib.constants`, and whether `codes` and `constants` are objects. */
  readonly constants?: Outcome<Record<string, number | string>>
  readonly error?: string
}

/** A fixed sentence long enough to repeat itself, with characters that take more than one byte in UTF-8. */
const TEXT = 'The quick brown fox jumps over the lazy dog, again and again and again: na\u00efve caf\u00e9, 5 \u20ac.'

// What Node 24's own zlib wrote for TEXT, so a program here reads bytes Node made and the bytes made here are Node's. Node's
// callback form of Zstandard pledges no size, so its frame has no content size and is not the synchronous form's frame.
const NODE_BROTLI = 'G1sAUJwJdqyVgYuz8LB2obITV4KsELYj/fPpZKbbraBLkgotSmAZVvbmARcfIoUXKVKvARtwnvA6L7DIOu3vEGp0voloYY3hHuImbMPGMab6hct6IpQF'
const NODE_ZSTD_CALLBACK = 'KLUv/QBYpQIAxARUaGUgcXVpY2sgYnJvd24gZm94IGp1bXBzIG92ZXIgdGhlIGxhenkgZG9nLCBhZ2FpbiBhbmQ6IG5hw692ZSBjYWbDqSwgNSDigqwuAQBWpEAB'
const NODE_ZSTD = 'KLUv/SBcpQIAxARUaGUgcXVpY2sgYnJvd24gZm94IGp1bXBzIG92ZXIgdGhlIGxhenkgZG9nLCBhZ2FpbiBhbmQ6IG5hw692ZSBjYWbDqSwgNSDigqwuAQBWpEAB'
const NODE_ZSTD_LEVEL_19 = 'KLUv/SRcpQIAxARUaGUgcXVpY2sgYnJvd24gZm94IGp1bXBzIG92ZXIgdGhlIGxhenkgZG9nLCBhZ2FpbiBhbmQ6IG5hw692ZSBjYWbDqSwgNSDigqwuAQBWpEABgbRUVQ=='

const data = Buffer.from(TEXT)

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

/** Promisifies a callback form: `call` gets the callback, which settles the promise. */
async function viaCallback (call: (callback: (error: Error | null, result: Buffer) => void) => void): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => {
    call((error, result) => { if (error !== null) reject(error); else resolve(result) })
  })
}

function failure (error: unknown): Failure {
  const thrown = error as { name: string, code?: string, errno?: number, message: string }
  return { name: thrown.name, code: thrown.code, errno: thrown.errno, message: thrown.message }
}

/** What `call` throws: the case fails when it throws nothing. */
function thrownBy (call: () => unknown): Failure {
  try { call() } catch (error) { return failure(error) }
  throw new Error('the call did not throw')
}

async function rejectedWith (call: (callback: (error: Error | null, result: Buffer) => void) => void): Promise<Failure> {
  try { await viaCallback(call) } catch (error) { return failure(error) }
  throw new Error('the call did not fail')
}

/** Everything `readable` emits until it ends, as one buffer. */
async function collect (readable: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = []
  return await new Promise<Buffer>((resolve, reject) => {
    readable.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    readable.on('end', () => { resolve(Buffer.concat(chunks)) })
    readable.on('error', reject)
  })
}

/** `compress` piped into `decompress`, written in two chunks: what came out of each. */
async function throughStreams (compress: zlib.BrotliCompress | zlib.ZstdCompress, decompress: zlib.BrotliDecompress | zlib.ZstdDecompress): Promise<{ restored: string, compressedBytes: number }> {
  const compressed = collect(compress)
  const restored = collect(compress.pipe(decompress))
  compress.write(data.subarray(0, 40))
  compress.end(data.subarray(40))
  return { restored: (await restored).toString(), compressedBytes: (await compressed).length }
}

async function brotliCallback (): Promise<RoundTrip> {
  const compressed = await viaCallback((callback) => { zlib.brotliCompress(data, callback) })
  const restored = await viaCallback((callback) => { zlib.brotliDecompress(compressed, callback) })
  return { compressed: compressed.toString('base64'), nodeMade: NODE_BROTLI, restored: restored.toString() }
}

function brotliSync (): RoundTrip {
  const compressed = zlib.brotliCompressSync(data)
  return { compressed: compressed.toString('base64'), nodeMade: NODE_BROTLI, restored: zlib.brotliDecompressSync(compressed).toString() }
}

async function brotliNodeMade (): Promise<{ sync: string, callback: string }> {
  const made = Buffer.from(NODE_BROTLI, 'base64')
  return {
    sync: zlib.brotliDecompressSync(made).toString(),
    callback: (await viaCallback((callback) => { zlib.brotliDecompress(made, callback) })).toString()
  }
}

async function brotliErrors (): Promise<NonNullable<ZlibResults['brotliErrors']>> {
  const notBrotli = Buffer.from('not brotli data!!')
  return {
    notBrotli: thrownBy(() => zlib.brotliDecompressSync(notBrotli)),
    notBrotliCallback: await rejectedWith((callback) => { zlib.brotliDecompress(notBrotli, callback) }),
    cutShort: thrownBy(() => zlib.brotliDecompressSync(Buffer.from(NODE_BROTLI, 'base64').subarray(0, 20))),
    notData: thrownBy(() => zlib.brotliCompressSync(5 as unknown as string)),
    badParameter: thrownBy(() => zlib.brotliCompressSync('x', { params: { [zlib.constants.BROTLI_PARAM_DISABLE_LITERAL_CONTEXT_MODELING]: 5 } }))
  }
}

async function zstdCallback (): Promise<RoundTrip> {
  const compressed = await viaCallback((callback) => { zlib.zstdCompress(data, callback) })
  const restored = await viaCallback((callback) => { zlib.zstdDecompress(compressed, callback) })
  return { compressed: compressed.toString('base64'), nodeMade: NODE_ZSTD_CALLBACK, restored: restored.toString() }
}

function zstdSync (): NonNullable<ZlibResults['zstdSync']> {
  const roundTrip = (options: zlib.ZstdOptions | undefined, nodeMade: string): RoundTrip => {
    const compressed = zlib.zstdCompressSync(data, options)
    return { compressed: compressed.toString('base64'), nodeMade, restored: zlib.zstdDecompressSync(compressed).toString() }
  }
  const level19 = { params: { [zlib.constants.ZSTD_c_compressionLevel]: 19, [zlib.constants.ZSTD_c_checksumFlag]: 1 } }
  return { default: roundTrip(undefined, NODE_ZSTD), level19: roundTrip(level19, NODE_ZSTD_LEVEL_19) }
}

function zstdErrors (): NonNullable<ZlibResults['zstdErrors']> {
  return {
    notZstd: thrownBy(() => zlib.zstdDecompressSync(Buffer.from('not zstd data!!'))),
    badParameter: thrownBy(() => zlib.zstdCompressSync('x', { params: { [zlib.constants.ZSTD_c_windowLog]: 5 } }))
  }
}

function crc32 (): NonNullable<ZlibResults['crc32']> {
  return {
    hello: zlib.crc32('hello world'),
    text: zlib.crc32(TEXT),
    textAsBuffer: zlib.crc32(data),
    bytes: zlib.crc32(new Uint8Array([1, 2, 3, 4])),
    // The checksum of the whole is the checksum of its second half continued from the first half's.
    continued: zlib.crc32('world', zlib.crc32('hello ')),
    empty: zlib.crc32(''),
    notData: thrownBy(() => zlib.crc32(5 as unknown as string)),
    notNumber: thrownBy(() => zlib.crc32('a', 'b' as unknown as number))
  }
}

function constants (): NonNullable<ZlibResults['constants']> {
  const keys = [
    'BROTLI_PARAM_QUALITY', 'BROTLI_PARAM_MODE', 'BROTLI_MODE_TEXT', 'BROTLI_MODE_FONT', 'BROTLI_MIN_QUALITY', 'BROTLI_MAX_QUALITY',
    'BROTLI_OPERATION_FLUSH', 'BROTLI_OPERATION_FINISH', 'BROTLI_PARAM_SIZE_HINT',
    'ZSTD_c_compressionLevel', 'ZSTD_c_checksumFlag', 'ZSTD_d_windowLogMax', 'ZSTD_CLEVEL_DEFAULT',
    'ZSTD_e_continue', 'ZSTD_e_flush', 'ZSTD_e_end', 'ZSTD_error_prefix_unknown', 'ZSTD_error_corruption_detected'
  ]
  const table = zlib.constants as unknown as Record<string, number>
  const answers: Record<string, number | string> = {}
  for (const key of keys) answers[key] = table[key] ?? 'missing'
  return answers
}

async function run (): Promise<ZlibResults> {
  // The synchronous forms of each family run first, on purpose: before any callback form or stream has loaded an engine, so
  // that they pass only if the page compiles the engine at once. A host that does not refuses a synchronous call by name until
  // an asynchronous one has loaded it, and running them later would hide that. Keep this order.
  return {
    brotliSync: await attempt(brotliSync),
    zstdSync: await attempt(zstdSync),
    brotliCallback: await attempt(brotliCallback),
    brotliNodeMade: await attempt(brotliNodeMade),
    brotliStream: await attempt(async () => await throughStreams(zlib.createBrotliCompress(), zlib.createBrotliDecompress())),
    brotliErrors: await attempt(brotliErrors),
    zstdCallback: await attempt(zstdCallback),
    zstdStream: await attempt(async () => ({ restored: (await throughStreams(zlib.createZstdCompress(), zlib.createZstdDecompress())).restored })),
    zstdErrors: await attempt(zstdErrors),
    crc32: await attempt(crc32),
    constants: await attempt(constants)
  }
}

;(globalThis as unknown as { zlibE2e: { run: () => Promise<ZlibResults> } }).zlibE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}

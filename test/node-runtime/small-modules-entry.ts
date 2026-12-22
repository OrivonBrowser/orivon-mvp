// Bundled against the shim by ./e2e-node-missing-modules.test.ts into the fixture app's page script: what a program counts on from
// `punycode`, `stream/consumers`, `path/win32`, `assert/strict` and `trace_events`, and from the names that stand for another
// module (`sys`, the underscore-prefixed `_http_*`, `_stream_*` and `_tls_*`, `stream/web`, `node:sea` and `cluster`). Each step
// returns its own error rather than throwing, so a red test names the call that failed. Run under Node 24 itself this file gives the
// same answers to every case but the ones the spec marks Orivon's.

import assert from 'assert'
import * as assertStrictModule from 'assert/strict'
import strict from 'assert/strict'
import cluster from 'cluster'
import http from 'http'
import * as httpAgent from '_http_agent'
import * as httpClient from '_http_client'
import * as httpCommon from '_http_common'
import * as httpIncoming from '_http_incoming'
import * as httpOutgoing from '_http_outgoing'
import * as httpServer from '_http_server'
import path from 'path'
import win32 from 'path/win32'
import punycode from 'punycode'
import sea from 'node:sea'
import stream, { PassThrough, Readable } from 'stream'
import { arrayBuffer, blob, buffer, json, text } from 'stream/consumers'
import * as streamDuplex from '_stream_duplex'
import * as streamPassThrough from '_stream_passthrough'
import * as streamReadable from '_stream_readable'
import * as streamTransform from '_stream_transform'
import * as streamWritable from '_stream_writable'
import * as streamWeb from 'stream/web'
import sys from 'sys'
import tls from 'tls'
import * as tlsCommon from '_tls_common'
import * as tlsWrap from '_tls_wrap'
import traceEvents from 'trace_events'
import util from 'util'
import { attempt, failed, publish, rejected } from './missing-modules-support.js'
import type { Failure, Outcome } from './missing-modules-support.js'

/** What an `AssertionError` carries, as far as a program tells one failure from another. */
interface Assertion {
  readonly isAssertionError: boolean
  readonly isError: boolean
  readonly name: string
  readonly code: string | undefined
  readonly operator: string | undefined
  readonly generatedMessage: boolean | undefined
  readonly actual: unknown
  readonly expected: unknown
  readonly message: string
  readonly firstLineOfStack: string
}

export interface SmallModulesResults {
  /** `punycode`: names, `toASCII` and `toUnicode` of domains and addresses, `encode`, `decode` and `ucs2`. */
  readonly punycode?: Outcome<{
    exports: string[]
    version: string
    toASCII: string[]
    toUnicode: string[]
    encode: [string, string]
    decode: [string, string]
    ucs2: { decoded: number[], encoded: string }
    refused: Failure | 'returned'
  }>
  /** `stream/consumers`: a stream read to its end as text, JSON, a buffer, an `ArrayBuffer` and a `Blob`. */
  readonly consumers?: Outcome<{
    exports: string[]
    text: { chunks: string, split: string, web: string }
    json: unknown
    buffer: { isBuffer: boolean, bytes: number[] }
    arrayBuffer: number
    blob: { size: number, type: string, text: string }
    badJson: Failure | 'resolved'
    iterable: string
  }>
  /** `path/win32`: `join`, `parse`, `resolve`, `normalize`, `relative` and the rest of the Windows flavour. */
  readonly win32?: Outcome<{
    isPathWin32: boolean
    join: string[]
    parse: unknown[]
    resolve: string
    normalize: string[]
    relative: string
    others: Record<string, unknown>
    separators: [string, string]
  }>
  /** `assert/strict`: what a failing `deepEqual` and the other strict names throw, and which names are which. */
  readonly strict?: Outcome<{
    isAssertStrict: boolean
    aliases: Record<string, boolean>
    deepEqual: Assertion | 'returned'
    equal: Assertion | 'returned'
    strictEqual: Assertion | 'returned'
    notDeepEqual: Assertion | 'returned'
    deepEqualHolds: string
    throws: string
    okNoMessage: Assertion | 'returned'
    customMessage: Assertion | 'returned'
    errorToThrow: string
    rejects: Failure | 'resolved'
  }>
  /** `trace_events`: `createTracing`, `enable`, `disable` and the categories reported as enabled. */
  readonly traceEvents?: Outcome<{
    exports: string[]
    created: { categories: string, enabled: boolean }
    enabled: { enabled: boolean, categories: string }
    two: string
    disabled: { enabled: boolean, categories: string }
    secondDisabled: string
    refused: { noCategories: Failure | 'returned', notAnArray: Failure | 'returned', notStrings: Failure | 'returned' }
  }>
  /** The names that stand for another module: the objects they are, and what they hold. */
  readonly names?: Outcome<{
    sys: { isUtil: boolean, format: string }
    streams: Record<string, boolean>
    http: Record<string, boolean>
    tls: Record<string, boolean>
    methods: { count: number, first: string, hasGet: boolean }
    web: Record<string, boolean>
    sea: { isSea: boolean, assets: Failure | 'returned' }
    cluster: { isPrimary: boolean, isMaster: boolean, isWorker: boolean, schedulingPolicy: number, sched: [number, number], workers: string, settings: string }
  }>

  /** Set when a step the page could not catch ended the run. */
  readonly error?: string
}

async function punycodeCases (): Promise<NonNullable<SmallModulesResults['punycode']>> {
  return {
    exports: Object.keys(punycode).sort(),
    version: punycode.version,
    toASCII: ['ma\u00f1ana.com', '\u2603-\u2318.com', 'user@ma\u00f1ana.com', 'example.com', 'M\u00dcNCHEN.example', '\u4f8b\u3048.\u30c6\u30b9\u30c8', 'a\u3002b'].map((name) => punycode.toASCII(name)),
    toUnicode: ['xn--maana-pta.com', 'xn----dqo34k.com', 'user@xn--maana-pta.com', 'example.com', 'xn--mnchen-3ya.example'].map((name) => punycode.toUnicode(name)),
    encode: [punycode.encode('ma\u00f1ana'), punycode.encode('\u2603-\u2318')],
    decode: [punycode.decode('maana-pta'), punycode.decode('--dqo34k')],
    ucs2: { decoded: punycode.ucs2.decode('a\ud83d\ude00'), encoded: punycode.ucs2.encode([97, 128512]) },
    refused: failed(() => punycode.decode('bad!input'))
  }
}

async function consumersCases (): Promise<NonNullable<SmallModulesResults['consumers']>> {
  const web = new ReadableStream<Uint8Array>({ start (controller) { controller.enqueue(new TextEncoder().encode('from a ')); controller.enqueue(new TextEncoder().encode('web stream')); controller.close() } })
  async function * generate (): AsyncGenerator<string> { yield 'one '; yield 'two' }
  return {
    exports: Object.keys({ arrayBuffer, blob, buffer, json, text }).sort(),
    text: {
      chunks: await text(Readable.from(['a', 'b', 'c'])),
      split: await text(Readable.from([Buffer.from([0xc3]), Buffer.from([0xa9, 0x21])])),
      web: await text(web)
    },
    json: await json(Readable.from(['{"a"', ':[1,', '2], "b": null}'])),
    buffer: await (async () => { const value = await buffer(Readable.from([Buffer.from([1, 2]), Buffer.from([3])])); return { isBuffer: Buffer.isBuffer(value), bytes: [...value] } })(),
    arrayBuffer: (await arrayBuffer(Readable.from([Buffer.from('abcd')]))).byteLength,
    blob: await (async () => { const value = await blob(Readable.from(['blob ', 'text'])); return { size: value.size, type: value.type, text: await value.text() } })(),
    badJson: await rejected(async () => { await json(Readable.from(['{not json'])) }),
    iterable: await text(generate())
  }
}

async function win32Cases (): Promise<NonNullable<SmallModulesResults['win32']>> {
  return {
    isPathWin32: win32 === path.win32,
    join: [win32.join('C:\\a', '..', 'b', 'c.txt'), win32.join('a', 'b/c', '..\\d'), win32.join('\\\\server\\share', 'dir', 'f.txt'), win32.join('', '')],
    parse: [win32.parse('C:\\dir\\file.tar.gz'), win32.parse('\\\\server\\share\\f.txt'), win32.parse('rel\\name'), win32.parse('C:')],
    resolve: win32.resolve('C:\\a', '..\\b', 'c'),
    normalize: [win32.normalize('C:/a//b/../c'), win32.normalize('.\\a\\.\\b\\'), win32.normalize('C:..\\x')],
    relative: win32.relative('C:\\a\\b', 'C:\\a\\c\\d'),
    others: {
      isAbsolute: [win32.isAbsolute('C:\\'), win32.isAbsolute('C:'), win32.isAbsolute('\\\\server\\share'), win32.isAbsolute('rel')],
      basename: [win32.basename('C:\\x\\y.txt'), win32.basename('C:\\x\\y.txt', '.txt')],
      dirname: [win32.dirname('C:\\x\\y.txt'), win32.dirname('C:\\')],
      extname: [win32.extname('a\\b.tar.gz'), win32.extname('.hidden')],
      format: win32.format({ dir: 'C:\\dir', base: 'f.txt' }),
      toNamespacedPath: [win32.toNamespacedPath('C:\\a\\b'), win32.toNamespacedPath('\\\\server\\share\\f')],
      posix: win32.posix === path.posix,
      win32: win32.win32 === win32
    },
    separators: [win32.sep, win32.delimiter]
  }
}

function assertion (step: () => unknown): Assertion | 'returned' {
  try {
    step()
    return 'returned'
  } catch (error) {
    const e = error as assert.AssertionError
    return {
      isAssertionError: e instanceof assert.AssertionError,
      isError: e instanceof Error,
      name: e.name,
      code: e.code,
      operator: e.operator,
      generatedMessage: e.generatedMessage,
      actual: e.actual,
      expected: e.expected,
      message: e.message,
      firstLineOfStack: String(e.stack).split('\n')[0] ?? ''
    }
  }
}

async function strictCases (): Promise<NonNullable<SmallModulesResults['strict']>> {
  return {
    isAssertStrict: strict === assert.strict && assertStrictModule.default === assert.strict && assert.strict.strict === assert.strict,
    aliases: {
      deepEqual: strict.deepEqual === strict.deepStrictEqual,
      equal: strict.equal === strict.strictEqual,
      notEqual: strict.notEqual === strict.notStrictEqual,
      notDeepEqual: strict.notDeepEqual === strict.notDeepStrictEqual,
      assertEqualIsLoose: assert.equal !== assert.strictEqual
    },
    deepEqual: assertion(() => { strict.deepEqual({ a: 1, b: [1, 2] }, { a: 2, b: [1, 2] }) }),
    equal: assertion(() => { strict.equal(1, '1') }),
    strictEqual: assertion(() => { strict.strictEqual('left', 'right') }),
    notDeepEqual: assertion(() => { strict.notDeepEqual({ same: true }, { same: true }) }),
    deepEqualHolds: String(assertion(() => { strict.deepEqual({ a: [1, { b: new Map([[1, 2]]) }] }, { a: [1, { b: new Map([[1, 2]]) }] }) })),
    throws: String(assertion(() => { strict.throws(() => { throw new TypeError('bad') }, { name: 'TypeError', message: 'bad' }) })),
    okNoMessage: assertion(() => { strict.ok(0) }),
    customMessage: assertion(() => { strict.strictEqual(1, 2, 'my own words') }),
    errorToThrow: (() => { try { strict.strictEqual(1, 2, new RangeError('thrown as it is')) } catch (error) { return `${(error as Error).name}: ${(error as Error).message}` } return 'returned' })(),
    rejects: await rejected(async () => { await strict.rejects(Promise.resolve(1)) })
  }
}

async function traceEventsCases (): Promise<NonNullable<SmallModulesResults['traceEvents']>> {
  const first = traceEvents.createTracing({ categories: ['node.perf', 'v8'] })
  const created = { categories: first.categories, enabled: first.enabled }
  first.enable()
  const enabled = { enabled: first.enabled, categories: traceEvents.getEnabledCategories() ?? '' }
  const second = traceEvents.createTracing({ categories: ['node.async_hooks'] })
  second.enable()
  const two = traceEvents.getEnabledCategories() ?? ''
  first.disable()
  const disabled = { enabled: first.enabled, categories: traceEvents.getEnabledCategories() ?? '' }
  second.disable()
  return {
    exports: Object.keys(traceEvents).sort(),
    created,
    enabled,
    two,
    disabled,
    secondDisabled: String(traceEvents.getEnabledCategories()),
    refused: {
      noCategories: failed(() => traceEvents.createTracing({ categories: [] })),
      notAnArray: failed(() => traceEvents.createTracing({} as never)),
      notStrings: failed(() => traceEvents.createTracing({ categories: [1] as never }))
    }
  }
}

async function namesCases (): Promise<NonNullable<SmallModulesResults['names']>> {
  const same = (a: unknown, b: unknown): boolean => a === b
  return {
    sys: { isUtil: sys === util, format: sys.format('%s-%d', 'a', 5) },
    streams: {
      readable: same((streamReadable as unknown as { default: unknown }).default, stream.Readable),
      writable: same((streamWritable as unknown as { default: unknown }).default, stream.Writable),
      duplex: same((streamDuplex as unknown as { default: unknown }).default, stream.Duplex),
      transform: same((streamTransform as unknown as { default: unknown }).default, stream.Transform),
      passThrough: same((streamPassThrough as unknown as { default: unknown }).default, PassThrough)
    },
    http: {
      agent: same((httpAgent as unknown as { Agent: unknown }).Agent, http.Agent),
      globalAgent: same((httpAgent as unknown as { globalAgent: unknown }).globalAgent, http.globalAgent),
      clientRequest: same((httpClient as unknown as { ClientRequest: unknown }).ClientRequest, http.ClientRequest),
      incomingMessage: same((httpIncoming as unknown as { IncomingMessage: unknown }).IncomingMessage, http.IncomingMessage),
      outgoingMessage: same((httpOutgoing as unknown as { OutgoingMessage: unknown }).OutgoingMessage, http.OutgoingMessage),
      server: same((httpServer as unknown as { Server: unknown }).Server, http.Server),
      serverResponse: same((httpServer as unknown as { ServerResponse: unknown }).ServerResponse, http.ServerResponse)
    },
    tls: {
      connect: same((tlsWrap as unknown as { connect: unknown }).connect, tls.connect),
      createServer: same((tlsWrap as unknown as { createServer: unknown }).createServer, tls.createServer),
      tlsSocket: same((tlsWrap as unknown as { TLSSocket: unknown }).TLSSocket, tls.TLSSocket),
      createSecureContext: same((tlsCommon as unknown as { createSecureContext: unknown }).createSecureContext, tls.createSecureContext),
      secureContext: same((tlsCommon as unknown as { SecureContext: unknown }).SecureContext, (tls as unknown as { SecureContext: unknown }).SecureContext)
    },
    methods: (() => { const methods = (httpCommon as unknown as { methods: string[] }).methods; return { count: methods.length, first: methods[0] ?? '', hasGet: methods.includes('GET') } })(),
    web: {
      readableStream: same(streamWeb.ReadableStream, globalThis.ReadableStream),
      transformStream: same(streamWeb.TransformStream, globalThis.TransformStream),
      writableStream: same(streamWeb.WritableStream, globalThis.WritableStream),
      textEncoderStream: same(streamWeb.TextEncoderStream, globalThis.TextEncoderStream),
      countQueuingStrategy: same(streamWeb.CountQueuingStrategy, globalThis.CountQueuingStrategy)
    },
    sea: { isSea: sea.isSea(), assets: failed(() => sea.getAssetKeys()) },
    cluster: {
      isPrimary: cluster.isPrimary,
      isMaster: cluster.isMaster,
      isWorker: cluster.isWorker,
      schedulingPolicy: cluster.schedulingPolicy,
      sched: [cluster.SCHED_NONE, cluster.SCHED_RR],
      workers: JSON.stringify(cluster.workers),
      settings: JSON.stringify(cluster.settings)
    }
  }
}

publish<SmallModulesResults>(async () => ({
  punycode: await attempt(punycodeCases),
  consumers: await attempt(consumersCases),
  win32: await attempt(win32Cases),
  strict: await attempt(strictCases),
  traceEvents: await attempt(traceEventsCases),
  names: await attempt(namesCases)
}))

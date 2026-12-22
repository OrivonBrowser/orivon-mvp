// What a Node program counts on from `events`, `util`, `url` and `querystring` in a bundled app page, beyond their everyday
// members. `events`: `on` as an async iterator that an `AbortSignal`, a `close` event or an `'error'` event ends,
// `EventEmitterAsyncResource` and the context its listeners run in, `getEventListeners`, `getMaxListeners` and
// `setMaxListeners`, `addAbortListener`, `errorMonitor`, `captureRejections` and `captureRejectionSymbol`, and
// `listenerCount`. `util`: `parseArgs` with its errors, `styleText`, `MIMEType` and `MIMEParams`, `parseEnv`,
// `stripVTControlCharacters`, `getSystemErrorName`, `getSystemErrorMessage` and `getSystemErrorMap`, `diff`,
// `isDeepStrictEqual` and `debuglog`. `url`: `URLPattern`, `fileURLToPath` and `pathToFileURL` for POSIX and for Windows
// paths, the legacy `parse`, `format`, `resolve` and `resolveObject`, `domainToASCII` and `domainToUnicode`,
// `urlToHttpOptions`, and `querystring.unescapeBuffer`. One launch runs every case, each module in its own bundle, and the
// expected values are the answers Node 24 gives to the same code.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-events-util-url.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { EventsResults } from './events-module-entry.js'
import type { UtilResults } from './util-module-entry.js'
import type { UrlResults } from './url-module-entry.js'
import type { Manifest } from '../../src/contracts/index.js'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { shimRoot } from '../../scripts/build/shim-package.js'

// A shim that records the listeners added to a platform `EventTarget` lists them in `getEventListeners`; one that does not lists none.
const LISTS_TARGET_LISTENERS = existsSync(join(shimRoot, 'src/shim/polyfills/event-target-listeners.ts'))

const ORIGIN = 'https://node-events-util-url-e2e.orivon.test'
const MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.node-events-util-url-e2e',
  name: 'node events, util and url e2e fixture',
  version: '1.0.0',
  entry: 'index.html',
  assets: ['events.js', 'util.js', 'url.js'],
  capabilities: {}
}

let app: ElectronApplication | undefined
let events: EventsResults
let util: UtilResults
let url: UrlResults
let eventsDetail = ''
let utilDetail = ''
let urlDetail = ''

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const entry = async (name: string): Promise<Uint8Array> => await bundleForApp(fileURLToPath(new URL(name, import.meta.url)))
  const page = '<!doctype html><html><head><title>node events util url fixture</title>' +
    '<script src="/events.js"></script><script src="/util.js"></script><script src="/url.js"></script></head>' +
    '<body><h1>node events util url fixture</h1></body></html>'
  const served = await serveApp(app, ORIGIN, MANIFEST, null, {
    '/index.html': new TextEncoder().encode(page),
    '/events.js': await entry('./events-module-entry.ts'),
    '/util.js': await entry('./util-module-entry.ts'),
    '/url.js': await entry('./url-module-entry.ts')
  })
  expect(served, 'the fixture is registered for serving').toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${ORIGIN}/`, 'node events util url fixture')
  for (const global of ['eventsE2e', 'utilE2e', 'urlE2e'] as const) await waitForPageGlobal(view, global)
  events = await evaluateRetrying(view, async () => await (globalThis as unknown as { eventsE2e: { run: () => Promise<EventsResults> } }).eventsE2e.run(), 60_000)
  util = await evaluateRetrying(view, async () => await (globalThis as unknown as { utilE2e: { run: () => Promise<UtilResults> } }).utilE2e.run(), 60_000)
  url = await evaluateRetrying(view, async () => await (globalThis as unknown as { urlE2e: { run: () => Promise<UrlResults> } }).urlE2e.run(), 60_000)
  eventsDetail = JSON.stringify(events)
  utilDetail = JSON.stringify(util)
  urlDetail = JSON.stringify(url)
}, 300_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:node-events-on-iterator-listener-limits-and-captured-rejections] events.on is an async iterator that an abort, a close event or an error event ends and whose return takes its listeners off, EventEmitterAsyncResource runs its listeners in the context it was made in, getEventListeners, getMaxListeners and setMaxListeners work on emitters and give an empty list for an EventTarget, addAbortListener hears an abort or is disposed, errorMonitor sees an error before the listeners, a rejected listener of a captureRejections emitter goes to error or captureRejectionSymbol, and listenerCount counts a given listener', () => {
  expect(events.error, eventsDetail).toBeUndefined()
  // `on`: each event arrives as the array of its arguments; an abort rejects the next read with an `AbortError` whose cause is the signal's reason, and the listeners are off.
  expect(events.iterate, eventsDetail).toEqual({
    first: { value: [1, 'a'], done: false },
    second: { value: [2, 'b'], done: false },
    listenersWhileOpen: 1,
    aborted: { name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' },
    abortHasCause: true,
    listenersAfterAbort: 0,
    returned: { done: true },
    listenersAfterReturn: 0,
    closeEvent: { first: { value: ['x'], done: false }, done: { done: true }, listenersLeft: 0 },
    errorEvent: { name: 'Error', message: 'emitted on purpose' },
    eventTarget: { type: 'ping', isEvent: true },
    badEmitter: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_TYPE',
      message: 'The "emitter" argument must be an instance of EventEmitter. Received an instance of Object'
    }
  })
  // The listeners of an `EventEmitterAsyncResource` run in the context of the code that made it, a plain emitter's in the context that emits.
  expect(events.asyncResource, eventsDetail).toEqual({
    isEmitter: true,
    resourceIsAsyncResource: true,
    idsAreNumbers: true,
    seen: [['one', 7], ['two', 7]],
    plainEmitterSeen: [['two', 9]],
    emitDestroyReturns: 'undefined',
    emitReturns: true,
    badName: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "options.name" property must be of type string. Received type number (5)' }
  })
  // `getEventListeners` lists the one listener of an `EventTarget`, as Node's does, where the shim records them, and none where it cannot. An `AbortSignal` has no limit of its own, 0.
  expect(events.listeners, eventsDetail).toEqual({
    emitter: { count: 2, sameFunctions: true, unknownEvent: 0 },
    eventTarget: { listed: LISTS_TARGET_LISTENERS ? 1 : 0 },
    maxListeners: { emitterDefault: 10, afterSet: 3, method: 3, target: 3, targetUnset: 10, signal: 0, unlimited: 0, setForNew: 4, restoredDefault: 10 },
    refused: {
      getListeners: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "emitter" argument must be an instance of EventEmitter or EventTarget. Received an instance of Object'
      },
      getMax: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "emitter" argument must be an instance of EventEmitter or EventTarget. Received an instance of Object'
      },
      setNegative: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "setMaxListeners" is out of range. It must be >= 0. Received -1' },
      setNotNumber: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "setMaxListeners" argument must be of type number. Received type string (\'x\')'
      },
      setBadTarget: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "eventTargets" argument must be an instance of EventEmitter or EventTarget. Received an instance of Object'
      }
    },
    leakWarning: {
      name: 'MaxListenersExceededWarning',
      count: 11,
      type: 'tick',
      message: 'Possible EventEmitter memory leak detected. 11 tick listeners added to [EventEmitter]. MaxListeners is 10. Use emitter.setMaxListeners() to increase limit'
    }
  })
  // The listener is called with the `abort` event, after the code that added it when the signal had aborted already.
  expect(events.abortListener, eventsDetail).toEqual({
    heard: ['abort:true'],
    disposed: [],
    alreadyAborted: ['after add', 'listener'],
    hasDispose: true,
    badSignal: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_TYPE',
      message: 'The "signal" argument must be an instance of AbortSignal. Received an instance of Object'
    },
    badListener: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "listener" argument must be of type function. Received undefined' }
  })
  expect(events.errors, eventsDetail).toEqual({
    monitorIsSymbol: true,
    monitorDescription: 'events.errorMonitor',
    order: ['monitor:one', 'error:one'],
    withoutListener: { thrown: { name: 'Error', message: 'two' }, monitor: ['two'] },
    captureRejectionsDefault: false,
    rejectionToError: 'async listener failed',
    rejectionSymbolIsRegistered: true,
    rejectionToSymbol: ['custom handler', 'job', [1, 'two']],
    emitReturns: true
  })
  expect(events.counts, eventsDetail).toEqual({ method: 3, ofListener: 2, ofOnce: 1, ofOther: 0, none: 0, fromFunction: 3, names: ['x'], afterEmit: 2 })
})

it('[app:node-util-parseargs-styletext-mime-parseenv-and-diff] util.parseArgs reads options, positionals and tokens and fails with Node\'s codes, styleText writes the escape codes only for a terminal or validateStream: false, MIMEType and MIMEParams parse, change and refuse, parseEnv, stripVTControlCharacters, getSystemErrorName, getSystemErrorMessage, getSystemErrorMap, diff and isDeepStrictEqual answer as Node\'s, and debuglog of a section nobody turned on is silent', () => {
  expect(util.error, utilDetail).toBeUndefined()
  // `values` has no prototype; a short option group, an inline value that holds `=` and a `default` are Node's too.
  expect(util.parseArgs, utilDetail).toEqual({
    values: { verbose: true, name: 'Ann', tag: ['a', 'b'] },
    positionals: ['file.txt', '--raw'],
    tokens: [
      { kind: 'option', name: 'verbose', value: null, rawName: '-v', index: 0 },
      { kind: 'option', name: 'name', value: 'Ann', rawName: '--name', index: 1 },
      { kind: 'option', name: 'tag', value: 'a', rawName: '--tag', index: 2 },
      { kind: 'option', name: 'tag', value: 'b', rawName: '--tag', index: 4 },
      { kind: 'positional', index: 6, value: 'file.txt' },
      { kind: 'option-terminator', index: 7 },
      { kind: 'positional', index: 8, value: '--raw' }
    ],
    valuesPrototype: 'null',
    lenient: { values: { unknown: true, x: true }, positionals: ['value'] },
    shortGroup: { verbose: true, level: 'high', name: 'nobody' },
    inlineValue: { level: 'c', name: 'nobody' }
  })
  expect(util.parseArgsErrors, utilDetail).toEqual({
    unknownOption: { name: 'TypeError', code: 'ERR_PARSE_ARGS_UNKNOWN_OPTION', message: 'Unknown option \'--nope\'' },
    unknownShort: { name: 'TypeError', code: 'ERR_PARSE_ARGS_UNKNOWN_OPTION', message: 'Unknown option \'-q\'' },
    positional: {
      name: 'TypeError',
      code: 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL',
      message: 'Unexpected argument \'file.txt\'. This command does not take positional arguments'
    },
    missingValue: { name: 'TypeError', code: 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE', message: 'Option \'-n, --name <value>\' argument missing' },
    booleanWithValue: { name: 'TypeError', code: 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE', message: 'Option \'--flag\' does not take an argument' },
    badType: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_TYPE',
      message: 'The "options.x.type" property must be (\'string|boolean\'). Received type string (\'number\')'
    },
    badArgs: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "args" argument must be an instance of Array. Received type string (\'x\')' }
  })
  // The page's `process.stdout` is no terminal, so the plain text comes back; `validateStream: false` writes the codes.
  expect(util.styleText, utilDetail).toEqual({
    plain: 'text',
    forced: '\u001b[31mtext\u001b[39m',
    two: '\u001b[1m\u001b[4mtext\u001b[24m\u001b[22m',
    none: 'text',
    background: '\u001b[44mtext\u001b[49m',
    unknown: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_VALUE',
      message: 'The argument \'format\' must be one of: \'reset\', \'bold\', \'dim\', \'italic\', \'underline\', \'blink\', \'inverse\', \'hidden\', \'strikethrough\', \'doubleunderline\', \'black\', \'red\', \'green\', \'yellow\', \'blue\', \'magenta\', \'cyan\', \'white\', \'bgBlack\', \'bgRed\', \'bgGreen\', \'bgYellow\', \'bgBlue\', \'bgMagenta\', \'bgCyan\', \'bgWhite\', \'framed\', \'overlined\', \'gray\', \'redBright\', \'greenBright\', \'yellowBright\', \'blueBright\', \'magentaBright\', \'cyanBright\', \'whiteBright\', \'bgGray\', \'bgRedBright\', \'bgGreenBright\', \'bgYellowBright\', \'bgBlueBright\', \'bgMagentaBright\', \'bgCyanBright\', \'bgWhiteBright\'. Received \'nope\''
    },
    notText: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "text" argument must be of type string. Received type number (5)' }
  })
  expect(util.mime, utilDetail).toEqual({
    parsed: {
      type: 'text',
      subtype: 'html',
      essence: 'text/html',
      text: 'text/html;charset=UTF-8;q="a b"',
      json: 'text/html;charset=UTF-8;q="a b"',
      paramsText: 'charset=UTF-8;q="a b"'
    },
    parameters: {
      charset: 'UTF-8',
      quoted: 'a b',
      has: true,
      missing: 'null',
      entries: [['charset', 'UTF-8'], ['q', 'a b']],
      keys: ['charset', 'q'],
      values: ['UTF-8', 'a b']
    },
    changed: { text: 'application/json;charset=utf-8', type: 'application' },
    paramsEdited: 'b="two words"',
    isParams: true,
    lowercased: 'text/html;charset=X',
    invalidSyntax: { name: 'TypeError', code: 'ERR_INVALID_MIME_SYNTAX', message: 'The MIME syntax for a type in "nope" is invalid' },
    invalidSubtype: { name: 'TypeError', code: 'ERR_INVALID_MIME_SYNTAX', message: 'The MIME syntax for a subtype in "a b" is invalid at 1' },
    invalidParam: { name: 'TypeError', code: 'ERR_INVALID_MIME_SYNTAX', message: 'The MIME syntax for a parameter name in "bad name" is invalid at 3' }
  })
  expect(util.parseEnv, utilDetail).toEqual({
    parsed: {
      BACKTICK: 'quoted',
      DOUBLE: 'two words',
      EMPTY: '',
      ESCAPED: 'line one\nline two',
      EXPORTED: '4',
      MULTI: 'first\nsecond',
      PLAIN: 'value',
      SINGLE: 'one # not a comment',
      SPACED: 'around',
      WITH_COMMENT: 'kept'
    },
    empty: {},
    notText: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "content" argument must be of type string. Received type number (5)' }
  })
  expect(util.strip, utilDetail).toEqual({
    colours: 'red',
    mixed: 'bold and plain',
    hyperlink: 'link',
    plain: 'nothing to strip',
    notText: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "str" argument must be of type string. Received type number (5)' }
  })
  // The error table is Linux's, whatever system the page runs on.
  expect(util.systemErrors, utilDetail).toEqual({
    names: { '-1': 'EPERM', '-2': 'ENOENT', '-13': 'EACCES', '-17': 'EEXIST', '-98': 'EADDRINUSE', '-111': 'ECONNREFUSED' },
    messages: {
      '-1': 'operation not permitted',
      '-2': 'no such file or directory',
      '-13': 'permission denied',
      '-17': 'file already exists',
      '-98': 'address already in use',
      '-111': 'connection refused'
    },
    map: {
      isMap: true,
      size: 85,
      noent: ['ENOENT', 'no such file or directory'],
      again: ['EAGAIN', 'resource temporarily unavailable'],
      hasUnknown: false
    },
    unknown: 'Unknown system error -9999',
    positive: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "err" is out of range. It must be a negative integer. Received 2' },
    notNumber: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "err" argument must be of type number. Received type string (\'ENOENT\')' }
  })
  // `[1, text]` is an insertion, `[-1, text]` a deletion and `[0, text]` a part both sides have.
  expect(util.diff, utilDetail).toEqual({
    strings: [[0, 'a'], [0, 'b'], [1, 'c'], [-1, 'x'], [0, 'd']],
    same: [],
    lists: [[0, 'one'], [1, 'two'], [0, 'three'], [-1, 'four']],
    empty: [],
    notText: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "actual" argument must be of type string. Received type number (5)' }
  })
  expect(util.deepEqual, utilDetail).toEqual({
    objects: true,
    differentValue: false,
    looseNumber: false,
    nanIsNan: true,
    zeroIsNegativeZero: false,
    maps: true,
    sets: true,
    setsDiffer: false,
    dates: true,
    datesDiffer: false,
    regExps: true,
    regExpFlags: false,
    typedArrays: true,
    typedKinds: false,
    prototypes: false,
    plainAgainstClass: false,
    sparse: false,
    symbols: true,
    symbolsDiffer: false,
    boxed: true,
    boxedKinds: false,
    errors: true,
    errorMessages: false,
    circular: true,
    arrayLike: false
  })
  expect(util.debuglog, utilDetail).toEqual({ isFunction: true, enabled: false, returns: 'undefined', callbackCalls: 0, callbackGotFunction: false, debugIsDebuglog: true, upperCased: true })
})

it('[app:node-url-urlpattern-file-urls-legacy-parse-and-domains] URLPattern matches and exposes groups as Node\'s does, fileURLToPath and pathToFileURL convert POSIX and Windows paths and refuse as Node does, the legacy url.parse, format, resolve and resolveObject give Node\'s fields and strings, domainToASCII, domainToUnicode and urlToHttpOptions answer as Node\'s, and querystring.unescapeBuffer decodes escapes to bytes', () => {
  expect(url.error, urlDetail).toBeUndefined()
  // The class is Node's; the page's engine words a bad pattern's message and has no `code` for it.
  expect(url.pattern, urlDetail).toEqual({
    fromParts: { test: true, nothing: true, notMatching: false, groups: { id: '123' }, input: '/books/123', inputs: 1 },
    fromString: { pathname: '/users/:name', hostname: 'example.com', protocol: 'https', test: true, exec: { name: 'ann' } },
    wildcard: { match: true, noMatch: false, optional: true, optionalGroups: { year: '2024' }, regexpGroups: true, plainGroups: false },
    withBase: { pathname: '/users/:name', hostname: 'example.com', matches: true },
    sameAsGlobal: true,
    badPattern: 'TypeError'
  })
  expect(url.fileUrls, urlDetail).toEqual({
    toPath: {
      string: '/home/user/notes.txt',
      url: '/var/log/app.log',
      escaped: '/home/user/a b#c.txt',
      bytes: '2f782fff',
      localhost: '/etc/hosts',
      trailing: '/folder/'
    },
    toUrl: {
      href: 'file:///home/user/notes.txt',
      escaped: 'file:///tmp/a%20b%23c%3Fd%25e.txt',
      folder: 'file:///folder/',
      windows: 'file:///C:/Users/you/notes.txt',
      isUrl: true,
      windowsUnc: 'file://server/share/file.txt'
    },
    windows: { path: 'C:\\Users\\you\\notes.txt', uncPath: '\\\\server\\share\\file.txt' },
    refused: {
      scheme: { name: 'TypeError', code: 'ERR_INVALID_URL_SCHEME', message: 'The URL must be of scheme file' },
      host: { name: 'TypeError', code: 'ERR_INVALID_FILE_URL_HOST', message: 'File URL host must be "localhost" or empty on linux' },
      encodedSlash: { name: 'TypeError', code: 'ERR_INVALID_FILE_URL_PATH', message: 'File URL path must not include encoded / characters' },
      notAUrl: { name: 'TypeError', code: 'ERR_INVALID_URL', message: 'Invalid URL' },
      notAPath: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "path" argument must be of type string. Received type number (5)' }
    }
  })
  expect(url.legacy, urlDetail).toEqual({
    parsed: {
      protocol: 'https:',
      slashes: true,
      auth: 'user:pass',
      host: 'sub.example.com:8080',
      port: '8080',
      hostname: 'sub.example.com',
      hash: '#hash',
      search: '?query=string',
      query: 'query=string',
      pathname: '/p/a/t/h',
      path: '/p/a/t/h?query=string',
      href: 'https://user:pass@sub.example.com:8080/p/a/t/h?query=string#hash'
    },
    isUrl: true,
    queryObject: { query: { a: ['1', '3'], b: '2' }, prototype: 'null', search: '?a=1&b=2&a=3' },
    slashesDenoteHost: { host: 'example.com', pathname: '/some/path' },
    relative: { pathname: '../up/there', host: null, href: '../up/there?x=1' },
    formatted: {
      fromObject: 'https://example.com/some path?a=1&b=x&b=y',
      fromUrl: 'https://example.com/p?q=1',
      fromParsed: 'https://user:pass@sub.example.com:8080/p/a/t/h?query=string#hash',
      noAuth: 'http://example.com:81?x=1#top'
    },
    resolved: ['/one/two/', '/one/two/three/five', 'http://example.com/two', 'http://example.com/c?d#e', 'http://other.org/x', 'mailto:me@example.com'],
    resolvedObject: 'http://example.com/c',
    refused: {
      parseNumber: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "url" argument must be of type string. Received type number (5)' },
      formatNumber: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "urlObject" argument must be one of type object or string. Received type number (5)'
      },
      resolveNumber: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "url" argument must be of type string. Received type number (5)' }
    }
  })
  expect(url.domains, urlDetail).toEqual({
    toAscii: ['xn--espaol-zwa.com', 'xn--fiq228c.com', 'example.com', 'xn--espaol-zwa.com'],
    toUnicode: ['espa\u00f1ol.com', '\u4e2d\u6587.com', 'example.com', 'plain.org'],
    refusedDomain: '',
    refusedLabel: '',
    httpOptions: {
      protocol: 'https:',
      hostname: 'xn--g6w251d',
      hash: '#frag',
      search: '?abc',
      pathname: '/p',
      path: '/p?abc',
      href: 'https://a:b@xn--g6w251d/p?abc#frag',
      auth: 'a:b'
    },
    ipv6: { hostname: '::1', port: 8080, path: '/x?y=1' },
    portIsNumber: true
  })
  expect(url.querystring, urlDetail).toEqual({
    unescaped: 'ABC+d\u20ac',
    withSpaces: 'a b c',
    plusKept: 'a+b c',
    isBuffer: true,
    broken: '%zz%4%',
    multibyte: 'ff0080',
    empty: 0,
    unescape: 'A%zz+\u20ac'
  })
})

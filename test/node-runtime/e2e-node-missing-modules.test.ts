// What a Node program counts on from `repl` over a pair of streams, `domain`, `v8`
// (`serialize` and `deserialize` of a corpus, the heap figures), `node:test` (a suite with hooks and a failing test, `mock`, and the
// `spec` output), `inspector` (a `Session` that evaluates, and `open` refused by name), `punycode`, `stream/consumers`,
// `path/win32`, `assert/strict`, `trace_events`, and the names that stand for another module (`sys`, `_http_*`, `_stream_*`,
// `_tls_*`, `stream/web`, `node:sea`, `cluster`). One launch runs every case, each group at an origin of its own and in its own
// bundle, and the expected values are the answers Node 24.11.1 gives to the same code, but for the ones marked Orivon's.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-missing-modules.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { ReplResults } from './repl-entry.js'
import type { DomainResults } from './domain-entry.js'
import type { V8Results } from './v8-entry.js'
import type { NodeTestResults } from './node-test-entry.js'
import type { SmallModulesResults } from './small-modules-entry.js'
import type { InspectorResults } from './inspector-entry.js'
import type { Manifest } from '../../src/contracts/index.js'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { shimRoot } from '../../scripts/build/shim-package.js'

// A shim whose REPL prints page errors as Node's does prints an uncaught error's message alone; an earlier one puts one frame of the stack under it.
const MESSAGE_ALONE = existsSync(join(shimRoot, 'src/shim/repl/page-errors.ts'))
const UNDER_AN_ERROR = MESSAGE_ALONE ? '' : '    at <a frame of the stack>\n'

let app: ElectronApplication | undefined
let repl: ReplResults
let domain: DomainResults
let v8: V8Results
let nodeTest: NodeTestResults
let small: SmallModulesResults
let inspector: InspectorResults
let replDetail = ''
let domainDetail = ''
let v8Detail = ''
let nodeTestDetail = ''
let smallDetail = ''
let inspectorDetail = ''

/** The bundled `script` served as a fixture app of its own at `name`, run once the page has set `missingModulesE2e`, and what it answered. */
async function runFixture<T> (name: string, script: string): Promise<T> {
  const origin = `https://node-${name}-e2e.orivon.test`
  const title = `node ${name} fixture`
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: `app.orivon.node-${name}-e2e`,
    name: `node ${name} e2e fixture`,
    version: '1.0.0',
    entry: 'index.html',
    assets: ['page.js'],
    capabilities: {}
  }
  const html = `<!doctype html><html><head><title>${title}</title><script src="/page.js"></script></head><body><h1>${title}</h1></body></html>`
  const files = { '/index.html': new TextEncoder().encode(html), '/page.js': await bundleForApp(fileURLToPath(new URL(script, import.meta.url))) }
  const served = await serveApp(app as ElectronApplication, origin, manifest, null, files)
  expect(served, `the ${name} fixture is registered for serving`).toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app as ElectronApplication, `${origin}/`, title)
  await waitForPageGlobal(view, 'missingModulesE2e')
  return await evaluateRetrying(view, async () => await (globalThis as unknown as { missingModulesE2e?: { run: () => Promise<unknown> } }).missingModulesE2e?.run(), 120_000) as T
}

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  repl = await runFixture<ReplResults>('repl', './repl-entry.ts')
  domain = await runFixture<DomainResults>('domain', './domain-entry.ts')
  v8 = await runFixture<V8Results>('v8', './v8-entry.ts')
  nodeTest = await runFixture<NodeTestResults>('node-test', './node-test-entry.ts')
  small = await runFixture<SmallModulesResults>('small-modules', './small-modules-entry.ts')
  inspector = await runFixture<InspectorResults>('inspector', './inspector-entry.ts')
  replDetail = JSON.stringify(repl)
  domainDetail = JSON.stringify(domain)
  v8Detail = JSON.stringify(v8)
  nodeTestDetail = JSON.stringify(nodeTest)
  smallDetail = JSON.stringify(small)
  inspectorDetail = JSON.stringify(inspector)
}, 600_000)

// Closing takes longer than the default hook time on a loaded runner.
afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

it('[app:node-repl-domain-v8-test-inspector-and-small-modules] repl.start over a pair of streams with no terminal writes the prompt and the value of each input (a let that lives on to the next input, _ and _error, the continuation prompt and .break, an uncaught throw, a missing name and a syntax error), runs defineCommand, .help, .clear and .exit, and takes a custom eval, writer, ignoreUndefined, useGlobal and context; domain hears an error thrown from a process.nextTick or a setImmediate made inside run with domainThrown, an error event of an emitter it holds with domainEmitter, and what bind and intercept hand it, and enter and exit keep its stack; v8.serialize of a corpus of 42 values gives Node\'s bytes in hex and deserialize gives them back, a cycle and an object held twice keep their references, Serializer and Deserializer write and read as Node\'s do, and getHeapStatistics, getHeapSpaceStatistics, getHeapCodeStatistics and getCppHeapStatistics have Node\'s keys; node:test runs a describe with hooks, a passing, a failing, a skipped and a todo it, subtests and mock.fn and mock.method, and spec writes Node\'s lines to process.stdout; inspector.Session posts Runtime.evaluate and Runtime.getHeapUsage, hears Runtime.consoleAPICalled, fails an unknown method, a call before connect and a second connect with Node\'s codes, refuses inspector.open by name, and has a promise form; punycode, stream/consumers, path/win32, assert/strict and trace_events answer as Node\'s; and sys, _http_*, _stream_*, _tls_*, stream/web, node:sea and cluster are the objects they stand for', () => {
  // repl
  expect(repl.error, replDetail).toBeUndefined()
  expect(repl.shape, replDetail).toEqual({
    exports: [ 'REPLServer', 'REPL_MODE_SLOPPY', 'REPL_MODE_STRICT', 'Recoverable', 'isValidSyntax', 'start', 'writer' ],
    modes: [ 'Symbol(repl-sloppy)', 'Symbol(repl-strict)' ],
    startIsFunction: true,
    serverIsFunction: true,
    recoverableIsError: true,
    writer: { object: '{ a: 1, b: [ 1, 2 ] }', nested: '{ a: { b: { c: [Object] } } }', text: "'text'" },
    isValidSyntax: [ true, false ]
  })
  expect(repl.expressions, replDetail).toEqual({
    first: 'repl> ',
    answers: [
      [ '1 + 2', '3\nrepl> ' ],
      [ 'let x = 5', 'undefined\nrepl> ' ],
      [ 'x * 2', '10\nrepl> ' ],
      [ '_', '10\nrepl> ' ],
      [ "'a' + 'b'", "'ab'\nrepl> " ],
      [ '[1, 2, { a: 1 }]', '[ 1, 2, { a: 1 } ]\nrepl> ' ],
      [ 'const o = { n: 1 }', 'undefined\nrepl> ' ],
      [ 'o.n + x', '6\nrepl> ' ],
      [ 'undefined', 'undefined\nrepl> ' ],
      [ 'x = 7', '7\nrepl> ' ],
      [ 'var v = 1', 'undefined\nrepl> ' ]
    ],
    transcript: 'repl> 3\n' +
      'repl> undefined\n' +
      'repl> 10\n' +
      'repl> 10\n' +
      "repl> 'ab'\n" +
      'repl> [ 1, 2, { a: 1 } ]\n' +
      'repl> undefined\n' +
      'repl> 6\n' +
      'repl> undefined\n' +
      'repl> 7\n' +
      'repl> undefined\n' +
      'repl> ',
    started: { type: 'object', prompt: 'repl> ', terminal: false }
  })
  expect(repl.multiline, replDetail).toEqual({ opened: '| ', continued: '| ', broken: 'repl> ', after: '2\nrepl> ', whole: 'repl> | | repl> 2\nrepl> ' })
  // Orivon's: a syntax error is printed without the line and the caret Node puts above it. An earlier shim also prints one frame of the
  // stack under an `Error` and a `ReferenceError` (the place it names is the bundle's, so it is pinned as `<a frame of the stack>`).
  expect(repl.errors, replDetail).toEqual({
    thrown: `Uncaught Error: boom\n${UNDER_AN_ERROR}repl> `,
    string: "Uncaught 'text'\nrepl> ",
    missing: `Uncaught ReferenceError: nothingByThatName is not defined\n${UNDER_AN_ERROR}repl> `,
    errorVariable: "'nothingByThatName is not defined'\nrepl> ",
    afterwards: '42\nrepl> ',
    syntax: "Uncaught SyntaxError: Unexpected token '*'\nrepl> "
  })
  expect(repl.commands, replDetail).toEqual({
    help: '.hello   Say hello',
    ran: 'Hello world\nrepl> ',
    argumentSeen: 'world',
    unknown: 'Invalid REPL keyword\nrepl> ',
    kept: [
      'break', 'clear',
      'exit',  'hello',
      'help',  'load',
      'save'
    ],
    helpLines: [
      '.break   Sometimes you get stuck, this gets you out',
      '.clear   Break, and also clear the local context',
      '.exit    Exit the REPL',
      '.hello   Say hello',
      '.help    Print this help message',
      '.load    Load JS from a file into the REPL session',
      '.save    Save all evaluated commands in this REPL session to a file',
      '',
      'Press Ctrl+C to abort current expression, Ctrl+D to exit the REPL',
      'repl> '
    ],
    bad: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_TYPE',
      message: 'The "cmd.action" property must be of type function. Received undefined'
    }
  })
  expect(repl.ending, replDetail).toEqual({
    clear: 'Clearing context...\nrepl> ',
    contextCleared: "'undefined'\nrepl> ",
    exit: [ 'exit', 'close' ],
    closed: { events: [ 'exit', 'close' ], writesAfterClose: '' }
  })
  expect(repl.custom, replDetail).toEqual({
    eval: { calls: [ [ 'anything', true ] ], written: "'answered anything'\nrepl> " },
    writer: '<<42>>\nrepl> ',
    context: { value: "'given'\nrepl> ", hasGlobalNames: true },
    ignoreUndefined: 'repl> |3\nrepl> ',
    useGlobal: '11\nrepl> '
  })
  // domain
  expect(domain.error, domainDetail).toBeUndefined()
  expect(domain.shape, domainDetail).toEqual({
    exports: [ 'Domain', '_stack', 'active', 'create', 'createDomain' ],
    createIsCreateDomain: true,
    isEmitter: true,
    membersAtStart: 0,
    activeAtStart: 'undefined',
    processDomainAtStart: 'undefined',
    runReturns: 'ran 3',
    runThis: 'the domain'
  })
  expect(domain.run, domainDetail).toEqual({
    activeInside: { isTheDomain: true, processDomainIsIt: true, stackLength: 1 },
    activeAfter: { active: 'undefined', stackLength: 0 },
    tick: { message: 'from a tick', domainThrown: true, domainIsTheDomain: true, keys: [ 'domainThrown' ] },
    immediate: { message: 'from an immediate', domainThrown: true, domainIsTheDomain: true, keys: [ 'domainThrown' ] },
    activeInHandler: 'undefined',
    twoDomains: { first: 'first:one', second: 'second:two', separate: true },
    nested: { inner: true, afterInner: true, stack: [ 1, 2 ] }
  })
  expect(domain.emitters, domainDetail).toEqual({
    added: {
      message: 'emitter error',
      domainThrown: false,
      domainIsTheDomain: true,
      emitterIsGiven: true,
      keys: [ 'domainEmitter', 'domainThrown' ]
    },
    members: { afterAdd: 1, afterRemove: 0 },
    removedEmitterThrows: true,
    madeInside: {
      domainIsIt: true,
      heard: {
        message: 'made inside',
        domainThrown: false,
        domainIsTheDomain: true,
        emitterIsGiven: true,
        keys: [ 'domainEmitter', 'domainThrown' ]
      }
    },
    withAListener: { heard: 'own listener', domainHeard: false }
  })
  expect(domain.bind, domainDetail).toEqual({
    returns: { value: 8, domainInside: true },
    thrownInATick: { message: 'bound 3', domainThrown: true, domainIsTheDomain: true, keys: [ 'domainThrown' ] },
    thrownToTheCaller: { message: 'bound and called', keys: [] },
    argumentsAndThis: { sum: 7, thisIsGiven: true },
    fromAnImmediate: { message: 'bound and later', domainThrown: true, domainIsTheDomain: true, keys: [ 'domainThrown' ] }
  })
  expect(domain.intercept, domainDetail).toEqual({
    value: { called: [ 'a', 'b' ], returned: 'callback result' },
    error: {
      called: false,
      returned: 'undefined',
      heard: {
        message: 'first argument',
        domainThrown: false,
        domainIsTheDomain: true,
        boundIsGiven: true,
        keys: [ 'domainBound', 'domainThrown' ]
      }
    },
    callbackThrowsInATick: { message: 'callback threw', domainThrown: true, domainIsTheDomain: true, keys: [ 'domainThrown' ] },
    inDomain: true
  })
  expect(domain.enterExit, domainDetail).toEqual({ entered: { active: true, stack: 1 }, exited: { stack: 0 }, nested: { stack: 2, active: true, afterExit: true } })
  // v8
  expect(v8.error, v8Detail).toBeUndefined()
  expect(v8.shape, v8Detail).toEqual({
    exports: [
      'DefaultDeserializer',
      'DefaultSerializer',
      'Deserializer',
      'GCProfiler',
      'Serializer',
      'cachedDataVersionTag',
      'deserialize',
      'getCppHeapStatistics',
      'getHeapCodeStatistics',
      'getHeapSnapshot',
      'getHeapSpaceStatistics',
      'getHeapStatistics',
      'isStringOneByteRepresentation',
      'promiseHooks',
      'queryObjects',
      'serialize',
      'setFlagsFromString',
      'setHeapSnapshotNearHeapLimit',
      'startupSnapshot',
      'stopCoverage',
      'takeCoverage',
      'writeHeapSnapshot'
    ],
    startupSnapshot: {
      building: 0,
      serialize: { name: 'Error', code: 'ERR_NOT_BUILDING_SNAPSHOT', message: 'Operation cannot be invoked when not building startup snapshot' }
    },
    version: 'ff0f'
  })
  expect(v8.serialized, v8Detail).toEqual([
    { label: 'undefined', hex: 'ff0f5f', back: 'undefined' },
    { label: 'null', hex: 'ff0f30', back: 'null' },
    { label: 'true', hex: 'ff0f54', back: 'boolean true' },
    { label: 'false', hex: 'ff0f46', back: 'boolean false' },
    { label: 'zero', hex: 'ff0f4900', back: 'number 0' },
    { label: 'one', hex: 'ff0f4902', back: 'number 1' },
    { label: 'minus one', hex: 'ff0f4901', back: 'number -1' },
    { label: 'an int32', hex: 'ff0f49d00f', back: 'number 1000' },
    { label: 'a double', hex: 'ff0f4e000000000000f83f', back: 'number 1.5' },
    { label: 'minus zero', hex: 'ff0f4e0000000000000080', back: 'number -0' },
    { label: 'NaN', hex: 'ff0f4e000000000000f87f', back: 'number NaN' },
    { label: 'Infinity', hex: 'ff0f4e000000000000f07f', back: 'number Infinity' },
    { label: 'the largest safe integer', hex: 'ff0f4effffffffffff3f43', back: 'number 9007199254740991' },
    { label: 'a bigint', hex: 'ff0f5a10d20a1feb8ca954ab', back: 'bigint 12345678901234567890' },
    { label: 'a negative bigint', hex: 'ff0f5a110500000000000000', back: 'bigint -5' },
    { label: 'an empty string', hex: 'ff0f2200', back: 'string ""' },
    { label: 'an ASCII string', hex: 'ff0f2203616263', back: 'string "abc"' },
    { label: 'a Latin-1 string', hex: 'ff0f2204636166e9', back: 'string "café"' },
    { label: 'a two-byte string', hex: 'ff0f630c73006e006f00770020000326', back: 'string "snow ☃"' },
    { label: 'an astral string', hex: 'ff0f63043dd800de', back: 'string "😀"' },
    {
      label: 'an array',
      hex: 'ff0f41034902220374776f41014906240001240003',
      back: 'Array [number 1, string "two", Array [number 3]]'
    },
    { label: 'an empty array', hex: 'ff0f4100240000', back: 'Array []' },
    { label: 'an array with a hole', hex: 'ff0f61034900490249044906400203', back: 'Array [number 1, , number 3]' },
    {
      label: 'an object',
      hex: 'ff0f6f2201614902220162220374776f220163410254302400027b03',
      back: 'Object {a: number 1, b: string "two", c: Array [boolean true, null]}'
    },
    { label: 'an empty object', hex: 'ff0f6f7b00', back: 'Object {}' },
    { label: 'a Date', hex: 'ff0f4400008056febc7842', back: 'Date 1700000000000' },
    { label: 'an invalid Date', hex: 'ff0f44000000000000f87f', back: 'Date NaN' },
    { label: 'a RegExp', hex: 'ff0f522203612b6203', back: 'RegExp /a+b/gi lastIndex 0' },
    {
      label: 'a Map',
      hex: 'ff0f3b22016b490249043b2205696e6e6572543a023a04',
      back: 'Map {string "k" => number 1, number 2 => Map {string "inner" => boolean true}}'
    },
    {
      label: 'a Set',
      hex: 'ff0f274902220374776f6f2205746872656549067b012c03',
      back: 'Set {number 1, string "two", Object {three: number 3}}'
    },
    { label: 'a Uint8Array', hex: 'ff0f5c0103010203', back: 'Uint8Array [1,2,3]' },
    {
      label: 'a Float64Array',
      hex: 'ff0f5c0818000000000000f83f00000000000004c0000000000000f87f',
      back: 'Float64Array [1.5,-2.5,NaN]'
    },
    { label: 'an Int16Array', hex: 'ff0f5c0306ffff0000ff7f', back: 'Int16Array [-1,0,32767]' },
    { label: 'a BigInt64Array', hex: 'ff0f5c0b100100000000000000ffffffffffffffff', back: 'BigInt64Array [1,-1]' },
    { label: 'a subarray', hex: 'ff0f5c0103070605', back: 'Uint8Array [7,6,5]' },
    { label: 'an ArrayBuffer', hex: 'ff0f42080102030405060708', back: 'ArrayBuffer [1,2,3,4,5,6,7,8]' },
    { label: 'a DataView', hex: 'ff0f5c090403040506', back: 'DataView [3,4,5,6]' },
    { label: 'a Buffer', hex: 'ff0f5c0a046e6f6465', back: 'Buffer [110,111,100,101]' },
    {
      label: 'an object holding one thing twice',
      hex: 'ff0f6f220566697273746f22016e49027b0122067365636f6e645e017b02',
      back: 'Object {first: Object {n: number 1}, second: Object {n: number 1}}'
    },
    { label: 'a boxed number', hex: 'ff0f6e0000000000001c40', back: 'Number object 7' },
    { label: 'a boxed string', hex: 'ff0f732205626f786564', back: 'String object "boxed"' },
    { label: 'a boxed boolean', hex: 'ff0f78', back: 'Boolean object false' },
    {
      label: 'nested',
      hex: 'ff0f6f22046c69737441013b49026f220464656570274400000000000000002c017b013a022400017b01',
      back: 'Object {list: Array [Map {number 1 => Object {deep: Set {Date 0}}}]}'
    }
  ])
  expect(v8.cycle, v8Detail).toEqual({ hex: 'ff0f6f22046e616d6522046c6f6f70220473656c665e007b02', holdsItself: true, siblings: true })
  expect(v8.classes, v8Detail).toEqual({
    header: 'ff0f',
    value: 'Object {a: Array [number 1, number 2]}',
    raw: {
      hex: 'ff0fac028280808010000000000000f83f070809',
      back: [
        300, 1, 2, 1.5,
          7, 8, 9
      ]
    },
    defaultSerializer: 'ff0f5c0103010203',
    defaultBack: 'Uint8Array [1,2,3]',
    wrongInput: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'buffer must be a TypedArray or a DataView' },
    truncated: { name: 'Error', message: 'Unable to deserialize cloned data.' }
  })
  expect(v8.refused, v8Detail).toEqual({
    notABuffer: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'buffer must be a TypedArray or a DataView' },
    garbage: { name: 'Error', message: 'Unable to deserialize cloned data due to invalid or unsupported version.' },
    unserializable: { name: 'Error', message: '() => void 0 could not be cloned.' },
    symbol: { name: 'Error', message: 'Symbol(s) could not be cloned.' }
  })
  expect(v8.heap, v8Detail).toEqual({
    statisticsKeys: [
      'does_zap_garbage',
      'external_memory',
      'heap_size_limit',
      'malloced_memory',
      'number_of_detached_contexts',
      'number_of_native_contexts',
      'peak_malloced_memory',
      'total_available_size',
      'total_global_handles_size',
      'total_heap_size',
      'total_heap_size_executable',
      'total_physical_size',
      'used_global_handles_size',
      'used_heap_size'
    ],
    statisticsWhole: true,
    statisticsPositive: true,
    spaceNames: [
      'code_large_object_space',
      'code_space',
      'large_object_space',
      'new_large_object_space',
      'new_space',
      'old_space',
      'read_only_space',
      'shared_large_object_space',
      'shared_space',
      'shared_trusted_large_object_space',
      'shared_trusted_space',
      'trusted_large_object_space',
      'trusted_space'
    ],
    spaceKeys: [ 'physical_space_size', 'space_available_size', 'space_name', 'space_size', 'space_used_size' ],
    codeKeys: [ 'bytecode_and_metadata_size', 'code_and_metadata_size', 'cpu_profiler_metadata_size', 'external_script_source_size' ],
    codeWhole: true,
    cppKeys: [ 'committed_size_bytes', 'detail_level', 'resident_size_bytes', 'space_statistics', 'type_names', 'used_size_bytes' ],
    tag: 'number'
  })
  expect(v8.unreachable, v8Detail).toEqual({
    isStringOneByte: [ true, true, false ],
    setFlagsRefuses: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_TYPE',
      message: 'The "flags" argument must be of type string. Received type number (5)'
    },
    snapshot: 'function'
  })
  // node:test
  expect(nodeTest.error, nodeTestDetail).toBeUndefined()
  expect(nodeTest.order, nodeTestDetail).toEqual([
    'before',     'beforeEach',
    'passes',     'afterEach',
    'beforeEach', 'fails',
    'afterEach',  'beforeEach',
    'afterEach',  'after',
    'subtests',   'first',
    'second',     'counts calls'
  ])
  expect(nodeTest.mocks, nodeTestDetail).toEqual({
    fn: { callCount: 2, calls: [ [ 1, 2 ], [ 3, 4 ] ], results: [ 3, 7 ], returned: [ 3, 7 ] },
    method: { callCount: 1, argumentsOfTheFirst: [ 'Ada' ], afterRestore: 'hello Bob', callCountAfterRestore: 1 },
    context: 2,
    implementation: { once: [ 1, 2 ], after: 0 }
  })
  expect(nodeTest.spec, nodeTestDetail).toEqual([
    '▶ suite with hooks',
    '  ✔ passes',
    '  ✖ fails',
    '  ﹣ is skipped # SKIP',
    '  ✔ is a todo # TODO',
    '✖ suite with hooks',
    '▶ with subtests',
    '  ✔ first subtest',
    '  ✔ second subtest',
    '  ℹ a note from the second',
    '✔ with subtests',
    'ℹ a note from the parent',
    '▶ mocks',
    '  ✔ counts calls',
    '✔ mocks',
    'ℹ tests 8',
    'ℹ suites 2',
    'ℹ pass 5',
    'ℹ fail 1',
    'ℹ cancelled 0',
    'ℹ skipped 1',
    'ℹ todo 1',
    'ℹ duration_ms',
    '',
    '✖ failing tests:',
    '',
    'test at <where the test was declared>',
    '✖ fails',
    '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
    '  ',
    '  1 !== 2',
    '  ',
    '    <the frames of the stack> {',
    '    generatedMessage: true,',
    "    code: 'ERR_ASSERTION',",
    '    actual: 1,',
    '    expected: 2,',
    "    operator: 'strictEqual',",
    "    diff: 'simple'",
    '  }',
    ''
  ])
  // punycode, stream/consumers, path/win32, assert/strict, trace_events and the names
  expect(small.error, smallDetail).toBeUndefined()
  expect(small.punycode, smallDetail).toEqual({
    exports: [ 'decode', 'encode', 'toASCII', 'toUnicode', 'ucs2', 'version' ],
    version: '2.1.0',
    toASCII: [
      'xn--maana-pta.com',
      'xn----dqo34k.com',
      'user@xn--maana-pta.com',
      'example.com',
      'xn--MNCHEN-psa.example',
      'xn--r8jz45g.xn--zckzah',
      'a.b'
    ],
    toUnicode: [ 'mañana.com', '☃-⌘.com', 'user@mañana.com', 'example.com', 'münchen.example' ],
    encode: [ 'maana-pta', '--dqo34k' ],
    decode: [ 'mañana', '☃-⌘' ],
    ucs2: { decoded: [ 97, 128512 ], encoded: 'a😀' },
    refused: { name: 'RangeError', message: 'Invalid input' }
  })
  expect(small.consumers, smallDetail).toEqual({
    exports: [ 'arrayBuffer', 'blob', 'buffer', 'json', 'text' ],
    text: { chunks: 'abc', split: 'é!', web: 'from a web stream' },
    json: { a: [ 1, 2 ], b: null },
    buffer: { isBuffer: true, bytes: [ 1, 2, 3 ] },
    arrayBuffer: 4,
    blob: { size: 9, type: '', text: 'blob text' },
    badJson: { name: 'SyntaxError', message: "Expected property name or '}' in JSON at position 1 (line 1 column 2)" },
    iterable: 'one two'
  })
  expect(small.win32, smallDetail).toEqual({
    isPathWin32: true,
    join: [ 'C:\\b\\c.txt', 'a\\b\\d', '\\\\server\\share\\dir\\f.txt', '.' ],
    parse: [
      { root: 'C:\\', dir: 'C:\\dir', base: 'file.tar.gz', ext: '.gz', name: 'file.tar' },
      { root: '\\\\server\\share\\', dir: '\\\\server\\share\\', base: 'f.txt', ext: '.txt', name: 'f' },
      { root: '', dir: 'rel', base: 'name', ext: '', name: 'name' },
      { root: 'C:', dir: 'C:', base: '', ext: '', name: '' }
    ],
    resolve: 'C:\\b\\c',
    normalize: [ 'C:\\a\\c', 'a\\b\\', 'C:..\\x' ],
    relative: '..\\c\\d',
    others: {
      isAbsolute: [ true, false, true, false ],
      basename: [ 'y.txt', 'y' ],
      dirname: [ 'C:\\x', 'C:\\' ],
      extname: [ '.gz', '' ],
      format: 'C:\\dir\\f.txt',
      toNamespacedPath: [ '\\\\?\\C:\\a\\b', '\\\\?\\UNC\\server\\share\\f' ],
      posix: true,
      win32: true
    },
    separators: [ '\\', ';' ]
  })
  // Orivon's: `ok(0)` with no message cannot read the source of the call, so it fails with `0 == true` where Node writes `The expression
  // evaluated to a falsy value:` and the text of the call.
  expect(small.strict, smallDetail).toEqual({
    isAssertStrict: true,
    aliases: { deepEqual: true, equal: true, notEqual: true, notDeepEqual: true, assertEqualIsLoose: true },
    deepEqual: {
      isAssertionError: true,
      isError: true,
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      operator: 'deepStrictEqual',
      generatedMessage: true,
      actual: { a: 1, b: [ 1, 2 ] },
      expected: { a: 2, b: [ 1, 2 ] },
      message: 'Expected values to be strictly deep-equal:\n+ actual - expected\n\n  {\n+   a: 1,\n-   a: 2,\n    b: [\n      1,\n      2\n    ]\n  }\n',
      firstLineOfStack: 'AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:'
    },
    equal: {
      isAssertionError: true,
      isError: true,
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      operator: 'strictEqual',
      generatedMessage: true,
      actual: 1,
      expected: '1',
      message: "Expected values to be strictly equal:\n\n1 !== '1'\n",
      firstLineOfStack: 'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:'
    },
    strictEqual: {
      isAssertionError: true,
      isError: true,
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      operator: 'strictEqual',
      generatedMessage: true,
      actual: 'left',
      expected: 'right',
      message: "Expected values to be strictly equal:\n\n'left' !== 'right'\n",
      firstLineOfStack: 'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:'
    },
    notDeepEqual: {
      isAssertionError: true,
      isError: true,
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      operator: 'notDeepStrictEqual',
      generatedMessage: true,
      actual: { same: true },
      expected: { same: true },
      message: 'Expected "actual" not to be strictly deep-equal to:\n\n{\n  same: true\n}\n',
      firstLineOfStack: 'AssertionError [ERR_ASSERTION]: Expected "actual" not to be strictly deep-equal to:'
    },
    deepEqualHolds: 'returned',
    throws: 'returned',
    okNoMessage: {
      isAssertionError: true,
      isError: true,
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      operator: '==',
      generatedMessage: true,
      actual: 0,
      expected: true,
      message: '0 == true',
      firstLineOfStack: 'AssertionError [ERR_ASSERTION]: 0 == true'
    },
    customMessage: {
      isAssertionError: true,
      isError: true,
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      operator: 'strictEqual',
      generatedMessage: false,
      actual: 1,
      expected: 2,
      message: 'my own words\n\n1 !== 2\n',
      firstLineOfStack: 'AssertionError [ERR_ASSERTION]: my own words'
    },
    errorToThrow: 'RangeError: thrown as it is',
    rejects: { name: 'AssertionError', code: 'ERR_ASSERTION', message: 'Missing expected rejection.' }
  })
  expect(small.traceEvents, smallDetail).toEqual({
    exports: [ 'createTracing', 'getEnabledCategories' ],
    created: { categories: 'node.perf,v8', enabled: false },
    enabled: { enabled: true, categories: 'node.perf,v8' },
    two: 'node.async_hooks,node.perf,v8',
    disabled: { enabled: false, categories: 'node.async_hooks' },
    secondDisabled: 'undefined',
    refused: {
      noCategories: { name: 'TypeError', code: 'ERR_TRACE_EVENTS_CATEGORY_REQUIRED', message: 'At least one category is required' },
      notAnArray: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "options.categories" property must be an instance of Array. Received undefined'
      },
      notStrings: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "options.categories[0]" property must be of type string. Received type number (1)'
      }
    }
  })
  expect(small.names, smallDetail).toEqual({
    sys: { isUtil: true, format: 'a-5' },
    streams: { readable: true, writable: true, duplex: true, transform: true, passThrough: true },
    http: {
      agent: true,
      globalAgent: true,
      clientRequest: true,
      incomingMessage: true,
      outgoingMessage: true,
      server: true,
      serverResponse: true
    },
    tls: { connect: true, createServer: true, tlsSocket: true, createSecureContext: true, secureContext: true },
    methods: { count: 35, first: 'DELETE', hasGet: true },
    web: { readableStream: true, transformStream: true, writableStream: true, textEncoderStream: true, countQueuingStrategy: true },
    sea: {
      isSea: false,
      assets: {
        name: 'Error',
        code: 'ERR_NOT_IN_SINGLE_EXECUTABLE_APPLICATION',
        message: 'Operation cannot be invoked when not in a single-executable application'
      }
    },
    cluster: { isPrimary: true, isMaster: true, isWorker: false, schedulingPolicy: 2, sched: [ 1, 2 ], workers: '{}', settings: '{}' }
  })
  // inspector
  expect(inspector.error, inspectorDetail).toBeUndefined()
  // Orivon's: `open` checks its port and then refuses by name where Node opens a debugging port, so `url()` stays `undefined` where Node's answers.
  expect(inspector.closed, inspectorDetail).toEqual({
    url: 'undefined',
    close: 'undefined',
    waitForDebugger: { name: 'Error', code: 'ERR_INSPECTOR_NOT_ACTIVE', message: 'Inspector is not active' },
    openWithABadPort: {
      name: 'RangeError',
      code: 'ERR_OUT_OF_RANGE',
      message: 'The value of "port" is out of range. It must be >= 0 && <= 65535. Received 70000'
    },
    openRefused: {
      name: 'OrivonShimError',
      message: 'orivon-node-shim: inspector.open() opens a debugging port, and a page that opened one would hand itself, with everything the person granted it, to whoever connects. Node does open it on the host and port asked for; this shim never does.'
    },
    urlAfterwards: 'undefined'
  })
  expect(inspector.shape, inspectorDetail).toEqual({
    exports: [ 'Network', 'NetworkResources', 'Session', 'close', 'console', 'open', 'url', 'waitForDebugger' ],
    promisesExports: [ 'Network', 'NetworkResources', 'Session', 'close', 'console', 'open', 'url', 'waitForDebugger' ],
    promisesSessionIsOwn: true
  })
  expect(inspector.evaluate, inspectorDetail).toEqual({
    number: { called: 'before post returned', error: null, result: { result: { type: 'number', value: 3, description: '3' } } },
    string: { called: 'before post returned', error: null, result: { result: { type: 'string', value: 'ab' } } },
    objectByValue: {
      called: 'before post returned',
      error: null,
      result: {
        result: { type: 'object', value: { a: 1, b: [ true, null ] } }
      }
    },
    awaited: { called: 'later', error: null, result: { result: { type: 'number', value: 5, description: '5' } } },
    notAwaited: { type: 'object', subtype: 'promise' },
    thrown: { text: 'Uncaught', valueThrown: 'oops', line: 0, column: 0, result: { type: 'string', value: 'oops' } },
    syntaxError: { text: 'Uncaught', type: 'object' },
    sloppyGlobal: { called: 'before post returned', error: null, result: { result: { type: 'number', value: 42, description: '42' } } },
    indirect: { globalThisIsPage: true, thisIsGlobal: true },
    heapUsage: { usedSize: 'number', totalSize: 'number' },
    enableAndDisable: [ { called: 'before post returned', error: null, result: {} }, { called: 'before post returned', error: null, result: {} } ]
  })
  // Orivon's: a console message sent before `Runtime.enable` is not replayed to the session that enables it, where Node replays it (four heard).
  expect(inspector.notifications, inspectorDetail).toEqual({
    heard: [ { type: 'log', first: 'hello' }, { type: 'warning', first: 'careful' }, { type: 'error', first: 'failed' } ],
    otherSessionHeard: 0,
    afterDisable: 3,
    beforeEnable: 0
  })
  // Orivon's: a method the page does not answer is `-32601`, not found, even where Node knows the method and answers `-32602`, invalid parameters.
  expect(inspector.refused, inspectorDetail).toEqual({
    unknownMethod: {
      called: 'before post returned',
      error: { name: 'Error', code: 'ERR_INSPECTOR_COMMAND', message: "Inspector error -32601: 'Orivon.nothingByThatName' wasn't found" }
    },
    unknownDomain: {
      called: 'before post returned',
      error: { name: 'Error', code: 'ERR_INSPECTOR_COMMAND', message: "Inspector error -32601: 'Debugger.setBreakpoint' wasn't found" }
    },
    notConnected: { name: 'Error', code: 'ERR_INSPECTOR_NOT_CONNECTED', message: 'Session is not connected' },
    afterDisconnect: { name: 'Error', code: 'ERR_INSPECTOR_NOT_CONNECTED', message: 'Session is not connected' },
    connectTwice: { name: 'Error', code: 'ERR_INSPECTOR_ALREADY_CONNECTED', message: 'The inspector session is already connected' },
    badMethod: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_TYPE',
      message: 'The "method" argument must be of type string. Received type number (5)'
    },
    badCallback: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_TYPE',
      message: `The "callback" argument must be of type function. Received type string ('x')`
    },
    mainThread: { name: 'Error', code: 'ERR_INSPECTOR_NOT_WORKER', message: 'Current thread is not a worker' }
  })
  expect(inspector.promises, inspectorDetail).toEqual({
    value: { type: 'number', value: 42, description: '42' },
    thrown: 'later',
    unknown: { name: 'Error', code: 'ERR_INSPECTOR_COMMAND', message: "Inspector error -32601: 'Orivon.nothingByThatName' wasn't found" }
  })
})

// What a Node program counts on from `readline` and `readline/promises` in a bundled app page. `createInterface` over a `Readable`
// of lines (`\r\n`, `\n`, a `\r` alone, a pair split between two chunks, a last line with no newline), its `line`, `close`, `pause`
// and `resume` events and `for await`; `question` with a callback and with an `AbortSignal`; the promise `question` and Node's
// `AbortError`; `Readline` (`cursorTo`, `moveCursor`, `clearLine`, `clearScreenDown`, `commit`, `rollback`, `autoCommit`) and the four
// functions of the same names in `readline`, each written to a stream; an interface over fake terminal streams (typed keys, a
// left-arrow edit, history up, the escape sequences it writes and raw mode); and `emitKeypressEvents`. One launch runs every case,
// and the expected values are the answers Node 24 gives to the same code.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-readline.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { ReadlineResults } from './readline-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

let app: ElectronApplication | undefined
let results: ReadlineResults
let detail = ''

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const origin = 'https://node-readline-e2e.orivon.test'
  const title = 'node readline fixture'
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: 'app.orivon.node-readline-e2e',
    name: 'node readline e2e fixture',
    version: '1.0.0',
    entry: 'index.html',
    assets: ['page.js'],
    capabilities: {}
  }
  const html = `<!doctype html><html><head><title>${title}</title><script src="/page.js"></script></head><body><h1>${title}</h1></body></html>`
  const files = {
    '/index.html': new TextEncoder().encode(html),
    '/page.js': await bundleForApp(fileURLToPath(new URL('./readline-entry.ts', import.meta.url)))
  }
  const served = await serveApp(app, origin, manifest, null, files)
  expect(served, 'the readline fixture is registered for serving').toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${origin}/`, title)
  await waitForPageGlobal(view, 'readlineE2e')
  results = await evaluateRetrying(view, async () => await (globalThis as unknown as { readlineE2e?: { run: () => Promise<unknown> } }).readlineE2e?.run(), 120_000) as ReadlineResults
  detail = JSON.stringify(results)
}, 300_000)

// Closing takes longer than the default hook time on a loaded runner.
afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

it('[app:node-readline-interface-questions-terminal-and-keypress] readline.createInterface over a Readable gives a line event for each line split at \\r\\n, \\n and a \\r alone (a \\r and a \\n in two chunks are one break, the last line needs no newline, crlfDelay Infinity joins them), one close event, and the lines through for await, whose break closes the interface; pause, resume, prompt, setPrompt and getPrompt work with an output stream; question with a callback writes its prompt and answers the next line, and an AbortSignal that aborts it writes a line break, never calls the callback and leaves the next input to the line event; readline/promises question resolves with the answer and rejects with an AbortError (code ABORT_ERR, the signal\'s reason as its cause) for an abort while it waits and one before, writing nothing for the second, with ERR_INVALID_ARG_TYPE for a signal that is no AbortSignal and ERR_USE_AFTER_CLOSE on a closed interface; Readline#cursorTo, moveCursor, clearLine and clearScreenDown are kept until commit() writes them to the stream in one chunk, rollback() drops them and autoCommit writes each on a later tick, and cursorTo, moveCursor, clearLine and clearScreenDown of readline write the same sequences and call back; an interface over fake terminal streams takes typed keys, a left arrow and an insert in the middle of the line, Enter, history up, backspace, control-a, control-u and control-e, writes Node\'s escape sequences chunk by chunk, and sets raw mode on and off; readline.promises is the module readline/promises, with Interface, Readline and createInterface; and emitKeypressEvents gives a keypress event with its str, name, ctrl, meta, shift, sequence and code for letters, arrows, controls, a meta key, a function key and a character outside ASCII', () => {
  expect(results.error, detail).toBeUndefined()
  expect(results.shape, detail).toEqual({
    exports: ['Interface', 'clearLine', 'clearScreenDown', 'createInterface', 'cursorTo', 'emitKeypressEvents', 'moveCursor', 'promises'],
    promisesIsTheModule: true,
    promisesExports: ['Interface', 'Readline', 'createInterface'],
    interfaceIsFunction: true,
    createIsInterface: true,
    withoutNew: true
  })
  // A `\r` and a `\n` in two chunks are one line break, a `\r` alone is a line break, and the last line needs no newline.
  expect(results.lines, detail).toEqual({
    mixed: { lines: ['one', 'two', 'three', '', 'four'], closeEvents: 1, closed: true },
    loneCarriageReturn: ['a', 'b'],
    splitPair: ['one', 'two', 'three'],
    noNewline: ['first', 'last'],
    empty: ['', ''],
    infiniteDelay: ['x', 'y']
  })
  expect(results.iterator, detail).toEqual({ lines: ['alpha', 'beta', 'gamma'], afterBreak: { got: ['one'], closed: true } })
  // `close()` pauses the input, so the third event is a `pause`, and a second `close()` tells nothing.
  expect(results.prompting, detail).toEqual({ defaultPrompt: '> ', set: 'ask> ', written: ['ask> '], events: ['pause', 'resume', 'pause'], closeEventsAfterClose: 1 })
  // An aborted question writes a line break after its prompt and its callback never runs: what is typed next is an ordinary line.
  expect(results.callbackQuestion, detail).toEqual({
    answered: { answer: 'Ada', written: ['name? '], lineEvents: ['next'] },
    aborted: { called: false, written: ['wait? ', '\r\n'], lineAfterAbort: ['later'] },
    alreadyAborted: { called: false, written: [] },
    refused: {
      badSignal: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "options.signal" property must be an instance of AbortSignal. Received type number (5)'
      }
    }
  })
  expect(results.promiseQuestion, detail).toEqual({
    answer: { value: 'Ada', written: ['name? '] },
    aborted: { name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' },
    abortedWritten: ['wait? ', '\r\n'],
    alreadyAborted: { name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' },
    alreadyAbortedWritten: [],
    reasonIsCause: true,
    badSignal: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_TYPE',
      message: 'The "options.signal" property must be an instance of AbortSignal. Received type number (5)'
    },
    closedInterface: { name: 'Error', code: 'ERR_USE_AFTER_CLOSE', message: 'readline was closed' }
  })
  // Each call is kept until `commit()` writes them in one chunk; `rollback()` drops them, and `autoCommit` writes each on a later tick.
  expect(results.readlineClass, detail).toEqual({
    keptUntilCommit: { before: [], returnsItself: true, after: ['\x1B[3;6H\x1B[1C\x1B[1A\x1B[2K\x1B[1K\x1B[0K\x1B[0J'] },
    rolledBack: { after: [''] },
    autoCommit: { sync: [], later: ['\x1B[8G', '\x1B[2K'] },
    commitResult: 'null',
    refused: {
      notStream: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "stream" argument must be an instance of Writable. Received an instance of Object'
      },
      notWritable: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "stream" argument must be an instance of Writable. Received an instance of Map'
      },
      badClearLine: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "dir" is out of range. It must be >= -1 && <= 1. Received 7' }
    }
  })
  expect(results.functions, detail).toEqual({
    written: ['\x1B[4G', '\x1B[5;4H', '\x1B[2D\x1B[1B', '\x1B[3A', '\x1B[1K', '\x1B[2K', '\x1B[0K', '\x1B[0J'],
    returned: [true, true, true, true, true, true, true, true],
    callbackRuns: 1
  })
  // The sequences written are Node's, chunk by chunk: a character typed at the end is written as it is, an edit redraws the line, and Enter writes `\r\n`.
  expect(results.terminal, detail).toEqual({
    initial: { rawModes: [true], written: [], terminal: true, columns: 40 },
    typed: { line: 'abc', cursor: 3 },
    afterLeft: { line: 'abc', cursor: 2 },
    afterInsert: { line: 'abXc', cursor: 3 },
    afterEnter: { lines: ['abXc'], line: '', history: ['abXc'] },
    afterUp: { line: 'abXc', cursor: 4 },
    afterEnterAgain: { lines: ['abXc', 'abXc'], history: ['abXc'] },
    afterBackspaceAndHome: { line: 'hell', cursor: 0 },
    afterControlU: { line: '', cursor: 0 },
    written: [
      '\x1B[1G', '\x1B[0J', '> ', '\x1B[3G', 'a', 'b',
      'c', '\x1B[1D', '\x1B[1G', '\x1B[0J', '> abXc', '\x1B[6G',
      '\x1B[1C', '\r\n', '\x1B[1G', '\x1B[0J', '> ', '\x1B[3G',
      '\x1B[1G', '\x1B[0J', '> abXc', '\x1B[7G', '\r\n', '\x1B[1G',
      '\x1B[0J', '> ', '\x1B[3G', 'h', 'e', 'l',
      'l', 'o', '\x1B[1G', '\x1B[0J', '> hell', '\x1B[7G',
      '\x1B[4D', '\x1B[1G', '\x1B[0J', '> hell', '\x1B[3G', '\x1B[4C',
      '\x1B[1G', '\x1B[0J', '> ', '\x1B[3G'
    ],
    closed: { rawModes: [true, false], closeEvents: 1 }
  })
  expect(results.keypress, detail).toEqual({
    events: [
      { str: 'a', sequence: 'a', name: 'a', ctrl: false, meta: false, shift: false },
      { str: 'B', sequence: 'B', name: 'b', ctrl: false, meta: false, shift: true },
      { sequence: '\x1B[A', name: 'up', ctrl: false, meta: false, shift: false, code: '[A' },
      { sequence: '\x1B[1;5C', name: 'right', ctrl: true, meta: false, shift: false, code: '[C' },
      { str: '\x03', sequence: '\x03', name: 'c', ctrl: true, meta: false, shift: false },
      { str: '\r', sequence: '\r', name: 'return', ctrl: false, meta: false, shift: false },
      { str: '\t', sequence: '\t', name: 'tab', ctrl: false, meta: false, shift: false },
      { str: '\x7F', sequence: '\x7F', name: 'backspace', ctrl: false, meta: false, shift: false },
      { str: 'é', sequence: 'é', ctrl: false, meta: false, shift: false },
      { sequence: '\x1Bx', name: 'x', ctrl: false, meta: true, shift: false },
      { sequence: '\x1B[3~', name: 'delete', ctrl: false, meta: false, shift: false, code: '[3~' },
      { sequence: '\x1BOP', name: 'f1', ctrl: false, meta: false, shift: false, code: 'OP' },
      { sequence: '\x1B[Z', name: 'tab', ctrl: false, meta: false, shift: true, code: '[Z' },
      { str: ' ', sequence: ' ', name: 'space', ctrl: false, meta: false, shift: false }
    ]
  })
})

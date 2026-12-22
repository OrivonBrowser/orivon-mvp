// Bundled against the shim by ./e2e-node-missing-modules.test.ts into the fixture app's page script: what a program counts on from
// `node:test`. A `describe` with its four hooks, two `it`s (one of them failing), a skipped and a todo one; a `test` with subtests
// and a diagnostic; and `mock.fn` and `mock.method`, whose calls a test counts. The run is the page's own: the `spec` reporter
// writes to `process.stdout`, which this file holds for the length of the run and reads line by line, each with the time it took
// and the frames of the stack taken out (a clock value and a path are never pinned). Each step returns its own error rather than
// throwing, so a red test names the call that failed. Run under Node 24 itself this file gives the same answers to every case but
// the ones the spec marks Orivon's.

import assert from 'assert'
import nodeTest, { after, afterEach, before, beforeEach, describe, it, test } from 'node:test'
import process from 'process'
import { publish } from './missing-modules-support.js'

// `mock` is read off the module's default export: in Orivon a named import of it does not bundle.
const { mock } = nodeTest

export interface NodeTestResults {
  /** What the tests did, in the order they did it. */
  readonly order: string[]
  /** What `mock.fn` and `mock.method` recorded while a test used them: `undefined` if the test that records them never ran. */
  readonly mocks: {
    fn: { callCount: number, calls: unknown[][], results: unknown[], returned: number[] }
    method: { callCount: number, argumentsOfTheFirst: unknown[], afterRestore: string, callCountAfterRestore: number }
    context: number
    implementation: { once: number[], after: number }
  } | undefined
  /** The `spec` reporter's output, a line each, with durations and stack frames taken out. */
  readonly spec: string[]
  readonly error?: string
}

const hold = (): { written: () => string, finished: Promise<void>, release: () => void } => {
  let finish: () => void = () => undefined
  const finished = new Promise<void>((resolve) => { finish = resolve })
  const original = process.stdout.write
  let seen = ''
  process.stdout.write = function (chunk: unknown): boolean {
    seen += String(chunk)
    // The failing tests are listed after the summary, and the last of them ends with the closing brace of its error's properties.
    if (/failing tests:[\s\S]*\n {2}\}\n$/.test(seen)) finish()
    return true
  } as typeof process.stdout.write
  return { written: () => seen, finished, release: () => { process.stdout.write = original } }
}

/** A line as every run gives it: with no duration and no frame of a stack, and no place where a test was declared. */
function plain (line: string): string | undefined {
  // The last frame of a stack carries the `{` that opens the error's own properties.
  if (/^\s+at /.test(line)) return line.endsWith(' {') ? '    <the frames of the stack> {' : undefined
  if (line.startsWith('test at ')) return 'test at <where the test was declared>'
  return line.replace(/ \(\d+(\.\d+)?ms\)/, '').replace(/^(ℹ duration_ms) .*/, '$1')
}

async function run (): Promise<NodeTestResults> {
  const order: string[] = []
  const mocks: { current: NodeTestResults['mocks'] } = { current: undefined }
  const output = hold()

  describe('suite with hooks', () => {
    before(() => { order.push('before') })
    after(() => { order.push('after') })
    beforeEach(() => { order.push('beforeEach') })
    afterEach(() => { order.push('afterEach') })
    it('passes', () => { order.push('passes'); assert.strictEqual(1 + 1, 2) })
    it('fails', () => { order.push('fails'); assert.strictEqual(1, 2) })
    it.skip('is skipped', () => { order.push('skipped ran') })
    it.todo('is a todo')
  })

  test('with subtests', async (t) => {
    order.push('subtests')
    await t.test('first subtest', () => { order.push('first') })
    await t.test('second subtest', async (inner) => {
      order.push('second')
      inner.diagnostic('a note from the second')
      assert.deepStrictEqual(inner.name, 'second subtest')
    })
    t.diagnostic('a note from the parent')
  })

  describe('mocks', () => {
    it('counts calls', (t) => {
      order.push('counts calls')
      const add = mock.fn((a: number, b: number) => a + b)
      const returned = [add(1, 2), add(3, 4)]
      const greeter = { greet: (name: string) => `hello ${name}` }
      const method = mock.method(greeter, 'greet')
      greeter.greet('Ada')
      const callCount = method.mock.callCount()
      const argumentsOfTheFirst = method.mock.calls[0]?.arguments ?? []
      method.mock.restore()
      const afterRestore = greeter.greet('Bob')
      const inContext = t.mock.fn(() => 'from the context')
      inContext()
      inContext()
      const sequence = mock.fn(() => 0)
      sequence.mock.mockImplementationOnce(() => 1, 0)
      sequence.mock.mockImplementationOnce(() => 2, 1)
      const once = [sequence(), sequence()]
      mocks.current = {
        fn: { callCount: add.mock.callCount(), calls: add.mock.calls.map((call) => call.arguments), results: add.mock.calls.map((call) => call.result), returned },
        method: { callCount, argumentsOfTheFirst, afterRestore, callCountAfterRestore: method.mock.callCount() },
        context: inContext.mock.callCount(),
        implementation: { once, after: sequence() }
      }
      assert.strictEqual(add.mock.callCount(), 2)
    })
  })

  await output.finished
  await new Promise((resolve) => { setTimeout(resolve, 1) })
  output.release()
  return { order, mocks: mocks.current, spec: output.written().split('\n').map(plain).filter((line): line is string => line !== undefined) }
}

publish<NodeTestResults>(run)

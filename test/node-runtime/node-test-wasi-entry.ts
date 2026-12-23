// Bundled against the shim by ./e2e-node-processes.test.ts into the fixture app's page script: an app's own `node:test`
// run, whose report the spec reads off the console, and WASI programs run with `node:wasi`.

import { equal } from 'node:assert/strict'
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, describe, it, test } from 'node:test'
import { WASI } from 'node:wasi'

async function tests (): Promise<unknown> {
  const order: string[] = []
  const suite = describe('sums', () => {
    before(() => { order.push('before') })
    after(() => { order.push('after') })
    beforeEach((t) => { order.push(`beforeEach ${t.name}`) })
    afterEach((t) => { order.push(`afterEach ${t.name}`) })
    it('adds', (t) => {
      order.push(`body ${t.name}`)
      equal(1 + 1, 2)
    })
    it('waits', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      order.push('body waits')
    })
    it.skip('is skipped', () => { order.push('a skipped body ran') })
    it.todo('is to do', () => {
      order.push('body to do')
      throw new Error('a to-do may fail')
    })
    it('fails', () => { equal(1, 2, 'one is not two') })
  })
  await suite
  await test('has a subtest and a plan', async (t) => {
    t.plan(2)
    await t.test('the subtest', () => { order.push('body subtest') })
    ;(t.assert.ok as (value: unknown) => void)(true)
  })
  await test('records calls of a mock', (t) => {
    const double = t.mock.fn((value: number) => value * 2)
    order.push(`mock ${double(4)} ${double.mock.callCount()} ${JSON.stringify(double.mock.calls[0]?.arguments)}`)
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let fired = false
    setTimeout(() => { fired = true }, 60_000)
    t.mock.timers.tick(59_999)
    const early = fired
    t.mock.timers.tick(1)
    order.push(`timer ${String(early)} ${String(fired)}`)
  })
  await test('runs out of time', { timeout: 30 }, async () => { await new Promise((resolve) => setTimeout(resolve, 500)) })
  return { order }
}

const thrownBy = (run: () => unknown): unknown => {
  try {
    return { returned: typeof run() }
  } catch (error) {
    const thrown = error as Error & { code?: string }
    return { name: thrown.name, code: thrown.code ?? null }
  }
}

async function program (name: string): Promise<WebAssembly.Module> {
  return await WebAssembly.compile(await (await fetch(`/${name}.wasm`)).arrayBuffer())
}

async function wasi (): Promise<unknown> {
  mkdirSync('wasi-data', { recursive: true })
  writeFileSync('wasi-input.txt', 'read from standard input')

  const make = (options: Record<string, unknown> = {}): WASI => new WASI({ version: 'preview1', args: ['program'], env: { GREETING: 'hi' }, preopens: { '/data': 'wasi-data' }, ...options })
  const start = async (name: string, options: Record<string, unknown> = {}): Promise<{ wasi: WASI, instance: WebAssembly.Instance, returned: unknown }> => {
    const host = make(options)
    const instance = await WebAssembly.instantiate(await program(name), host.getImportObject() as WebAssembly.Imports)
    return { wasi: host, instance, returned: host.start(instance) }
  }

  const written = await start('writes-file')
  const again = thrownBy(() => written.wasi.start(written.instance))

  const input = openSync('wasi-input.txt', 'r')
  const output = openSync('wasi-output.txt', 'w')
  const errors = openSync('wasi-errors.txt', 'w')
  const echoed = await start('echo', { stdin: input, stdout: output })
  const failed = await start('failing', { stderr: errors })
  closeSync(input)
  closeSync(output)
  closeSync(errors)

  const trapped = await start('trapping').then(() => 'ran', (error: unknown) => ({ name: (error as Error).name, trap: error instanceof WebAssembly.RuntimeError }))

  return {
    imports: Object.keys(make().getImportObject() as object),
    exit: { returned: written.returned, file: readFileSync('wasi-data/out.txt', 'utf8') },
    again,
    echoed: { returned: echoed.returned, file: readFileSync('wasi-output.txt', 'utf8') },
    failed: { returned: failed.returned, file: readFileSync('wasi-errors.txt', 'utf8') },
    trapped,
    noVersion: thrownBy(() => new WASI({} as never)),
    badVersion: thrownBy(() => new WASI({ version: 'preview9' } as never))
  }
}

const exitCode = async (): Promise<unknown> => ({ exitCode: process.exitCode ?? null })

const steps: Record<string, () => Promise<unknown>> = { tests, wasi, exitCode }

;(globalThis as unknown as { nodeTestWasiE2e: { run: (step: string) => Promise<unknown> } }).nodeTestWasiE2e = {
  run: async (step) => { try { return await steps[step]!() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}

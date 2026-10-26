// A third party's WebAssembly decoder runs in the decoder host's utility process, never in the main process: a
// decoder that loops forever is terminated at the 250 ms deadline, the host stays up, and the next decode answers
// within a second. Needs `npm run build` (the host is out/main/decoder-host.js).
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../support/e2e-helpers.js'
import { goodDecoder, loopingDecoder } from '../../src/main/standards/decoder-host/tests/wasm-fixtures.js'
import type { ElectronApplication } from 'playwright'

interface Reply { readonly type: string, readonly id?: number, readonly ok?: boolean, readonly reason?: string, readonly lines?: string[] }

describe('the decoder host', () => {
  let app: ElectronApplication | undefined

  beforeAll(async () => {
    app = await launchElectron({ chrome: false })
  })

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('terminates a looping decoder at its deadline and answers the next decode within a second', async () => {
    const host = resolve('out/main/decoder-host.js')
    expect(existsSync(host), 'run `npm run build` first').toBe(true)
    const run = await app?.evaluate(async ({ utilityProcess }, arg) => {
      const child = utilityProcess.fork(arg.host, [], { serviceName: 'decoder host spike', stdio: 'ignore' })
      const replies: Array<Reply & { at: number }> = []
      child.on('message', (message: Reply) => { replies.push({ ...message, at: Date.now() }) })
      const wait = async (predicate: () => boolean): Promise<void> => {
        const started = Date.now()
        while (!predicate() && Date.now() - started < 10_000) await new Promise((done) => setTimeout(done, 10))
      }
      child.postMessage({ type: 'start', config: {} })
      await wait(() => replies.some((reply) => reply.type === 'ready'))
      const payload = Uint8Array.from([1])
      const sentLoop = Date.now()
      child.postMessage({ type: 'decode', id: 1, module: Uint8Array.from(arg.looping), export: 'decode', payload })
      await wait(() => replies.some((reply) => reply.id === 1))
      const sentGood = Date.now()
      child.postMessage({ type: 'decode', id: 2, module: Uint8Array.from(arg.good), export: 'decode', payload })
      await wait(() => replies.some((reply) => reply.id === 2))
      child.kill()
      const loop = replies.find((reply) => reply.id === 1)
      const good = replies.find((reply) => reply.id === 2)
      return { loop, good, loopMs: (loop?.at ?? 0) - sentLoop, goodMs: (good?.at ?? 0) - sentGood }
    }, { host, looping: [...loopingDecoder()], good: [...goodDecoder()] })
    console.log(`[decoder host] ${JSON.stringify(run)}`)
    expect(run?.loop).toMatchObject({ ok: false, reason: 'timeout' })
    expect(run?.loopMs).toBeGreaterThanOrEqual(240)
    expect(run?.loopMs).toBeLessThan(1_500)
    expect(run?.good).toMatchObject({ ok: true, lines: ['Keep 1.2 kB'] })
    expect(run?.goodMs).toBeLessThan(1_000)
  }, 60_000)
})

// A file call that takes long is waited for, and one the browser does not have is told of when the page asks (../file-calls-held.ts).
import { describe, expect, it } from 'vitest'
import { NO_BUDGET } from '../../../main/channels.js'
import { handleControlRequest } from '../ipc.js'
import { APP, frameFor, stubBroker } from './ipc.test-helpers.js'

describe('the sign of life of file calls', () => {
  it('names the calls that never came or were answered, and not one that is under way, another frame\'s included', async () => {
    let answer: (value: Uint8Array) => void = () => {}
    const broker = stubBroker([])
    Object.assign(broker.fs, { readFile: async () => await new Promise<Uint8Array>((resolve) => { answer = resolve }) })
    const frame = frameFor(APP)
    const ask = async (from = frame): Promise<unknown> => await handleControlRequest(broker, from, { id: 'q', method: 'fs.alive', payload: { requestIds: ['r1', 'r2'] }, timeoutMs: 1000 })
    const running = handleControlRequest(broker, frame, { id: 'r1', method: 'fs.readFile', payload: { path: 'slow' }, timeoutMs: NO_BUDGET })
    expect(await ask()).toMatchObject({ ok: true, result: ['r2'] })
    expect(await ask(frameFor(APP))).toMatchObject({ ok: true, result: ['r1', 'r2'] })
    answer(new Uint8Array(1))
    expect(await running).toMatchObject({ ok: true })
    expect(await ask()).toMatchObject({ ok: true, result: ['r1', 'r2'] })
  })

  it('refuses a question of another shape', async () => {
    for (const payload of [undefined, {}, { requestIds: 'r1' }, { requestIds: [1] }]) {
      expect(await handleControlRequest(stubBroker([]), frameFor(APP), { id: 'q', method: 'fs.alive', payload, timeoutMs: 1000 })).toMatchObject({ ok: false, code: 'invalid' })
    }
  })
})

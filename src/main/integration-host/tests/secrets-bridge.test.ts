// The secrets door of one integration (../secrets-bridge.ts): every case is a way a document could be answered for a principal that is not its
// own, a frame that is not the host's, or a call that is not one of the three.
import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createControlLimiter } from '../../../broker/transport/control-limiter.js'
import type { ControlEvent, PortDeliveryFrame } from '../../../broker/transport/relay/port-transport.js'
import { createHostSecrets, secretsDoor } from '../secrets-bridge.js'

const ACCOUNT = integrationPrincipal('https://wallet.example', 'account') ?? ''
const OTHER = integrationPrincipal('https://wallet.example', 'resolver') ?? ''
const BYTES = new Uint8Array([1, 2, 3])

const frame = (): PortDeliveryFrame => ({ postMessage: vi.fn() }) as unknown as PortDeliveryFrame
const eventFrom = (senderFrame: PortDeliveryFrame | null): ControlEvent => ({ senderFrame, sender: {} }) as unknown as ControlEvent
const request = (method: string, payload?: unknown, id = 'r1'): unknown => ({ id, method, payload, timeoutMs: 5_000 })

function setup (options: { principal?: string, broker?: boolean } = {}) {
  const running = { on: true }
  const calls: Array<[string, string, unknown]> = []
  const secrets = {
    available: async (origin: string) => { calls.push(['available', origin, undefined]); return true },
    encrypt: async (origin: string, plaintext: Uint8Array) => { calls.push(['encrypt', origin, plaintext]); return Uint8Array.from([9, ...plaintext]) },
    decrypt: async (origin: string, ciphertext: Uint8Array) => { calls.push(['decrypt', origin, ciphertext]); throw Object.assign(new Error('not a secret of this origin'), { code: 'invalid' }) }
  }
  const main = frame()
  const state = { main: main as PortDeliveryFrame | null }
  const door = secretsDoor(options.principal ?? ACCOUNT, () => (options.broker === false ? undefined : { secrets }), createControlLimiter(() => 0), () => running.on)
  const host = createHostSecrets({ mainFrame: () => state.main, door })
  return { host, calls, main, state, running }
}

describe('a host\'s secrets', () => {
  it('answers the three calls for the principal the door was made with, whatever the request carries', async () => {
    const { host, calls, main } = setup()
    expect(await host.handle(eventFrom(main), request('secrets.available'))).toEqual({ id: 'r1', ok: true, result: true })
    expect(await host.handle(eventFrom(main), request('secrets.encrypt', { plaintext: BYTES, principal: OTHER, origin: 'https://site.example' }))).toEqual({ id: 'r1', ok: true, result: Uint8Array.from([9, 1, 2, 3]) })
    const opened = await host.handle(eventFrom(main), request('secrets.decrypt', { ciphertext: BYTES, principal: OTHER }))
    expect(opened).toMatchObject({ ok: false, code: 'invalid' })
    expect(calls.map(([, principal]) => principal)).toEqual([ACCOUNT, ACCOUNT, ACCOUNT])
  })

  it('answers a frame that is not the host\'s main frame nothing, and reads no broker for it', async () => {
    const { host, calls, state } = setup()
    for (const sender of [frame(), null]) {
      expect(await host.handle(eventFrom(sender), request('secrets.encrypt', { plaintext: BYTES }))).toMatchObject({ ok: false, code: 'denied' })
    }
    state.main = null
    expect(await host.handle(eventFrom(frame()), request('secrets.available'))).toMatchObject({ ok: false, code: 'denied' })
    expect(calls).toEqual([])
  })

  it('answers a call that is not one of the three, and a request that is no envelope, as invalid', async () => {
    const { host, calls, main } = setup()
    for (const method of ['secrets.nothing', 'net.connect', 'id.sign', 'secrets', '']) {
      expect(await host.handle(eventFrom(main), request(method, {}))).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(await host.handle(eventFrom(main), 'secrets.available')).toMatchObject({ ok: false, code: 'invalid' })
    expect(await host.handle(eventFrom(main), { id: 'r2', method: 'secrets.available' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(calls).toEqual([])
  })

  it('refuses bytes that are not bytes before the broker (the size limit is the broker\'s, in the secrets capability)', async () => {
    const { host, calls, main } = setup()
    for (const payload of [undefined, {}, { plaintext: 'text' }, { plaintext: [1, 2] }]) {
      expect(await host.handle(eventFrom(main), request('secrets.encrypt', payload)), JSON.stringify(payload)?.slice(0, 40)).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(await host.handle(eventFrom(main), request('secrets.decrypt', { plaintext: BYTES }))).toMatchObject({ ok: false, code: 'invalid' })
    expect(calls).toEqual([])
  })

  it('counts a call against the principal\'s control budget and refuses past it as a limit', async () => {
    const { host, main } = setup()
    const answers = await Promise.all(Array.from({ length: 400 }, async (_, at) => await host.handle(eventFrom(main), request('secrets.available', undefined, `r${String(at)}`))))
    expect(answers.some((answer) => !answer.ok && answer.code === 'limit')).toBe(true)
  })

  it('is two principals\' doors apart: each asks the broker for its own and no other', async () => {
    const first = setup({ principal: ACCOUNT })
    const second = setup({ principal: OTHER })
    await first.host.handle(eventFrom(first.main), request('secrets.available'))
    await second.host.handle(eventFrom(second.main), request('secrets.available'))
    expect(first.calls.map(([, principal]) => principal)).toEqual([ACCOUNT])
    expect(second.calls.map(([, principal]) => principal)).toEqual([OTHER])
  })

  it('fails as internal while the broker is not published, and says no more', async () => {
    const { host, main } = setup({ broker: false })
    expect(await host.handle(eventFrom(main), request('secrets.available'))).toMatchObject({ ok: false, code: 'internal' })
  })

  // The grants the broker holds for the principal stay while its row is off, so the row is what keeps a switched-off integration from opening a secret.
  it('opens nothing for an integration that is off, the broker is never asked, and it answers again once the row is back on', async () => {
    const { host, calls, main, running } = setup()
    running.on = false
    for (const [method, payload] of [['secrets.available', undefined], ['secrets.encrypt', { plaintext: BYTES }], ['secrets.decrypt', { ciphertext: BYTES }]] as const) {
      expect(await host.handle(eventFrom(main), request(method, payload)), method).toMatchObject({ ok: false, code: 'denied', message: 'this integration is off' })
    }
    expect(calls).toEqual([])

    running.on = true
    expect(await host.handle(eventFrom(main), request('secrets.available'))).toMatchObject({ ok: true, result: true })
  })

  it('reads the row at every call, so a call after the switch-off is refused though the door was made while it was on', async () => {
    const { host, main, running } = setup()
    expect(await host.handle(eventFrom(main), request('secrets.available'))).toMatchObject({ ok: true })
    running.on = false
    expect(await host.handle(eventFrom(main), request('secrets.available', undefined, 'r2'))).toMatchObject({ ok: false, code: 'denied' })
  })
})

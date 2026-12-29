import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { frameFor, stubBroker } from '../../../broker/transport/tests/ipc.test-helpers.js'
import { createHostNet } from '../net-bridge.js'
import { refusedRouter, routerForHost } from '../install-check-net.js'

const PRINCIPAL = 'integration:https://site.example#node'

const request = (method: string, payload: unknown, id = 'r1'): unknown => ({ id, method, payload, timeoutMs: 5_000 })

/** A host over a router that records what it was asked and answers `mapped`. */
function rig () {
  const asked: string[] = []
  const event = frameFor('https://site.example')
  const running = { on: true }
  const net = createHostNet({
    principal: PRINCIPAL,
    runs: () => running.on,
    mainFrame: () => event.senderFrame,
    net: stubBroker([], {}).net,
    router: {
      open: async (port) => { asked.push(`open ${String(port)}`); return { state: 'mapped', port } },
      close: async (port) => { asked.push(`close ${String(port)}`) },
      closeAll: async () => { asked.push('closeAll') }
    },
    createPortPair: () => { throw new Error('no socket is opened here') }
  })
  return { asked, event, net, running }
}

describe('a host that asks its router for a port', () => {
  it('has its ask answered by the router service and told the router\'s word', async () => {
    const { asked, event, net } = rig()
    expect(await net.handle(event, request('router.open', { port: 50_000 }))).toEqual({ id: 'r1', ok: true, result: { state: 'mapped', port: 50_000 } })
    expect(await net.handle(event, request('router.close', { port: 50_000 }, 'r2'))).toMatchObject({ id: 'r2', ok: true })
    expect(asked).toEqual(['open 50000', 'close 50000'])
  })

  it('is refused a port that is no whole number from 1024 to 65535, without the service being asked', async () => {
    const { asked, event, net } = rig()
    for (const port of [80, 70_000, 1.5, '50000', undefined]) expect(await net.handle(event, request('router.open', { port }))).toMatchObject({ ok: false, code: 'invalid' })
    expect(await net.handle(event, request('router.open', null))).toMatchObject({ ok: false, code: 'invalid' })
    expect(asked).toEqual([])
  })

  it('is told denied while its integration is off, and may still let a port go', async () => {
    const { asked, event, net, running } = rig()
    running.on = false
    expect(await net.handle(event, request('router.open', { port: 50_000 }))).toMatchObject({ ok: false, code: 'denied' })
    expect(await net.handle(event, request('router.close', { port: 50_000 }, 'r2'))).toMatchObject({ ok: true })
    expect(asked).toEqual(['close 50000'])
  })

  it('is told what the service refuses, in the service\'s code', async () => {
    const event = frameFor('https://site.example')
    const net = createHostNet({
      principal: PRINCIPAL,
      runs: () => true,
      mainFrame: () => event.senderFrame,
      net: stubBroker([], {}).net,
      router: { open: async () => { throw fail('denied', 'no router port was authorised') }, close: async () => {}, closeAll: async () => {} },
      createPortPair: () => { throw new Error('unused') }
    })
    expect(await net.handle(event, request('router.open', { port: 50_000 }))).toMatchObject({ ok: false, code: 'denied' })
  })

  it('is answered from its own main frame only', async () => {
    const { asked, net } = rig()
    expect(await net.handle(frameFor('https://site.example'), request('router.open', { port: 50_000 }))).toMatchObject({ ok: false, code: 'denied' })
    expect(asked).toEqual([])
  })

  it('has every port let go when the host ends', async () => {
    const { asked, net } = rig()
    await net.close()
    expect(asked).toEqual(['closeAll'])
  })

  it('is refused every ask when the host was given no router', async () => {
    const event = frameFor('https://site.example')
    const net = createHostNet({ principal: PRINCIPAL, runs: () => true, mainFrame: () => event.senderFrame, net: stubBroker([], {}).net, createPortPair: () => { throw new Error('unused') } })
    expect(await net.handle(event, request('router.open', { port: 50_000 }))).toMatchObject({ ok: false, code: 'denied' })
  })
})

describe('a host an install is testing', () => {
  it('is given a router that refuses every port, and the live one for any other host', async () => {
    expect(routerForHost('install-check', () => { throw new Error('the live router is never made for a test host') })).toBe(refusedRouter)
    await expect(refusedRouter.open(50_000)).rejects.toMatchObject({ code: 'denied' })
    const live = { open: async () => ({ state: 'off' as const }), close: async () => {}, closeAll: async () => {} }
    expect(routerForHost('installed', () => live)).toBe(live)
  })
})

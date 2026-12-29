// The question T20 puts to the system's proxy about an app's third-party reach, for a host on the integration path: not about its name, which a
// script of the system could resolve, but at the dial, about the address the chain gave (`main/route/integration-fronts.ts`). Every other granted
// host is asked about as before.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { Grant } from '../../../contracts/index.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { setReachIntegration, setReachRoute } from '../reach-route.js'
import { reachOnlyHandlerFor } from '../serve.js'

const OPENER = 'https://opener.example'

function brokerWith (patterns: readonly string[], bypasses: (host: string) => boolean): { broker: Broker, asked: string[] } {
  const asked: string[] = []
  const grant: Grant = { id: 'g1', origin: OPENER, capability: 'https.connect', patterns, grantedAt: 0 }
  const broker = {
    app: {
      grants: vi.fn(async () => [grant]),
      socketAllowanceSync: () => 4,
      reachBypassesProxy: async (_origin: string, host: string) => { asked.push(host); return bypasses(host) }
    }
  } as unknown as Broker
  return { broker, asked }
}

afterEach(() => {
  setReachRoute(() => undefined)
  setReachIntegration(undefined)
  NAME_ROUTER.setGroups([])
})

describe('an app\'s reach to a port of this computer', () => {
  it('is refused where the port is held against that app, and is asked about for the app that asks', async () => {
    const held: Array<[number, string | undefined]> = []
    const { broker } = brokerWith(['localhost:9'], () => false)
    broker.app.ownsLoopbackPort = (port: number, caller?: string) => { held.push([port, caller]); return true }
    const opened: string[] = []
    setReachRoute(() => ({ provider: { connect: async (host) => { opened.push(host); throw new Error('unused') } } }))
    expect((await reachOnlyHandlerFor(broker, OPENER)(new Request('https://localhost:9/'))).status).toBe(404)
    expect(held).toEqual([[9, OPENER]])
    expect(opened).toEqual([])
  })
})

describe('an app\'s reach to a host on the integration path', () => {
  it('is not put to the system\'s proxy by name, and goes to the way main opens such a host, which asks about what it dials', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const opened: string[] = []
    setReachIntegration({ through: () => ({ connect: async (host, port) => { opened.push(`${host}:${String(port)}`); throw new Error('the opener refused') } }) })
    const { broker, asked } = brokerWith(['shop.orv:443'], () => true)

    await reachOnlyHandlerFor(broker, OPENER)(new Request('https://shop.orv/'))

    expect(asked).toEqual([])
    expect(opened).toEqual(['shop.orv:443'])
  })

  it('is asked about as before for a host on the engine path, and refused while a proxy applies to it', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const opened: string[] = []
    setReachIntegration({ through: () => ({ connect: async (host) => { opened.push(host); throw new Error('unused') } }) })
    const { broker, asked } = brokerWith(['shop.example:443'], () => true)

    const response = await reachOnlyHandlerFor(broker, OPENER)(new Request('https://shop.example/'))

    expect(response.status).toBe(404)
    expect(asked).toEqual(['shop.example'])
    expect(opened).toEqual([])
  })
})

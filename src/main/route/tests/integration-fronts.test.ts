// The fronts assembled for the route subsystem: the name front listens once started and is answered for its own port, the three fronts
// show up in a report with counts of their own, and the verifier's port is the one asked for https and none for plain http.

import { Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { setNameFrontsReader } from '../../diagnostics/name-router-hook.js'
import { setNameOutcomeAsker } from '../../verifier/name-outcome-asker.js'
import { frontReadings } from '../integration-counts.js'
import { createIntegrationFronts } from '../integration-fronts.js'
import type { IntegrationFronts } from '../integration-fronts.js'

const made: IntegrationFronts[] = []
afterEach(async () => {
  for (const fronts of made.splice(0)) await fronts.dispose()
  setNameOutcomeAsker(undefined)
  setNameFrontsReader(() => [])
  NAME_ROUTER.setGroups([])
})

function build (extra: Partial<Parameters<typeof createIntegrationFronts>[0]> = {}): IntegrationFronts {
  const fronts = createIntegrationFronts({ systemAnswer: async () => 'DIRECT', lookupDirect: async () => [], verifierPort: () => 1, ...extra })
  made.push(fronts)
  return fronts
}

describe('the name front of the route subsystem', () => {
  it('answers no challenge before it listens, and its own port alone once it does, until it is disposed', async () => {
    const fronts = build()
    const asked = (port: number) => fronts.nameFrontCredentials({ isProxy: true, host: '127.0.0.1', port })
    expect(fronts.nameFront()).toBeUndefined()
    expect(asked(1)).toBeUndefined()

    await fronts.start()
    const front = fronts.nameFront()
    expect(front?.port).toBeGreaterThan(0)
    expect(asked(front?.port ?? 0)).toEqual({ username: front?.username, password: front?.secret })
    expect(asked((front?.port ?? 0) + 1)).toBeUndefined()
    await fronts.start()
    expect(fronts.nameFront()).toBe(front)

    await fronts.dispose()
    expect(fronts.nameFront()).toBeUndefined()
    expect(asked(front?.port ?? 0)).toBeUndefined()
  })

  it('is told to the report with a count of its own for each front', () => {
    build()
    expect(frontReadings().map(({ label, content, address, engine, refused }) => ({ label, content, address, engine, refused }))).toEqual([
      { label: 'name', content: 0, address: 0, engine: 0, refused: 0 },
      { label: 'tunnel', content: 0, address: 0, engine: 0, refused: 0 },
      { label: 'relay', content: 0, address: 0, engine: 0, refused: 0 },
      { label: 'reach', content: 0, address: 0, engine: 0, refused: 0 }
    ])
  })
})

describe('what the fronts ask and dial', () => {
  it('asks the verifier host\'s answer it was given, and dials the verifier\'s port for https only', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const asked: string[] = []
    const fronts = build({ askOutcome: async (host) => { asked.push(host); return { kind: 'content' } } })
    const open = fronts.relay.open
    const route = { counts: fronts.relay.counts, pace: fronts.relay.pace, dialAddress: async () => { throw new Error('unused') }, dialEngine: async () => { throw new Error('unused') } }
    const signal = new AbortController().signal
    // Port 80 has no listener to dial, so the opener refuses it after asking; port 443 dials 127.0.0.1 on the port given, where nothing listens here.
    await expect(open({ host: 'shop.orv', port: 80, url: 'http://shop.orv/', signal }, route)).rejects.toMatchObject({ status: 403 })
    await expect(open({ host: 'shop.orv', port: 443, url: 'https://shop.orv/', signal }, route)).rejects.toMatchObject({ status: 502 })
    expect(asked).toEqual(['shop.orv', 'shop.orv'])
  })

  it('refuses every question until the verifier host\'s answer is registered, and never guesses', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const fronts = build()
    const route = { counts: fronts.relay.counts, pace: fronts.relay.pace, dialAddress: async () => { throw new Error('unused') }, dialEngine: async () => { throw new Error('unused') } }
    await expect(fronts.relay.open({ host: 'shop.orv', port: 443, url: 'https://shop.orv/', signal: new AbortController().signal }, route)).rejects.toMatchObject({ status: 503 })
  })
})

describe('an app\'s third-party reach to a host on the integration path', () => {
  const signal = new AbortController().signal
  const through = (provider: RouteProvider | undefined, extra: Partial<Parameters<typeof createIntegrationFronts>[0]>) => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    return build(extra).reach.through(() => provider)
  }
  const recording = (calls: string[]): RouteProvider => ({ connect: async (host, port) => { calls.push(`${host}:${String(port)}`); return new Socket() } })

  it('dials an address the chain gave over the app\'s route, by address', async () => {
    const calls: string[] = []
    const route = through(recording(calls), { askOutcome: async () => ({ kind: 'address', addresses: ['93.184.216.34'] }) })
    await route.connect('shop.orv', 443, signal)
    expect(calls).toEqual(['93.184.216.34:443'])
  })

  it('hands a name of the engine to the app\'s route as a name, and looks nothing up here', async () => {
    const calls: string[] = []
    const looked: string[] = []
    const route = through(recording(calls), { askOutcome: async () => ({ kind: 'engine' }), lookupDirect: async (host) => { looked.push(host); return [] } })
    await route.connect('shop.orv', 443, signal)
    expect({ calls, looked }).toEqual({ calls: ['shop.orv:443'], looked: [] })
  })

  it('judges the addresses this computer\'s resolver gives for an app with no route, and dials none that is on this computer or its network', async () => {
    const looked: string[] = []
    const route = through(undefined, { askOutcome: async () => ({ kind: 'engine' }), lookupDirect: async (host) => { looked.push(host); return ['127.0.0.1', '10.0.0.5', '192.168.0.1'] } })
    await expect(route.connect('shop.orv', 443, signal)).rejects.toThrow()
    expect(looked).toEqual(['shop.orv'])
  })

  it('does not carry content: the verifier\'s certificate is none this dial trusts', async () => {
    const calls: string[] = []
    const route = through(recording(calls), { askOutcome: async () => ({ kind: 'content' }) })
    await expect(route.connect('shop.orv', 443, signal)).rejects.toMatchObject({ status: 403 })
    expect(calls).toEqual([])
  })

  it('refuses a port that is neither 443 nor 80 and a name that is not on the path, asking the chain nothing', async () => {
    const asked: string[] = []
    const route = through(recording([]), { askOutcome: async (host) => { asked.push(host); return { kind: 'engine' } } })
    await expect(route.connect('shop.orv', 8443, signal)).rejects.toMatchObject({ status: 403 })
    await expect(route.connect('example.com', 443, signal)).rejects.toMatchObject({ status: 403 })
    expect(asked).toEqual([])
  })
})

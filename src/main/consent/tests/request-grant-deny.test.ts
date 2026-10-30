import { describe, expect, it, vi } from 'vitest'
import { addDeclinedCapability, clearDeclinedCapability, requestGrant } from '../request-grant.js'
import type { PendingGrantRequests } from '../request-grant.js'
import { APP } from '../../../broker/transport/tests/ipc.test-helpers.js'
import { createBroker } from '../../../broker/index.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import { turnOffCapability, turnOnCapability } from '../../permissions/site-switches.js'
import { baseDeps, manifestWith } from '../../../broker/tests/index.test-helpers.js'

// A pressed Deny is a refusal like the one the key's switch records: it goes into the declined-consent record, so a page
// that loops on requestGrant meets a closed door instead of a panel redrawn after every answer.
describe('requestGrant: a pressed Deny is remembered', () => {
  const MANIFEST = manifestWith({ net: { tcp: { connect: ['api.example.com:443'] } }, fs: { quotaBytes: 1024 } })

  async function brokerWithApp (): Promise<Broker> {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, MANIFEST)
    return broker
  }

  it('a second request after a pressed Deny opens no question and grants nothing', async () => {
    const broker = await brokerWithApp()
    const consent = vi.fn(async () => 'denied' as const)

    expect(await requestGrant(broker, consent, APP, { capability: 'tcp.connect' })).toBe(false)
    for (let i = 0; i < 5; i++) {
      // eslint-disable-next-line no-await-in-loop
      expect(await requestGrant(broker, consent, APP, { capability: 'tcp.connect' })).toBe(false)
    }

    expect(consent).toHaveBeenCalledTimes(1)
    expect(await broker.app.grants(APP)).toHaveLength(0)
    expect(await broker.declinedCapabilitiesFor(APP)).toEqual(['tcp.connect'])
  })

  it('a refusal that was not a pressed Deny (Escape, a withdrawn question) records nothing: the next ask reaches the person', async () => {
    const broker = await brokerWithApp()
    const consent = vi.fn(async () => false)

    await requestGrant(broker, consent, APP, { capability: 'tcp.connect' })
    await requestGrant(broker, consent, APP, { capability: 'tcp.connect' })

    expect(consent).toHaveBeenCalledTimes(2)
    expect(await broker.declinedCapabilitiesFor(APP)).toBeUndefined()
  })

  it('refuses only the capability that was denied: another one is still asked, and an earlier refusal stays', async () => {
    const broker = await brokerWithApp()
    await broker.recordDeclinedConsent(APP, ['fs'])
    const consent = vi.fn(async (_origin: string, capability: string) => capability === 'tcp.connect' ? 'denied' as const : true)

    await requestGrant(broker, consent, APP, { capability: 'tcp.connect' })

    expect(await broker.declinedCapabilitiesFor(APP)).toEqual(['fs', 'tcp.connect'])
    expect(await requestGrant(broker, consent, APP, { capability: 'tcp.connect' })).toBe(false)
    expect(consent).toHaveBeenCalledTimes(1)
  })

  it('a Deny pressed as the page left records nothing', async () => {
    const broker = await brokerWithApp()
    const consent = vi.fn(async () => 'denied' as const)
    const gone = { window: () => undefined, stillOn: () => false }

    await requestGrant(broker, consent, APP, { capability: 'tcp.connect' }, undefined, gone)

    expect(await broker.declinedCapabilitiesFor(APP)).toBeUndefined()
  })

  it('the person can still allow it from the site\'s permissions: that retires the Deny, and the page may ask again', async () => {
    const broker = await brokerWithApp()
    const consent = vi.fn(async () => 'denied' as const)
    await requestGrant(broker, consent, APP, { capability: 'tcp.connect' })

    await clearDeclinedCapability(broker, APP, 'tcp.connect')
    await requestGrant(broker, consent, APP, { capability: 'tcp.connect' })

    expect(consent).toHaveBeenCalledTimes(2)
  })

  it('an Allow after a retired Deny grants, as for any ask', async () => {
    const broker = await brokerWithApp()
    await addDeclinedCapability(broker, APP, 'tcp.connect')
    await clearDeclinedCapability(broker, APP, 'tcp.connect')

    expect(await requestGrant(broker, vi.fn(async () => true), APP, { capability: 'tcp.connect' })).toBe(true)
  })
})

describe('requestGrant: a Deny refuses the calls queued behind it', () => {
  it('a call queued for the same capability at other patterns is not asked once the first was denied', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['a.example:443', 'b.example:443'] } } }))
    const consent = vi.fn(async () => 'denied' as const)
    const pending: PendingGrantRequests = new Map()
    const prompts = new Map<string, Promise<void>>()

    const results = await Promise.all([
      requestGrant(broker, consent, APP, { capability: 'tcp.connect', patterns: ['a.example:443'] }, pending, undefined, prompts),
      requestGrant(broker, consent, APP, { capability: 'tcp.connect', patterns: ['b.example:443'] }, pending, undefined, prompts)
    ])

    expect(results).toEqual([false, false])
    expect(consent).toHaveBeenCalledTimes(1)
  })
})

describe('requestGrant: a Deny of more than is held keeps what is held', () => {
  it('answers the held patterns true with no question, refuses the wider ones, and off then on gives the declared set', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['a.example:443', 'b.example:443'] } } }))
    expect(await requestGrant(broker, vi.fn(async () => true), APP, { capability: 'tcp.connect', patterns: ['a.example:443'] })).toBe(true)
    const consent = vi.fn(async () => 'denied' as const)

    expect(await requestGrant(broker, consent, APP, { capability: 'tcp.connect', patterns: ['b.example:443'] })).toBe(false)
    expect(consent).toHaveBeenCalledTimes(1)
    expect(await broker.declinedCapabilitiesFor(APP)).toEqual(['tcp.connect'])

    expect(await requestGrant(broker, consent, APP, { capability: 'tcp.connect', patterns: ['a.example:443'] })).toBe(true)
    expect(await requestGrant(broker, consent, APP, { capability: 'tcp.connect', patterns: ['b.example:443'] })).toBe(false)
    expect(consent).toHaveBeenCalledTimes(1)

    expect(await turnOffCapability(broker, APP, 'tcp.connect')).toBe('ok')
    expect(await turnOnCapability(broker, APP, 'tcp.connect', ['a.example:443', 'b.example:443'])).toBe('ok')
    const held = await broker.app.grants(APP)
    expect(held.flatMap((g) => g.capability === 'tcp.connect' ? [...g.patterns] : []).sort()).toEqual(['a.example:443', 'b.example:443'])
    expect(await broker.declinedCapabilitiesFor(APP)).toBeUndefined()
  })
})

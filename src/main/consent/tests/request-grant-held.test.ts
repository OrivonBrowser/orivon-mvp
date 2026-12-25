import { describe, expect, it, vi } from 'vitest'
import { requestGrant } from '../request-grant.js'
import { MAX_PATTERNS } from '../../../broker/policy/connect-preflight.js'
import { APP } from '../../../broker/transport/tests/ipc.test-helpers.js'
import { createBroker } from '../../../broker/index.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import { baseDeps, manifestWith } from '../../../broker/tests/index.test-helpers.js'

// A grant of a kind replaces the one before it, so a request at run time has to carry what the origin already held.

describe('requestGrant beside what the origin already holds', () => {
  const HOSTS = ['a.example:443', 'b.example:443', 'c.example:443']

  async function holding (patterns: readonly string[] | undefined): Promise<Broker> {
    const broker = createBroker(baseDeps())
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: HOSTS } } }))
    if (patterns !== undefined) await broker.grant(APP, 'tcp.connect', patterns)
    return broker
  }

  const held = async (broker: Broker): Promise<readonly string[]> =>
    (await broker.app.grants(APP)).find((grant) => grant.capability === 'tcp.connect')?.patterns ?? []

  it('adds the host asked for to the ones held', async () => {
    const broker = await holding(['a.example:443', 'b.example:443'])
    const consent = vi.fn(async () => true)

    await expect(requestGrant(broker, consent, APP, { capability: 'tcp.connect', patterns: ['c.example:443'] })).resolves.toBe(true)
    expect(consent).toHaveBeenCalledWith(APP, 'tcp.connect', ['c.example:443'])
    expect([...await held(broker)].sort()).toEqual(HOSTS)
  })

  it('answers yes with no question to what is already held, and changes nothing', async () => {
    const broker = await holding(HOSTS)
    const consent = vi.fn(async () => true)

    for (const patterns of [['a.example:443'], HOSTS, undefined]) {
      await expect(requestGrant(broker, consent, APP, { capability: 'tcp.connect', ...(patterns === undefined ? {} : { patterns }) })).resolves.toBe(true)
    }
    expect(consent).not.toHaveBeenCalled()
    expect(await held(broker)).toEqual(HOSTS)
  })

  it('refuses a request that names no host, with no question', async () => {
    const broker = await holding(['a.example:443'])
    const consent = vi.fn(async () => true)

    await expect(requestGrant(broker, consent, APP, { capability: 'tcp.connect', patterns: [] })).resolves.toBe(false)
    expect(consent).not.toHaveBeenCalled()
    expect(await held(broker)).toEqual(['a.example:443'])
  })

  it('does not bring back a grant taken away while the question was open', async () => {
    const broker = await holding(['a.example:443'])
    const consent = vi.fn(async () => {
      for (const grant of await broker.app.grants(APP)) await broker.revoke(APP, grant.id)
      return true
    })

    await expect(requestGrant(broker, consent, APP, { capability: 'tcp.connect', patterns: ['b.example:443'] })).resolves.toBe(true)
    expect(await held(broker)).toEqual(['b.example:443'])
  })

  it('keeps the list within what a connection is checked against, the newest first to stay', async () => {
    const broker = createBroker(baseDeps())
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:443'] } } }))
    const many = Array.from({ length: MAX_PATTERNS }, (_, i) => `h${String(i)}.example:443`)
    await broker.grant(APP, 'tcp.connect', many)

    await expect(requestGrant(broker, async () => true, APP, { capability: 'tcp.connect', patterns: ['new.example:443'] })).resolves.toBe(true)
    expect(await held(broker)).toEqual([...many.slice(1), 'new.example:443'])
  })

  it('leaves what is held alone on a no', async () => {
    const broker = await holding(['a.example:443'])

    await expect(requestGrant(broker, async () => false, APP, { capability: 'tcp.connect', patterns: ['b.example:443'] })).resolves.toBe(false)
    expect(await held(broker)).toEqual(['a.example:443'])
  })
})

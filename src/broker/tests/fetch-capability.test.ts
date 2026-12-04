// orivon.fetch's broker half (../capabilities/fetch.ts): the grant check, the per-origin count of open reads, and the
// handle that lets a withdrawn grant close a body. Through createBroker like ./trust-capability.test.ts, and through
// createFetchCapability for a limit small enough to reach in a few lines.

import { describe, expect, it, vi } from 'vitest'
import { LIMITS } from '../../contracts/index.js'
import { createBroker } from '../index.js'
import { createFetchCapability } from '../capabilities/fetch.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { HandleTable } from '../handles/handles.js'
import type { CloseReason } from '../handles/handle-contracts.js'
import { thrown } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'

const OTHER = 'https://other.example'

async function brokerWithFetch (origins: readonly string[] = [APP]): Promise<ReturnType<typeof createBroker>> {
  const broker = createBroker(baseDeps())
  for (const origin of origins) await broker.registerApp(origin, manifestWith({ fetch: {} }))
  return broker
}

describe('orivon.fetch.requireFetchGrant', () => {
  it('refuses denied while nothing is granted, even to an app that declared it', async () => {
    const broker = await brokerWithFetch()
    expect(thrown(() => { broker.fetch.requireFetchGrant(APP) }).code).toBe('denied')
  })

  it('passes once fetch is granted, and only for the origin it was granted to', async () => {
    const broker = await brokerWithFetch([APP, OTHER])
    await broker.grant(APP, 'fetch', [])
    expect(() => { broker.fetch.requireFetchGrant(APP) }).not.toThrow()
    expect(thrown(() => { broker.fetch.requireFetchGrant(OTHER) }).code).toBe('denied')
  })

  it('refuses again after the grant is revoked', async () => {
    const broker = await brokerWithFetch()
    const grant = await broker.grant(APP, 'fetch', [])
    await broker.revoke(APP, grant.id)
    expect(thrown(() => { broker.fetch.requireFetchGrant(APP) }).code).toBe('denied')
  })

  it('is not satisfied by a grant of another kind', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ secrets: {}, trust: { score: true } }))
    await broker.grant(APP, 'secrets', [])
    await broker.grant(APP, 'trust.score', [])
    expect(thrown(() => { broker.fetch.requireFetchGrant(APP) }).code).toBe('denied')
  })

  it('gives a denial no detail to probe: no platform code, and the same words for every origin', async () => {
    const broker = await brokerWithFetch([APP, OTHER])
    await broker.grant(OTHER, 'fetch', [])
    const refused = thrown(() => { broker.fetch.requireFetchGrant(APP) })
    expect(refused.platformCode).toBeUndefined()
    expect(refused.message).not.toContain(APP)
  })
})

describe('orivon.fetch.acquire', () => {
  it('refuses denied without a grant, and holds nothing for the refused call', async () => {
    const broker = await brokerWithFetch()
    expect(thrown(() => broker.fetch.acquire(APP)).code).toBe('denied')
    await broker.grant(APP, 'fetch', [])
    const slots = Array.from({ length: LIMITS.concurrentFetches }, () => broker.fetch.acquire(APP))
    expect(slots).toHaveLength(LIMITS.concurrentFetches)
  })

  it('refuses limit past LIMITS.concurrentFetches open reads, and counts them per origin', async () => {
    const broker = await brokerWithFetch([APP, OTHER])
    await broker.grant(APP, 'fetch', [])
    await broker.grant(OTHER, 'fetch', [])
    for (let i = 0; i < LIMITS.concurrentFetches; i += 1) broker.fetch.acquire(APP)

    expect(thrown(() => broker.fetch.acquire(APP)).code).toBe('limit')
    expect(() => broker.fetch.acquire(OTHER)).not.toThrow()
  })

  it('refuses a string that is not an origin or an integration principal as internal', async () => {
    const broker = createBroker(baseDeps())
    for (const spelled of ['not an origin', 'integration:https://x.example', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', 'internal:browser']) {
      expect(thrown(() => broker.fetch.requireFetchGrant(spelled)).code).toBe('internal')
      expect(thrown(() => broker.fetch.acquire(spelled)).code).toBe('internal')
    }
  })

  it('gives an integration principal no slot until it holds the grant, and counts its reads apart from its site\'s', async () => {
    const principal = 'integration:https://x.example#node'
    const broker = createBroker(baseDeps())
    expect(thrown(() => broker.fetch.acquire(principal)).code).toBe('denied')

    await broker.grant(principal, 'fetch', [])
    await broker.grant(APP, 'fetch', [])
    const slots = Array.from({ length: LIMITS.concurrentFetches }, () => broker.fetch.acquire(principal))
    expect(thrown(() => broker.fetch.acquire(principal)).code).toBe('limit')
    expect(() => broker.fetch.acquire(APP)).not.toThrow()
    for (const slot of slots) slot.release()
  })

  it('frees a place when a read is released', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const slots = Array.from({ length: LIMITS.concurrentFetches }, () => broker.fetch.acquire(APP))
    expect(thrown(() => broker.fetch.acquire(APP)).code).toBe('limit')

    slots[0]?.release()
    expect(() => broker.fetch.acquire(APP)).not.toThrow()
    expect(thrown(() => broker.fetch.acquire(APP)).code).toBe('limit')
  })

  it('release is idempotent: a second call frees nothing more', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const slots = Array.from({ length: LIMITS.concurrentFetches }, () => broker.fetch.acquire(APP))
    slots[0]?.release()
    slots[0]?.release()
    slots[0]?.release()

    expect(() => broker.fetch.acquire(APP)).not.toThrow()
    expect(thrown(() => broker.fetch.acquire(APP)).code).toBe('limit')
  })

  it('a small injected limit is the one that counts', () => {
    const handleTable = new HandleTable()
    const fetch = createFetchCapability({
      handleTable,
      canonical: (origin) => origin,
      limits: { concurrentFetches: 2 },
      ledger: { currentGrant: () => ({ id: 'grant-fetch', origin: APP, capability: 'fetch', patterns: [], grantedAt: 0 }) } as unknown as GrantLedger
    })
    fetch.acquire(APP)
    const second = fetch.acquire(APP)
    expect(thrown(() => fetch.acquire(APP)).code).toBe('limit')
    second.release()
    expect(() => fetch.acquire(APP)).not.toThrow()
  })
})

describe('orivon.fetch slot.attach and the revocation cascade', () => {
  function recorder (): { reasons: CloseReason[], destroy: (reason: CloseReason) => void } {
    const reasons: CloseReason[] = []
    return { reasons, destroy: (reason) => { reasons.push(reason) } }
  }

  it('closes the body with revoked when the grant is withdrawn, and frees the place', async () => {
    const broker = await brokerWithFetch()
    const grant = await broker.grant(APP, 'fetch', [])
    const slots = Array.from({ length: LIMITS.concurrentFetches }, () => broker.fetch.acquire(APP))
    const body = recorder()
    slots[0]?.attach(body.destroy)

    await broker.revoke(APP, grant.id)

    expect(body.reasons).toEqual(['revoked'])
    await broker.grant(APP, 'fetch', [])
    expect(() => broker.fetch.acquire(APP)).not.toThrow()
  })

  it('closes every open body of the origin, and only that origin', async () => {
    const broker = await brokerWithFetch([APP, OTHER])
    const grant = await broker.grant(APP, 'fetch', [])
    await broker.grant(OTHER, 'fetch', [])
    const mine = [recorder(), recorder(), recorder()]
    for (const body of mine) broker.fetch.acquire(APP).attach(body.destroy)
    const theirs = recorder()
    broker.fetch.acquire(OTHER).attach(theirs.destroy)

    await broker.revoke(APP, grant.id)

    expect(mine.map((body) => body.reasons)).toEqual([['revoked'], ['revoked'], ['revoked']])
    expect(theirs.reasons).toEqual([])
  })

  it('release closes the body as closed, once, and frees the place once', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const slots = Array.from({ length: LIMITS.concurrentFetches }, () => broker.fetch.acquire(APP))
    const body = recorder()
    slots[0]?.attach(body.destroy)

    slots[0]?.release()
    slots[0]?.release()

    expect(body.reasons).toEqual(['closed'])
    expect(() => broker.fetch.acquire(APP)).not.toThrow()
    expect(thrown(() => broker.fetch.acquire(APP)).code).toBe('limit')
  })

  it('refuses revoked when the grant was withdrawn before the head arrived, and still tells the body to stop', async () => {
    const broker = await brokerWithFetch()
    const grant = await broker.grant(APP, 'fetch', [])
    const slot = broker.fetch.acquire(APP)
    await broker.revoke(APP, grant.id)

    const body = recorder()
    expect(thrown(() => { slot.attach(body.destroy) }).code).toBe('revoked')
    expect(body.reasons).toEqual(['failed'])
    expect(() => { slot.release() }).not.toThrow()
  })

  it('keeps an open body when the grant is granted again: nothing was withdrawn', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const body = recorder()
    broker.fetch.acquire(APP).attach(body.destroy)

    await broker.grant(APP, 'fetch', [])

    expect(body.reasons).toEqual([])
    expect(() => { broker.fetch.requireFetchGrant(APP) }).not.toThrow()
  })

  it('closes the body with revoked when the person revokes the grant from the permissions list', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const body = recorder()
    broker.fetch.acquire(APP).attach(body.destroy)

    expect(await broker.revokePersisted(APP, 'fetch')).toBe(true)

    expect(body.reasons).toEqual(['revoked'])
    expect(thrown(() => { broker.fetch.requireFetchGrant(APP) }).code).toBe('denied')
  })

  it('refuses a second attach for one slot as a fault, and stops that body', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const slot = broker.fetch.acquire(APP)
    slot.attach(vi.fn())
    const second = recorder()

    expect(thrown(() => { slot.attach(second.destroy) }).code).toBe('internal')
    expect(second.reasons).toEqual(['failed'])
  })

  it('refuses an attach after release as a fault, and stops that body', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const slot = broker.fetch.acquire(APP)
    slot.release()
    const body = recorder()

    expect(thrown(() => { slot.attach(body.destroy) }).code).toBe('internal')
    expect(body.reasons).toEqual(['failed'])
  })

  it('ends the bodies of an origin whose session ended, and frees their places', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const body = recorder()
    broker.fetch.acquire(APP).attach(body.destroy)
    for (let i = 1; i < LIMITS.concurrentFetches; i += 1) broker.fetch.acquire(APP).release()
    const open = Array.from({ length: LIMITS.concurrentFetches - 1 }, () => broker.fetch.acquire(APP))
    expect(thrown(() => broker.fetch.acquire(APP)).code).toBe('limit')

    await broker.dropOrigin(APP)

    expect(body.reasons).toEqual(['sessionEnded'])
    expect(() => broker.fetch.acquire(APP)).not.toThrow()
    expect(open).toHaveLength(LIMITS.concurrentFetches - 1)
  })
})

describe('orivon.fetch slot.run: the pending open under its grant', () => {
  const never = async (signal: AbortSignal): Promise<never> => await new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => { reject(new Error('stopped')) }, { once: true })
  })

  it('answers what the work answers, and holds the place meanwhile', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const slot = broker.fetch.acquire(APP)

    expect(await slot.run(async () => 'head')).toBe('head')
  })

  it('rejects revoked the moment the grant is withdrawn while the head is pending, and aborts the work', async () => {
    const broker = await brokerWithFetch()
    const grant = await broker.grant(APP, 'fetch', [])
    const slot = broker.fetch.acquire(APP)
    let seen: AbortSignal | undefined
    const pending = slot.run(async (signal) => { seen = signal; return await never(signal) })
    const outcome = pending.catch((error: unknown) => error)

    await broker.revoke(APP, grant.id)

    expect(await outcome).toMatchObject({ code: 'revoked' })
    expect(seen?.aborted).toBe(true)
  })

  it('rejects revoked for a slot whose grant was withdrawn before the work began, without starting it', async () => {
    const broker = await brokerWithFetch()
    const grant = await broker.grant(APP, 'fetch', [])
    const slot = broker.fetch.acquire(APP)
    await broker.revoke(APP, grant.id)
    const work = vi.fn(async () => 'head')

    await expect(slot.run(work)).rejects.toMatchObject({ code: 'revoked' })
    expect(work).not.toHaveBeenCalled()
  })

  it('rejects closed when the page abandons the call, and aborts the work', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const slot = broker.fetch.acquire(APP)
    const page = new AbortController()
    let seen: AbortSignal | undefined
    const outcome = slot.run(async (signal) => { seen = signal; return await never(signal) }, page.signal).catch((error: unknown) => error)

    page.abort()

    expect(await outcome).toMatchObject({ code: 'closed' })
    expect(seen?.aborted).toBe(true)
  })

  it('refuses a slot that was released as a fault, without starting the work', async () => {
    const broker = await brokerWithFetch()
    await broker.grant(APP, 'fetch', [])
    const slot = broker.fetch.acquire(APP)
    slot.release()
    const work = vi.fn(async () => 'head')

    await expect(slot.run(work)).rejects.toMatchObject({ code: 'internal' })
    expect(work).not.toHaveBeenCalled()
  })
})

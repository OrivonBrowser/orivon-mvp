// The 'fetch' handle kind: one open body of orivon.fetch. It has its own row in the table's count, so it is neither
// read as an identity nor spent from the socket or file budgets, and revoking its grant closes it as 'revoked'.

import { describe, expect, it } from 'vitest'
import { LIMITS } from '../../../contracts/index.js'
import type { DestroyResource } from '../handle-contracts.js'
import type { HandleTable } from '../handles.js'
import { APP, OTHER, acquireSocket, noop, spyDestroy, table, thrown } from './handles.test-helpers.js'

const FETCH_GRANT = 'grant-fetch'

function acquireFetch (t: HandleTable, origin = APP, destroy: DestroyResource = noop): ReturnType<HandleTable['acquire']> {
  return t.acquire({ origin, kind: 'fetch', authorisedBy: { by: 'grant', grantId: FETCH_GRANT }, destroy })
}

describe('the fetch handle kind', () => {
  it('allows exactly LIMITS.concurrentFetches open reads and refuses the next', () => {
    const t = table()
    for (let i = 0; i < LIMITS.concurrentFetches; i += 1) acquireFetch(t)

    expect(thrown(() => acquireFetch(t)).code).toBe('limit')
  })

  it('has a budget of its own: it is not an identity, a socket or a file', () => {
    const t = table()
    for (let i = 0; i < LIMITS.concurrentFetches; i += 1) acquireFetch(t)

    expect(t.counts(APP)).toMatchObject({ sockets: 0, files: 0, identities: 0, handles: LIMITS.concurrentFetches })
    expect(() => acquireSocket(t)).not.toThrow()
    expect(() => t.acquire({ origin: APP, kind: 'identity', authorisedBy: { by: 'grant', grantId: 'grant-id' }, destroy: noop })).not.toThrow()
  })

  it('counts per origin, not globally', () => {
    const t = table()
    for (let i = 0; i < LIMITS.concurrentFetches; i += 1) acquireFetch(t)

    expect(() => acquireFetch(t, OTHER)).not.toThrow()
  })

  it('frees its place when the handle is released', async () => {
    const t = table()
    const entries = Array.from({ length: LIMITS.concurrentFetches }, () => acquireFetch(t))
    await t.release(APP, entries[0]?.id ?? '')

    expect(() => acquireFetch(t)).not.toThrow()
  })

  it('closes every open read of a revoked grant as revoked, and refuses a late one', async () => {
    const t = table()
    const destroyed = [spyDestroy(), spyDestroy()]
    for (const destroy of destroyed) acquireFetch(t, APP, destroy)

    await t.revoke(APP, FETCH_GRANT)

    for (const destroy of destroyed) expect(destroy).toHaveBeenCalledExactlyOnceWith('revoked')
    expect(thrown(() => acquireFetch(t)).code).toBe('revoked')
  })
})

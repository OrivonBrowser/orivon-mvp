// The handle table keys an integration's sockets by its principal, and refuses every other string that is not an origin.

import { describe, expect, it } from 'vitest'
import { APP, TCP_GRANT, acquireSocket, spyDestroy, table, thrown } from './handles.test-helpers.js'

const PRINCIPAL = 'integration:https://node.example#btc'
const SIBLING = 'integration:https://node.example#ltc'

describe('an integration principal as a handle table key', () => {
  it('holds a table of its own, apart from its offering site and from a sibling declaration', () => {
    const t = table()
    acquireSocket(t, PRINCIPAL)
    acquireSocket(t, PRINCIPAL)

    expect(t.counts(PRINCIPAL).sockets).toBe(2)
    expect(t.counts('https://node.example').sockets).toBe(0)
    expect(t.counts(SIBLING).sockets).toBe(0)
  })

  it('revokes the principal\'s grant without touching a site that uses the same grant id', async () => {
    const t = table()
    const gone = spyDestroy()
    const kept = spyDestroy()
    t.acquire({ origin: PRINCIPAL, kind: 'tcpSocket', authorisedBy: { by: 'grant', grantId: TCP_GRANT }, destroy: gone })
    t.acquire({ origin: APP, kind: 'tcpSocket', authorisedBy: { by: 'grant', grantId: TCP_GRANT }, destroy: kept })

    await t.revoke(PRINCIPAL, TCP_GRANT)
    await Promise.resolve()

    expect(gone).toHaveBeenCalledWith('revoked')
    expect(kept).not.toHaveBeenCalled()
  })

  it('refuses a string that spells neither an origin nor an integration principal', () => {
    const t = table()
    for (const bad of ['integration:https://node.example', 'integration:https://node.example#Btc', 'internal:browser', 'integration:', 'node.example', '']) {
      expect(thrown(() => acquireSocket(t, bad)).code).toBe('internal')
    }
  })
})

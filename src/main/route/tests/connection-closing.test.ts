// What a session keeps open is closed when the answer it was made under changes: every session when the rows move, and the sessions of one route when a host there is answered another way.

import { describe, expect, it, vi } from 'vitest'
import { NameRouter } from '../../../protocols/name-router.js'
import { closeConnectionsOnChange } from '../connection-closing.js'

function rig (options: { readonly failing?: boolean } = {}) {
  const router = new NameRouter()
  router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'a', state: 'on' }] }])
  const closed: string[] = []
  const reported: string[] = []
  const fail = async (): Promise<void> => { throw new Error('closed already') }
  closeConnectionsOnChange(router, {
    closeConnections: options.failing === true ? fail : async () => { closed.push('all') },
    closeConnectionsOn: options.failing === true ? fail : async (route) => { closed.push(route ?? 'own') }
  }, (message) => { reported.push(message) })
  return { router, closed, reported }
}

describe('closing what sessions kept open', () => {
  it('closes every session when the rows move', () => {
    const { router, closed } = rig()
    router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'a', state: 'off' }] }])
    expect(closed).toEqual(['all'])
  })

  it('closes the sessions of the route a host was answered another way on, and of no other', () => {
    const { router, closed } = rig()
    router.record('shop.orv', 'address', 'nym')
    router.record('shop.orv', 'content', undefined)
    expect(closed).toEqual([])
    router.record('shop.orv', 'content', 'nym')
    router.record('shop.orv', 'address', undefined)
    expect(closed).toEqual(['nym', 'own'])
  })

  it('closes nothing when a host is answered the way it was', () => {
    const { router, closed } = rig()
    router.record('shop.orv', 'address', undefined)
    router.record('shop.orv', 'address', undefined)
    expect(closed).toEqual([])
  })

  it('says why a close failed and throws nothing at the connection that was being opened', async () => {
    const { router, reported } = rig({ failing: true })
    router.record('shop.orv', 'address', undefined)
    expect(() => { router.record('shop.orv', 'content', undefined) }).not.toThrow()
    router.setGroups([])
    await vi.waitFor(() => { expect(reported).toHaveLength(2) })
    expect(reported.every((message) => message.startsWith('connections kept open could not be closed'))).toBe(true)
  })
})

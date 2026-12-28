// The connections an opener handed out for a host: when the host is answered another way, the ones opened under the old answer end, and only those.

import { Socket } from 'node:net'
import { describe, expect, it } from 'vitest'
import { createHostConnections } from '../host-connections.js'

const socket = (): Socket => new Socket()

describe('the connections kept open for a host', () => {
  it('ends the ones opened under another kind of answer, and keeps the one just opened', () => {
    const connections = createHostConnections()
    const address = socket()
    const engine = socket()
    connections.opened('shop.orv', undefined, 'address', address)
    connections.opened('shop.orv', undefined, 'engine', engine)
    expect(address.destroyed).toBe(true)
    expect(engine.destroyed).toBe(false)
    const content = socket()
    connections.opened('shop.orv', undefined, 'content', content)
    expect(engine.destroyed).toBe(true)
    expect(content.destroyed).toBe(false)
  })

  it('keeps the ones opened under the same kind, though not at the same address', () => {
    const connections = createHostConnections()
    const first = socket()
    const second = socket()
    connections.opened('shop.orv', undefined, 'address', first)
    connections.opened('shop.orv', undefined, 'address', second)
    expect([first.destroyed, second.destroyed]).toEqual([false, false])
  })

  it('keeps the connections of another host and of another route', () => {
    const connections = createHostConnections()
    const otherHost = socket()
    const otherRoute = socket()
    const sameRouteAgain = socket()
    connections.opened('other.orv', undefined, 'address', otherHost)
    connections.opened('shop.orv', 'nym', 'address', otherRoute)
    connections.opened('shop.orv', undefined, 'address', sameRouteAgain)
    connections.opened('shop.orv', undefined, 'content', socket())
    expect([otherHost.destroyed, otherRoute.destroyed, sameRouteAgain.destroyed]).toEqual([false, false, true])
  })

  it('forgets a connection that closed, so a host answered a new way ends nothing that is gone', async () => {
    const connections = createHostConnections()
    const closed = socket()
    connections.opened('shop.orv', undefined, 'address', closed)
    closed.destroy()
    await new Promise<void>((resolve) => { closed.once('close', resolve) })
    const destroyWith = closed.destroy.bind(closed)
    let ended = 0
    closed.destroy = ((error?: Error) => { ended += 1; return destroyWith(error) }) as Socket['destroy']
    connections.opened('shop.orv', undefined, 'content', socket())
    expect(ended).toBe(0)
  })

  it('keeps no connection that had closed when it was handed over, since nothing would ever tell the registry it is gone', async () => {
    const connections = createHostConnections()
    const gone = socket()
    gone.destroy()
    await new Promise<void>((resolve) => { gone.once('close', resolve) })
    let ended = 0
    const destroyWith = gone.destroy.bind(gone)
    gone.destroy = ((error?: Error) => { ended += 1; return destroyWith(error) }) as Socket['destroy']
    connections.opened('shop.orv', undefined, 'address', gone)
    connections.opened('shop.orv', undefined, 'content', socket())
    expect(ended).toBe(0)
  })

  it('keeps no connection that was destroyed but has not yet said so, and still ends the live ones of the host', () => {
    const connections = createHostConnections()
    const dying = socket()
    dying.destroy()
    let ended = 0
    const destroyWith = dying.destroy.bind(dying)
    dying.destroy = ((error?: Error) => { ended += 1; return destroyWith(error) }) as Socket['destroy']
    const live = socket()
    connections.opened('shop.orv', undefined, 'address', dying)
    connections.opened('shop.orv', undefined, 'address', live)
    connections.opened('shop.orv', undefined, 'content', socket())
    expect(ended).toBe(0)
    expect(live.destroyed).toBe(true)
  })

  it('still ends the connections of the old answer when the socket carrying the new one had closed already', async () => {
    const connections = createHostConnections()
    const old = socket()
    connections.opened('shop.orv', undefined, 'address', old)
    const gone = socket()
    gone.destroy()
    await new Promise<void>((resolve) => { gone.once('close', resolve) })
    connections.opened('shop.orv', undefined, 'content', gone)
    expect(old.destroyed).toBe(true)
  })

  it('ends a connection with an error the front hears, so the client side is closed too, and never lets that error go unheard', async () => {
    const connections = createHostConnections()
    const old = socket()
    const heard: Error[] = []
    old.on('error', (error) => { heard.push(error) })
    connections.opened('shop.orv', undefined, 'address', old)
    connections.opened('shop.orv', undefined, 'content', socket())
    await new Promise<void>((resolve) => { old.once('close', resolve) })
    expect(heard).toHaveLength(1)

    const bare = socket()
    connections.opened('bare.orv', undefined, 'address', bare)
    expect(() => { connections.opened('bare.orv', undefined, 'content', socket()) }).not.toThrow()
    await new Promise<void>((resolve) => { bare.once('close', resolve) })
  })
})

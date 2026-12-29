import { describe, expect, it } from 'vitest'
import { LIMITS } from '../../../contracts/index.js'
import { createWaitingRoom } from '../waiting-room.js'

/** A listener that holds `held` connections, and the bound it was given. */
function listener (held: number): { count: () => number, boundBy: (room: () => boolean) => void, hasRoom: () => boolean, held: number } {
  let room = (): boolean => { throw new Error('never bounded') }
  const made = { held, count: () => made.held, boundBy: (given: () => boolean) => { room = given }, hasRoom: () => room() }
  return made
}

const holding = (sockets: Readonly<Record<string, number>>): Parameters<typeof createWaitingRoom>[0] =>
  ({ counts: (origin: string) => ({ sockets: sockets[origin] ?? 0 }) }) as unknown as Parameters<typeof createWaitingRoom>[0]

describe('the connections an origin has waiting, over all its listeners', () => {
  it('lets a lone listener fill its queue of 511 and no more', () => {
    const room = createWaitingRoom(holding({ a: 1 }))
    const only = listener(510)
    room.add('a', only)

    expect(only.hasRoom()).toBe(true)
    only.held = 511
    expect(only.hasRoom()).toBe(false)
  })

  it('counts what every listener of the origin holds, and its open sockets', () => {
    const room = createWaitingRoom(holding({ a: 100 }))
    const [first, second] = [listener(300), listener(LIMITS.concurrentSockets - 100 - 300 - 1)]
    room.add('a', first)
    room.add('a', second)

    expect(first.hasRoom()).toBe(true)
    second.held += 1
    expect(first.hasRoom()).toBe(false)
    expect(second.hasRoom()).toBe(false)
  })

  it('leaves another origin\'s room alone', () => {
    const room = createWaitingRoom(holding({ a: 1, b: 1 }))
    const [full, other] = [listener(511), listener(0)]
    room.add('a', full)
    room.add('b', other)

    expect(full.hasRoom()).toBe(false)
    expect(other.hasRoom()).toBe(true)
  })

  it('forgets a listener that closed, and starts anew once an origin has none', () => {
    const room = createWaitingRoom(holding({ a: 1 }))
    const [closing, staying] = [listener(511), listener(0)]
    const forget = room.add('a', closing)
    const forgetStaying = room.add('a', staying)
    expect(staying.hasRoom()).toBe(false)

    forget()
    expect(staying.hasRoom()).toBe(true)
    forgetStaying()
    const later = listener(511)
    room.add('a', later)
    // The first set is gone: forgetting it twice must not take the new one with it.
    forgetStaying()
    const beside = listener(0)
    room.add('a', beside)
    expect(beside.hasRoom()).toBe(false)
  })
})

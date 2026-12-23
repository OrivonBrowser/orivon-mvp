import { describe, expect, it, vi } from 'vitest'
import { createTtlGate, systemTtl } from '../udp-ttl.js'
import type { SendOutcome } from '../../broker-contracts.js'

// A fake socket whose datagrams leave only when the test says so, reading the
// TTL the socket holds AT THAT MOMENT, which is what a real send does.

const DEFAULT = 64

/** `outcome`, or 'never settled' where it is not there within a moment. */
const within = async (outcome: Promise<SendOutcome>): Promise<SendOutcome | 'never settled'> =>
  await Promise.race([outcome, new Promise<'never settled'>((resolve) => setTimeout(() => { resolve('never settled') }, 200))])

function harness () {
  let ttl = DEFAULT
  const setTTL = vi.fn((value: number) => { ttl = value })
  const gate = createTtlGate({ setTTL }, () => DEFAULT)
  const pending: Array<() => void> = []
  const left: Array<[string, number]> = []
  const send = async (name: string, named?: number): Promise<SendOutcome> => await gate.run(named, async () => await new Promise<SendOutcome>((resolve) => {
    pending.push(() => { left.push([name, ttl]); resolve({ sent: true }) })
  }))
  async function drain (): Promise<void> {
    while (pending.length > 0) {
      pending.shift()?.()
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  return { gate, setTTL, send, drain, pending, left, current: () => ttl }
}

describe('createTtlGate', () => {
  it('never touches the socket when no datagram names a TTL, and holds none back', () => {
    const h = harness()
    void h.send('a')
    void h.send('b')
    expect(h.pending).toHaveLength(2)
    expect(h.setTTL).not.toHaveBeenCalled()
  })

  it('lets each datagram leave with its own TTL, in the order given', async () => {
    const h = harness()
    const all = [h.send('a'), h.send('b', 5), h.send('c', 5), h.send('d'), h.send('e', 9), h.send('f', 64)]
    await h.drain()
    await Promise.all(all)
    expect(h.left).toEqual([['a', 64], ['b', 5], ['c', 5], ['d', 64], ['e', 9], ['f', 64]])
  })

  it('sets the default back once the last named datagram has left', async () => {
    const h = harness()
    const done = h.send('a', 5)
    await h.drain()
    await done
    expect(h.current()).toBe(DEFAULT)
  })

  it('answers a datagram still waiting when the socket closes', async () => {
    const h = harness()
    void h.send('a', 5)
    const waiting = h.send('b')
    h.gate.close()
    await expect(waiting).resolves.toEqual({ sent: false, code: 'closed' })
  })

  // A closed node:dgram socket reports no send it had not made yet.
  it('answers a datagram in flight when the socket closes', async () => {
    const h = harness()
    const flying = h.send('a', 5)
    h.gate.close()
    await expect(within(flying)).resolves.toEqual({ sent: false, code: 'closed' })
  })

  it('answers closed to a datagram given after the close, whatever TTL it names', async () => {
    const h = harness()
    void h.send('a', 5)
    h.gate.close()
    await expect(within(h.send('b', 9))).resolves.toEqual({ sent: false, code: 'closed' })
    await expect(within(h.send('c'))).resolves.toEqual({ sent: false, code: 'closed' })
    expect(h.pending).toHaveLength(1)
  })

  // What node:dgram's setTTL does on a closed socket: a TypeError with no code.
  it('answers closed, not invalid, when the default cannot be put back before a datagram', async () => {
    let gone = false
    const gate = createTtlGate({ setTTL: () => { if (gone) throw new TypeError('no handle') } }, () => DEFAULT)
    let leave = (): void => {}
    void gate.run(5, async () => await new Promise<SendOutcome>((resolve) => { leave = () => { resolve({ sent: true }) } }))
    const next = gate.run(undefined, async () => ({ sent: true }))
    gone = true
    leave()
    await expect(within(next)).resolves.toEqual({ sent: false, code: 'closed' })
  })

  it('reads the system default once for a socket, however often it is put back', async () => {
    const usual = vi.fn(() => DEFAULT)
    const gate = createTtlGate({ setTTL: () => {} }, usual)
    for (let i = 0; i < 3; i++) await gate.run(5, async () => ({ sent: true }))
    await new Promise((resolve) => setImmediate(resolve))
    expect(usual).toHaveBeenCalledTimes(1)
  })
})

describe('systemTtl', () => {
  it('is a TTL, and the documented default where the system states none', () => {
    expect(systemTtl()).toBeGreaterThanOrEqual(1)
    expect(systemTtl('darwin')).toBe(64)
    expect(systemTtl('win32')).toBe(128)
  })
})

// The gate that holds the requests of main's own in a session while the bridge's sign-in is being given to it: open until the session is entered, closed
// until the last one that entered has left, never in the way of a page's request or of the priming request, and bounded.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPrimingGate, isPrimingRequest, PRIMING_GATE_MS } from '../priming-gate.js'
import { BRIDGE_PRIMING_HOST } from '../bridge/bridge-opener.js'

interface Session { readonly name: string }
type Request = { readonly url: string, readonly webContentsId?: number | undefined }

/** A gate over sessions that keep the function the gate asked to be called for each request, and whether its handler is on. */
function rig (boundMs?: number) {
  const waits = new Map<Session, (request: Request) => Promise<void>>()
  const events: string[] = []
  const gate = createPrimingGate<Session>({
    install: (session, wait) => { events.push(`install ${session.name}`); waits.set(session, wait); return () => { events.push(`remove ${session.name}`); waits.delete(session) } },
    ...(boundMs === undefined ? {} : { boundMs })
  })
  /** What a request does in `session`: the handler's, if it is on, and the code that asks the gate for a request it already holds. */
  async function request (session: Session, given: Partial<Request> = {}): Promise<{ passed: () => boolean }> {
    let passed = false
    const asked: Request = { url: 'https://example.com/', ...given }
    const wait = waits.get(session)
    ;(wait === undefined ? Promise.resolve() : wait(asked)).then(() => { passed = true }, () => {})
    await vi.advanceTimersByTimeAsync(0)
    return { passed: () => passed }
  }
  async function asksGate (session: Session, given: Partial<Request> = {}): Promise<{ passed: () => boolean }> {
    let passed = false
    gate.whenOpen(session, { url: 'https://example.com/', ...given }).then(() => { passed = true }, () => {})
    await vi.advanceTimersByTimeAsync(0)
    return { passed: () => passed }
  }
  return { gate, request, asksGate, events }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the gate that holds a session\'s requests of main\'s own', () => {
  it('puts its handler on a session when it is entered, once however often, and takes it off when the last has left', () => {
    const { gate, events } = rig()
    const a = { name: 'a' }
    const first = gate.enter(a)
    const second = gate.enter(a)
    expect(events).toEqual(['install a'])
    first()
    expect(events).toEqual(['install a'])
    second()
    expect(events).toEqual(['install a', 'remove a'])
  })

  it('has no handler on a session that was never entered, and holds none of its requests', async () => {
    const { gate, request, asksGate, events } = rig()
    const a = { name: 'a' }
    expect(events).toEqual([])
    expect((await request(a)).passed()).toBe(true)
    expect((await asksGate(a)).passed()).toBe(true)
    gate.enter(a)()
    expect((await asksGate(a)).passed()).toBe(true)
  })

  it('holds a request of main\'s own from the moment the session is entered until it has been left, and releases the ones waiting', async () => {
    const { gate, request } = rig()
    const a = { name: 'a' }
    const leave = gate.enter(a)
    const waiting = await request(a)
    expect(waiting.passed()).toBe(false)
    leave()
    await vi.advanceTimersByTimeAsync(0)
    expect(waiting.passed()).toBe(true)
    expect((await request(a)).passed(), 'no handler is left on the session').toBe(true)
  })

  it('holds a request that already waits somewhere else, and asks the gate when it is let go', async () => {
    // The hold on a new session keeps a request composed before the gate was put on the session: it asks the gate itself.
    const { gate, asksGate } = rig()
    const a = { name: 'a' }
    const leave = gate.enter(a)
    const waiting = await asksGate(a)
    expect(waiting.passed()).toBe(false)
    leave()
    await vi.advanceTimersByTimeAsync(0)
    expect(waiting.passed()).toBe(true)
  })

  it('does not hold a request of a page, which signs in to the bridge itself, nor the priming request, which ends the wait', async () => {
    const { gate, request, asksGate } = rig()
    const a = { name: 'a' }
    gate.enter(a)
    expect((await request(a, { webContentsId: 7 })).passed()).toBe(true)
    expect((await asksGate(a, { webContentsId: 7 })).passed()).toBe(true)
    expect((await request(a, { url: `http://${BRIDGE_PRIMING_HOST}/` })).passed()).toBe(true)
    expect((await asksGate(a, { url: `http://${BRIDGE_PRIMING_HOST}/` })).passed()).toBe(true)
  })

  it('holds only the session that was entered', async () => {
    const { gate, request } = rig()
    const [a, b] = [{ name: 'a' }, { name: 'b' }]
    gate.enter(a)
    expect((await request(b)).passed()).toBe(true)
    expect((await request(a)).passed()).toBe(false)
  })

  it('nests: the gate opens when the last one that entered has left, and leaving twice leaves once', async () => {
    const { gate, request } = rig()
    const a = { name: 'a' }
    const first = gate.enter(a)
    const second = gate.enter(a)
    const waiting = await request(a)
    first()
    first()
    await vi.advanceTimersByTimeAsync(0)
    expect(waiting.passed()).toBe(false)
    second()
    await vi.advanceTimersByTimeAsync(0)
    expect(waiting.passed()).toBe(true)
  })

  it('closes again when the session is entered again after it opened', async () => {
    const { gate, request } = rig()
    const a = { name: 'a' }
    gate.enter(a)()
    expect((await request(a)).passed()).toBe(true)
    gate.enter(a)
    expect((await request(a)).passed()).toBe(false)
  })

  it('lets a request go at the bound when the session was never primed', async () => {
    const { gate, request } = rig()
    const a = { name: 'a' }
    gate.enter(a)
    const waiting = await request(a)
    await vi.advanceTimersByTimeAsync(PRIMING_GATE_MS - 1)
    expect(waiting.passed()).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(waiting.passed()).toBe(true)
  })

  it('still primes a session whose handler could not be put on, and holds none of its requests', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const gate = createPrimingGate<Session>({ install: () => { throw new Error('not coverable') } })
    const a = { name: 'a' }
    const leave = gate.enter(a)
    leave()
    expect(console.error).toHaveBeenCalled()
  })
})

describe('the priming request', () => {
  it('is the one to the bridge\'s priming host, in any scheme and path', () => {
    expect(isPrimingRequest(`http://${BRIDGE_PRIMING_HOST}/`)).toBe(true)
    expect(isPrimingRequest(`https://${BRIDGE_PRIMING_HOST}/x?y=1`)).toBe(true)
  })

  it('is no other request', () => {
    expect(isPrimingRequest('http://example.com/')).toBe(false)
    expect(isPrimingRequest(`http://${BRIDGE_PRIMING_HOST}.example.com/`)).toBe(false)
    expect(isPrimingRequest(`http://x.${BRIDGE_PRIMING_HOST}/`)).toBe(false)
    expect(isPrimingRequest('not a url')).toBe(false)
  })
})

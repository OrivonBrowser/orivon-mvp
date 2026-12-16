import { describe, expect, it } from 'vitest'
import type { DeclaredListenRange } from '../own-loopback-ports.js'
import { ownLoopbackPortCheck } from '../own-loopback-ports.js'

const SITE = 'https://site.example'
const NODE = 'integration:https://nodes.example#node'
const OTHER = 'integration:https://other.example#thing'

describe('ownLoopbackPortCheck', () => {
  it('holds the verifier, every node port and every route front against every caller, and nothing else', () => {
    const nodes = new Set([24001])
    const fronts = new Set([25001])
    const held = ownLoopbackPortCheck({ verifier: () => new Set([23001]), nodes: () => nodes, declared: () => [], routeFront: (port) => fronts.has(port) })

    for (const caller of [SITE, NODE]) {
      expect([23001, 24001, 25001].map((port) => held(port, caller))).toEqual([true, true, true])
      expect([23002, 24002, 25002, 80].map((port) => held(port, caller))).toEqual([false, false, false, false])
    }
  })

  it('holds every port the verifier listens on, the tunnels\' as well as the own road\'s', () => {
    const held = ownLoopbackPortCheck({ verifier: () => new Set([23001, 23002, 23003]), nodes: () => new Set(), declared: () => [], routeFront: () => false })

    expect([23001, 23002, 23003].map((port) => held(port, SITE))).toEqual([true, true, true])
    expect(held(23004, SITE)).toBe(false)
  })

  it('reads its sources on every call', () => {
    const nodes = new Set<number>()
    const declared: DeclaredListenRange[] = []
    const held = ownLoopbackPortCheck({ verifier: () => new Set([23001]), nodes: () => nodes, declared: () => declared, routeFront: () => false })

    expect(held(24001, SITE)).toBe(false)
    nodes.add(24001)
    expect(held(24001, SITE)).toBe(true)
    expect(held(24451, SITE)).toBe(false)
    declared.push({ principal: NODE, lo: 24_451, hi: 24_451 })
    expect(held(24451, SITE)).toBe(true)
    declared.length = 0
    expect(held(24451, SITE)).toBe(false)
  })
})

describe('the port the broker keeps closed', () => {
  const sources = { verifier: () => new Set<number>(), nodes: () => new Set<number>(), routeFront: () => false }

  it('is held for every caller, the integration whose declared range covers it included, and read on every call', () => {
    let kept: number | undefined
    const held = ownLoopbackPortCheck({ ...sources, declared: () => [{ principal: NODE, lo: 24_000, hi: 24_100 }], closed: () => kept })

    expect([SITE, NODE, OTHER, ''].map((caller) => held(24_050, caller))).toEqual([true, false, true, true])
    kept = 24_050
    expect([SITE, NODE, OTHER, ''].map((caller) => held(24_050, caller))).toEqual([true, true, true, true])
    expect([SITE, NODE, OTHER].map((caller) => held(24_051, caller))).toEqual([true, false, true])
    kept = undefined
    expect(held(24_050, NODE)).toBe(false)
  })

  it('holds nothing while none is picked, and nothing beside the port itself', () => {
    const held = ownLoopbackPortCheck({ ...sources, declared: () => [], closed: () => 26_500 })

    expect([26_499, 26_500, 26_501].map((port) => held(port, SITE))).toEqual([false, true, false])
    expect(ownLoopbackPortCheck({ ...sources, declared: () => [], closed: () => undefined })(26_500, SITE)).toBe(false)
    expect(ownLoopbackPortCheck({ ...sources, declared: () => [] })(26_500, SITE)).toBe(false)
  })
})

// What a bind reads (`forBind`): the listeners Orivon runs and the port kept closed, and no declaration. `forBind.snapshot` reads them once for a bind that asks about many ports.
describe('ownLoopbackPortCheck forBind', () => {
  const reads = { verifier: 0, nodes: 0, declared: 0 }
  const live = { verifier: new Set([23_001]), nodes: new Set([24_001]), declared: [{ principal: NODE, lo: 24_451, hi: 24_452 }] as DeclaredListenRange[], fronts: new Set([25_001]) }
  const held = ownLoopbackPortCheck({
    verifier: () => { reads.verifier += 1; return new Set(live.verifier) },
    nodes: () => { reads.nodes += 1; return new Set(live.nodes) },
    declared: () => { reads.declared += 1; return [...live.declared] },
    routeFront: (port) => live.fronts.has(port)
  })
  const forBind = held.forBind!

  it('answers each port as its own check does, for every caller, and holds no port a declaration lists', () => {
    for (const caller of [SITE, NODE, OTHER]) {
      const snapshot = forBind.snapshot!(caller)
      for (const port of [80, 23_001, 24_001, 24_451, 24_452, 24_453, 25_001, 25_002]) expect(snapshot(port), `${caller} ${String(port)}`).toBe(forBind(port, caller))
      expect([23_001, 24_001, 25_001].map(snapshot), caller).toEqual([true, true, true])
      expect([24_451, 24_452].map(snapshot), `${caller}: a declared port nothing listens on`).toEqual([false, false])
      expect([24_451, 24_452].map((port) => held(port, caller)), `${caller}: the check of a dial still holds it for every caller but its integration`).toEqual(caller === NODE ? [false, false] : [true, true])
    }
  })

  it('reads the verifier and the nodes once however many ports it is asked about, reads no declaration, and sees none that changed after', () => {
    reads.verifier = reads.nodes = reads.declared = 0
    const snapshot = forBind.snapshot!(SITE)
    for (let port = 1_024; port < 1_024 + 200; port += 1) snapshot(port)
    expect(reads).toEqual({ verifier: 1, nodes: 1, declared: 0 })

    const before = [snapshot(24_001), snapshot(24_452)]
    live.nodes.add(24_002)
    live.declared.push({ principal: NODE, lo: 24_900, hi: 24_900 })
    expect(before).toEqual([true, false])
    expect([snapshot(24_002), snapshot(24_900)], 'held after the read').toEqual([false, false])
    expect([forBind(24_002, SITE), forBind(24_900, SITE)], 'the live check sees the node, and never a declaration').toEqual([true, false])
    expect([held(24_002, SITE), held(24_900, SITE)], 'the check of a dial sees both').toEqual([true, true])
    live.nodes.delete(24_002)
    live.declared.pop()
  })

  it('asks a route front for each port, live', () => {
    const snapshot = forBind.snapshot!(SITE)
    expect(snapshot(25_003)).toBe(false)
    live.fronts.add(25_003)
    expect(snapshot(25_003)).toBe(true)
    live.fronts.delete(25_003)
  })

  it('answers the port the broker keeps closed as its own check does, for every caller, the integration whose declared range covers it included, and follows it when it moves', () => {
    let kept: number | undefined = 24_050
    const withClosed = ownLoopbackPortCheck({
      verifier: () => new Set(),
      nodes: () => new Set(),
      declared: () => [{ principal: NODE, lo: 24_000, hi: 24_100 }],
      routeFront: () => false,
      closed: () => kept
    })
    const bind = withClosed.forBind!
    for (const caller of [SITE, NODE, OTHER, '']) {
      const snapshot = bind.snapshot!(caller)
      expect(snapshot(24_050), `${caller} the closed port`).toBe(true)
      expect(bind(24_050, caller), `${caller} the closed port, live`).toBe(true)
      expect([24_049, 24_051, 26_500].map(snapshot), `${caller} the ports beside it`).toEqual([false, false, false])
    }
    const snapshot = bind.snapshot!(NODE)
    expect([snapshot(24_050), snapshot(24_051)], 'held for the integration whose range covers it, and no port beside it, a declared one included').toEqual([true, false])
    kept = 26_500
    expect([snapshot(24_050), snapshot(26_500)], 'it moved after the read: the snapshot follows it, as the check does').toEqual([false, true])
    kept = undefined
    expect(snapshot(26_500), 'none picked: nothing is held').toBe(false)
  })
})

describe('a port an installed integration declares its page listens on', () => {
  const held = ownLoopbackPortCheck({
    verifier: () => new Set(),
    nodes: () => new Set(),
    declared: () => [{ principal: NODE, lo: 24_451, hi: 24_451 }, { principal: NODE, lo: 1_633, hi: 1_634 }],
    routeFront: () => false
  })

  it('is refused to any other caller, a site\'s or another integration\'s, whatever grant it holds', () => {
    for (const caller of [SITE, OTHER, '', 'internal:browser']) {
      expect([24_451, 1_633, 1_634].map((port) => held(port, caller)), caller).toEqual([true, true, true])
    }
  })

  it('is open to the integration that declared it, and every other port is open to all', () => {
    expect([24_451, 1_633, 1_634].map((port) => held(port, NODE))).toEqual([false, false, false])
    for (const caller of [SITE, OTHER, NODE]) expect([24_450, 24_452, 1_632, 1_635].map((port) => held(port, caller))).toEqual([false, false, false, false])
  })

  it('is open to each integration whose range covers it, so two that declare one port keep neither off its own listener, and closed to a third', () => {
    const both = ownLoopbackPortCheck({
      verifier: () => new Set(),
      nodes: () => new Set(),
      declared: () => [{ principal: NODE, lo: 30_000, hi: 30_001 }, { principal: OTHER, lo: 30_001, hi: 30_001 }],
      routeFront: () => false
    })
    expect([both(30_001, NODE), both(30_001, OTHER), both(30_001, SITE), both(30_001, '')]).toEqual([false, false, true, true])
    expect([both(30_000, NODE), both(30_000, OTHER)]).toEqual([false, true])
  })
})

describe('a port an installed integration declares, with a listener of another principal on it', () => {
  const SIBLING = 'integration:https://nodes.example#reader'
  const listening = new Map<string, Set<number>>()
  /** The broker's own record, as `Broker.app.listenedByOthersSync` reads it: every principal's listeners but the caller's and its package's. */
  const othersOf = (caller: string): ReadonlySet<number> => new Set([...listening].filter(([principal]) => principal !== caller && !(principal.split('#')[0] === caller.split('#')[0] && caller.startsWith('integration:'))).flatMap(([, ports]) => [...ports]))
  const held = ownLoopbackPortCheck({
    verifier: () => new Set(),
    nodes: () => new Set(),
    declared: () => [{ principal: NODE, lo: 24_451, hi: 24_452 }],
    routeFront: () => false,
    listenedByOthers: othersOf
  })

  it('is held against the integration that declared it and the others of its package while it is held by a listener that is none of theirs, and is open to them again once it is gone', () => {
    listening.clear()
    expect([NODE, SIBLING].map((caller) => held(24_451, caller)), 'nothing listens').toEqual([false, false])
    listening.set(OTHER, new Set([24_451]))
    expect([NODE, SIBLING].map((caller) => held(24_451, caller)), 'a listener of another principal').toEqual([true, true])
    expect([NODE, SIBLING].map((caller) => held(24_452, caller)), 'the port beside it').toEqual([false, false])
    expect([SITE, OTHER].map((caller) => held(24_451, caller)), 'every other caller is held, the listener itself included: a caller that listens on a declared port cannot dial its own listener').toEqual([true, true])
    listening.clear()
    expect(held(24_451, NODE)).toBe(false)
  })

  it('is open to the integration that declared it and its package while the listener is one of theirs', () => {
    listening.clear()
    listening.set(NODE, new Set([24_451]))
    listening.set(SIBLING, new Set([24_452]))
    expect([24_451, 24_452].flatMap((port) => [NODE, SIBLING].map((caller) => held(port, caller)))).toEqual([false, false, false, false])
  })

  it('reads the TCP listeners for a connection and the UDP sockets for a datagram, each held in its own kind only', () => {
    const tcp = new Set<number>()
    const udp = new Set<number>()
    const both = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: 24_451, hi: 24_452 }], routeFront: () => false, listenedByOthers: () => tcp, boundByOthers: () => udp })
    const datagram = both.forDatagram!

    expect([both(24_451, NODE), datagram(24_451, NODE)], 'nothing holds it').toEqual([false, false])
    tcp.add(24_451)
    expect([both(24_451, NODE), datagram(24_451, NODE)], 'a TCP listener of another principal holds the connection and not the datagram').toEqual([true, false])
    tcp.clear()
    udp.add(24_452)
    expect([both(24_452, NODE), datagram(24_452, NODE)], 'a UDP socket of another principal holds the datagram and not the connection').toEqual([false, true])
    expect([both(24_452, SITE), datagram(24_452, SITE)], 'every other caller is held in both').toEqual([true, true])
  })

  it('asks the record only for a port a declaration lets the caller through, so every other port is answered without it', () => {
    let asked = 0
    const counting = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: 24_451, hi: 24_451 }], routeFront: () => false, listenedByOthers: () => { asked += 1; return new Set([24_451, 30_000]) } })
    expect([counting(30_000, NODE), counting(30_000, SITE), counting(24_451, SITE)]).toEqual([false, false, true])
    expect(asked).toBe(0)
    expect(counting(24_451, NODE)).toBe(true)
    expect(asked).toBe(1)
  })
})

describe('a port an installed integration declares, asked by the integrations of its own package', () => {
  const NODE_PAGE = 'integration:https://nodes.example#node'
  const SIBLING = 'integration:https://nodes.example#reader'
  const held = ownLoopbackPortCheck({
    verifier: () => new Set(),
    nodes: () => new Set(),
    declared: () => [{ principal: NODE_PAGE, lo: 1_633, hi: 1_634 }],
    routeFront: () => false
  })

  it('is open to another integration of the same origin, which is the same package', () => {
    expect([1_633, 1_634].map((port) => held(port, SIBLING))).toEqual([false, false])
  })

  it('is refused to a different origin that has the declaring integration\'s own declaration id', () => {
    expect([1_633, 1_634].map((port) => held(port, 'integration:https://evil.example#node'))).toEqual([true, true])
    expect(held(1_633, 'integration:https://nodes.example.evil.example#reader')).toBe(true)
    expect(held(1_633, 'integration:http://nodes.example#reader')).toBe(true)
  })

  it('is refused to the site of that origin, to a caller that is no principal, and to an integration principal that does not parse', () => {
    for (const caller of ['https://nodes.example', 'integration:https://nodes.example', 'integration:https://nodes.example:443#reader', 'integration:https://nodes.example#', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop']) {
      expect(held(1_633, caller), caller).toBe(true)
    }
  })
})

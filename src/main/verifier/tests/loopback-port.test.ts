import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindsNow, choosePort, heldNodePorts, keepClear, loopbackPort, nodePort, QUIET_PORTS, renewNodePort, routePort, skipDeclaredPorts, verifierPortFor, verifierPorts } from '../loopback-port.js'
import { declaredListensOf } from '../page-node.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'

type Row = Pick<IntegrationEntry, 'principal' | 'declaration'>

describe('choosing the verifier port', () => {
  it('picks below every system\'s range for outgoing connections, where no connection is handed it before the host binds', () => {
    const port = loopbackPort()
    expect(port).toBeGreaterThanOrEqual(QUIET_PORTS.first)
    expect(port).toBeLessThan(32_768)
  })

  it('tries another port when one is taken', () => {
    const picks = [0, 0.5]
    const tried: number[] = []
    const port = choosePort(() => picks.shift() ?? 0.9, (candidate) => { tried.push(candidate); return tried.length === 2 }, () => 1)
    expect(tried).toEqual([QUIET_PORTS.first, QUIET_PORTS.first + Math.floor(0.5 * (QUIET_PORTS.last - QUIET_PORTS.first + 1))])
    expect(port).toBe(tried[1])
  })

  it('stays inside the range at both ends of the random draw', () => {
    const seen: number[] = []
    choosePort(() => 0, (candidate) => { seen.push(candidate); return true }, () => 1)
    choosePort(() => 0.999999, (candidate) => { seen.push(candidate); return true }, () => 1)
    expect(seen).toEqual([QUIET_PORTS.first, QUIET_PORTS.last])
  })

  it('falls back to any free port when every try is taken', () => {
    let tries = 0
    expect(choosePort(Math.random, () => { tries++; return false }, () => 54_321)).toBe(54_321)
    expect(tries).toBe(64)
  })
})

describe('the verifier\'s port for each route', () => {
  it('is one quiet port for each tunnel, the same every call, and none the own road\'s or another tunnel\'s', () => {
    const ports = (['nym', 'socks5', 'integration'] as const).map((tunnel) => routePort(tunnel))
    for (const port of ports) {
      expect(port).toBeGreaterThanOrEqual(QUIET_PORTS.first)
      expect(port).toBeLessThan(32_768)
    }
    expect(new Set([loopbackPort(), ...ports]).size).toBe(4)
    expect(routePort('socks5')).toBe(ports[1])
  })

  it('is the own road\'s port for a front on no tunnel, and a tunnel\'s for a front on it', () => {
    expect(verifierPortFor(undefined)).toBe(loopbackPort())
    expect(verifierPortFor('nym')).toBe(routePort('nym'))
    expect(verifierPortFor('integration')).toBe(routePort('integration'))
  })

  it('lists every port the verifier listens on, for the check that keeps an app from dialling them', () => {
    expect(verifierPorts()).toEqual(new Set([loopbackPort(), routePort('nym'), routePort('socks5'), routePort('integration')]))
  })

  it('is never a node\'s port: a node chosen after the tunnels\' avoids them', () => {
    const ports = verifierPorts()
    for (const name of ['first-node', 'second-node', 'third-node']) expect(ports.has(nodePort(name)), name).toBe(false)
  })
})

describe('the ports installed integrations declare to listen on', () => {
  /** A row whose declaration lists `local`, as a package's page listens on its own port. */
  const rowListening = (id: string, ...local: string[]): Row => ({
    principal: `integration:https://nodes.example#${id}`,
    declaration: { type: 'network-node', id, name: id, hosting: 'page', entry: 'node.html', codes: ['SOME_NET_0_1'], local: true, capabilities: { net: { tcp: { listen: { local } } } } }
  } as Row)
  /** Rows whose declarations hold every port of `lo`..`hi`, sixteen to a row (the widest range a declaration holds from what it says alone). */
  const rowsFilling = (lo: number, hi: number): Row[] => {
    const rows: Row[] = []
    for (let first = lo; first <= hi; first += 16) rows.push(rowListening(`row-${String(first)}`, `${String(first)}-${String(Math.min(first + 15, hi))}`))
    return rows
  }
  /** The ranges `rows` hold, read once (a pick reads its source once, and many rows make the reading slow under load). */
  const declaredBy = (rows: Row[]): void => { const ranges = declaredListensOf({ integrations: { entries: () => rows } }); skipDeclaredPorts(() => ranges) }
  const holds = (ranges: ReadonlyArray<{ readonly lo: number, readonly hi: number }>, port: number): boolean => ranges.some(({ lo, hi }) => port >= lo && port <= hi)

  afterEach(() => {
    skipDeclaredPorts(() => [])
    keepClear(() => undefined)
    vi.restoreAllMocks()
    vi.doUnmock('node:net')
  })

  const inBand = (port: number): boolean => port >= QUIET_PORTS.first && port <= QUIET_PORTS.last
  /** A port of the quiet band that binds now and that no pick of this file holds: what a unit leaves free on purpose. */
  const freeQuietPort = (): number => {
    const taken = new Set([...heldNodePorts(), ...verifierPorts()])
    for (let port = QUIET_PORTS.first + 3_000; port <= QUIET_PORTS.last; port++) if (!taken.has(port) && bindsNow(port)) return port
    throw new Error('no free port in the quiet band to leave free')
  }
  /** Every port of the quiet band but `free`, as two declared ranges. */
  const bandExcept = (free: number): ReadonlyArray<{ readonly lo: number, readonly hi: number }> => [{ lo: QUIET_PORTS.first, hi: free - 1 }, { lo: free + 1, hi: QUIET_PORTS.last }]

  it('are never a pick, with the declared ranges filling most of the quiet band', () => {
    const rows = [rowListening('node', '24451'), ...rowsFilling(QUIET_PORTS.first, QUIET_PORTS.last - 800)]
    declaredBy(rows)
    const ranges = declaredListensOf({ integrations: { entries: () => rows } })
    const picks = Array.from({ length: 60 }, (_, index) => nodePort(`filled-${String(index)}`))
    expect(picks.filter((port) => holds(ranges, port))).toEqual([])
    expect(holds(ranges, 24_451)).toBe(true)
    expect(picks.every(inBand)).toBe(true)
  })

  it('steer a pick and never deny it: the one free port they leave is the one picked, whether or not a random draw finds it', () => {
    const free = freeQuietPort()
    skipDeclaredPorts(() => bandExcept(free))
    expect(nodePort('the-only-one-left')).toBe(free)
    // Random draws land on the one port about once in two hundred picks; the whole band is looked at when they miss.
    const free2 = freeQuietPort()
    skipDeclaredPorts(() => bandExcept(free2))
    expect(nodePort('the-only-other-one-left')).toBe(free2)
  })

  // The loopback port the broker keeps free of every listener is drawn from the same band: no pick of this file takes it, however few ports the band has left.
  it('never take the port the broker keeps closed, though it is the one port the declarations leave', () => {
    const free = freeQuietPort()
    skipDeclaredPorts(() => bandExcept(free))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    keepClear(() => free)

    const picked = [nodePort('beside-the-closed-port'), nodePort('and-another-beside-it')]

    expect(picked).not.toContain(free)
    expect(picked.every(inBand)).toBe(true)
    warn.mockRestore()
  })

  it('give the verifier and each tunnel a quiet port when declarations hold the whole band, and say so once for each pick, with no port in the line', async () => {
    vi.resetModules()
    const fresh = await import('../loopback-port.js')
    const ranges = declaredListensOf({ integrations: { entries: () => rowsFilling(QUIET_PORTS.first, QUIET_PORTS.last) } })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fresh.skipDeclaredPorts(() => ranges)
    const picked = [fresh.loopbackPort(), fresh.routePort('nym'), fresh.routePort('socks5'), fresh.routePort('integration'), fresh.nodePort('a-node')]
    expect(picked.every(inBand), 'a quiet port, not one of the system\'s range').toBe(true)
    expect(new Set(picked).size).toBe(5)
    const lines = warn.mock.calls.map(([line]) => String(line))
    expect(lines).toHaveLength(5)
    expect(lines.filter((line) => line.includes('the verifier takes'))).toHaveLength(1)
    expect(lines.filter((line) => line.includes('route on the nym tunnel'))).toHaveLength(1)
    expect(lines.filter((line) => line.includes('a local node takes'))).toHaveLength(1)
    for (const line of lines) expect(line, 'a count or a closed word, never a port').not.toMatch(/\d{4,}/u)
  })

  it('say nothing while a quiet port is left that no declaration holds', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    skipDeclaredPorts(() => bandExcept(freeQuietPort()))
    nodePort('quiet-and-steered')
    expect(warn).not.toHaveBeenCalled()
  })

  it('fail with words naming what was chosen for, when no port binds anywhere', async () => {
    vi.resetModules()
    vi.doMock('node:net', () => ({ createServer: () => ({ on: () => {}, listen: () => {}, address: () => null, close: () => {} }) }))
    const fresh = await import('../loopback-port.js')
    fresh.skipDeclaredPorts(() => [{ lo: 24_451, hi: 24_451 }])
    expect(() => fresh.loopbackPort()).toThrow('could not choose a port for the verifier: no port of the quiet band or of the system\'s range could be bound (1 declared ranges, 0 ports already held)')
    expect(() => fresh.routePort('socks5')).toThrow('for the verifier\'s route on the socks5 tunnel')
    expect(() => fresh.nodePort('a-node')).toThrow('for a local node')
    // Nothing was recorded for a pick that failed: no node holds a port.
    expect(fresh.heldNodePorts().size).toBe(0)
  })

  it('are read once for each pick, and a row declared after a pick does not move it: the next pick skips the port', () => {
    let reads = 0
    let rows: Row[] = []
    skipDeclaredPorts(() => { reads++; return declaredListensOf({ integrations: { entries: () => rows } }) })
    const early = nodePort('declared-later')
    expect(reads).toBe(1)
    rows = [rowListening('later', String(early))]
    expect(nodePort('declared-later')).toBe(early)
    expect(reads).toBe(1)
    renewNodePort('declared-later')
    expect(reads).toBe(2)
    expect(nodePort('declared-later')).not.toBe(early)
    const free = freeQuietPort()
    skipDeclaredPorts(() => { reads++; return bandExcept(free) })
    expect(nodePort('declared-after-all')).toBe(free)
    expect(reads).toBe(3)
  })

  it('count the ports a wide range\'s integration listens on now, as the broker\'s own-port check does, and a pick skips them', () => {
    const rows = [rowListening('wide', `${String(QUIET_PORTS.first)}-${String(QUIET_PORTS.last)}`)]
    const listening = new Set([24_451])
    const sources = { integrations: { entries: () => rows }, broker: { app: { listenPortsSync: () => listening } } }
    skipDeclaredPorts(() => declaredListensOf(sources))
    expect(declaredListensOf(sources)).toEqual([{ principal: rows[0]?.principal, lo: 24_451, hi: 24_451 }])
    // The first random draw is the listened port itself: without the skip the pick would take it.
    vi.spyOn(Math, 'random').mockReturnValueOnce((24_451 - QUIET_PORTS.first + 0.5) / (QUIET_PORTS.last - QUIET_PORTS.first + 1))
    expect(nodePort('wide-and-listened')).not.toBe(24_451)
  })

  it('are read whole for each integration when two ranges overlap, and a pick skips the overlap and the rest of both', () => {
    const rows = [rowListening('one', '24451-24460'), rowListening('two', '24455-24466')]
    const sources = { integrations: { entries: () => rows } }
    const ranges = declaredListensOf(sources)
    expect(ranges).toEqual([{ principal: rows[0]?.principal, lo: 24_451, hi: 24_460 }, { principal: rows[1]?.principal, lo: 24_455, hi: 24_466 }])
    skipDeclaredPorts(() => declaredListensOf(sources))
    // The first random draw is a port both ranges hold: without both ranges read, a pick could take it.
    vi.spyOn(Math, 'random').mockReturnValueOnce((24_457 - QUIET_PORTS.first + 0.5) / (QUIET_PORTS.last - QUIET_PORTS.first + 1))
    expect(nodePort('overlapped-first')).not.toBe(24_457)
    const picks = Array.from({ length: 40 }, (_, index) => nodePort(`overlapped-${String(index)}`))
    expect(picks.filter((port) => holds(ranges, port))).toEqual([])
  })

  it('are read for a node\'s pick before the verifier\'s, which is not made meanwhile: the verifier\'s own pick reads them when it is made', async () => {
    vi.resetModules()
    const fresh = await import('../loopback-port.js')
    const early = fresh.nodePort('launch-dead-end')
    let reads = 0
    fresh.skipDeclaredPorts(() => { reads++; return [{ lo: early, hi: early }] })
    const verifier = fresh.loopbackPort()
    expect(reads, 'the verifier\'s pick was not forced by the node\'s').toBe(1)
    expect(verifier).not.toBe(early)
    expect(fresh.routePort('nym')).not.toBe(verifier)
  })
})

describe('the ports the verifier holds now', () => {
  it('are the ones chosen so far, and reading them chooses none and names no node\'s', async () => {
    vi.resetModules()
    const fresh = await import('../loopback-port.js')
    expect(fresh.chosenVerifierPorts().size).toBe(0)
    const node = fresh.nodePort('read-without-choosing')
    expect(fresh.chosenVerifierPorts().size).toBe(0)
    const own = fresh.loopbackPort()
    expect(fresh.chosenVerifierPorts()).toEqual(new Set([own]))
    const nym = fresh.routePort('nym')
    expect(fresh.chosenVerifierPorts()).toEqual(new Set([own, nym]))
    expect(fresh.chosenVerifierPorts().has(node)).toBe(false)
    expect(fresh.verifierPorts()).toEqual(new Set([own, nym, fresh.routePort('socks5'), fresh.routePort('integration')]))
    expect(fresh.chosenVerifierPorts()).toEqual(fresh.verifierPorts())
  })
})

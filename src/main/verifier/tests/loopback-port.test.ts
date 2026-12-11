import { afterEach, describe, expect, it, vi } from 'vitest'
import { choosePort, loopbackPort, nodePort, QUIET_PORTS, renewNodePort, routePort, skipDeclaredPorts, verifierPortFor, verifierPorts } from '../loopback-port.js'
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

  afterEach(() => { skipDeclaredPorts(() => []) })

  it('are never a pick, with the declared ranges filling most of the quiet band', () => {
    const rows = [rowListening('node', '24451'), ...rowsFilling(QUIET_PORTS.first, QUIET_PORTS.last - 800)]
    declaredBy(rows)
    const ranges = declaredListensOf({ integrations: { entries: () => rows } })
    const picks = Array.from({ length: 60 }, (_, index) => nodePort(`filled-${String(index)}`))
    expect(picks.filter((port) => holds(ranges, port))).toEqual([])
    expect(holds(ranges, 24_451)).toBe(true)
    expect(picks.every((port) => port > QUIET_PORTS.last - 800)).toBe(true)
  })

  it('are skipped by the verifier\'s port and each tunnel\'s too, as a node\'s', async () => {
    vi.resetModules()
    const fresh = await import('../loopback-port.js')
    const ranges = declaredListensOf({ integrations: { entries: () => rowsFilling(QUIET_PORTS.first, QUIET_PORTS.last) } })
    fresh.skipDeclaredPorts(() => ranges)
    const picked = [fresh.loopbackPort(), fresh.routePort('nym'), fresh.routePort('socks5'), fresh.routePort('integration')]
    for (const port of picked) expect(port, 'a pick outside the band the declarations fill').toBeGreaterThan(QUIET_PORTS.last)
    expect(new Set(picked).size).toBe(4)
  })

  it('make a pick fail with words, and keep none, when no port is left', () => {
    declaredBy([rowListening('everything', '1024-65535')])
    // A range of more than sixteen ports holds only the ports its integration listens on now: none here, so the pick still finds a port.
    expect(nodePort('wide-and-quiet')).toBeGreaterThanOrEqual(QUIET_PORTS.first)
    skipDeclaredPorts(() => [{ lo: 1, hi: 65_535 }])
    expect(() => nodePort('nothing-left')).toThrow('could not choose a port for the .eth verifier')
    skipDeclaredPorts(() => [])
    expect(nodePort('nothing-left')).toBeGreaterThanOrEqual(QUIET_PORTS.first)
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
    rows = rowsFilling(QUIET_PORTS.first, QUIET_PORTS.last)
    expect(nodePort('declared-after-all')).toBeGreaterThan(QUIET_PORTS.last)
    expect(reads).toBe(3)
  })

  it('count the ports a wide range\'s integration listens on now, as the broker\'s own-port check does', () => {
    const rows = [rowListening('wide', `${String(QUIET_PORTS.first)}-${String(QUIET_PORTS.last)}`)]
    const listening = new Set([24_451])
    const sources = { integrations: { entries: () => rows }, broker: { app: { listenPortsSync: () => listening } } }
    skipDeclaredPorts(() => declaredListensOf(sources))
    const picks = Array.from({ length: 40 }, (_, index) => nodePort(`wide-${String(index)}`))
    expect(picks).not.toContain(24_451)
    expect(declaredListensOf(sources)).toEqual([{ principal: rows[0]?.principal, lo: 24_451, hi: 24_451 }])
  })
})

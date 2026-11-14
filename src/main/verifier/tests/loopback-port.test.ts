import { describe, expect, it } from 'vitest'
import { choosePort, loopbackPort, nodePort, QUIET_PORTS, routePort, verifierPortFor, verifierPorts } from '../loopback-port.js'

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

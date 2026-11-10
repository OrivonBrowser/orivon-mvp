import { describe, expect, it } from 'vitest'
import { SETTLE_MS, reachOf } from '../reach.js'
import type { MappingState, ReachInput } from '../reach.js'

const MAPPINGS: readonly MappingState[] = [{ state: 'off' }, { state: 'searching' }, { state: 'mapped', port: 51_234 }, { state: 'none' }, { state: 'not-public' }]

/** A node that publishes, settled, not reached, on no tunnel, with no relay named and nothing mapped. */
const base: ReachInput = { announcing: true, tunnel: false, relay: false, mapping: { state: 'none' }, reachable: false, settled: true }
const read = (over: Partial<ReachInput>): ReturnType<typeof reachOf> => reachOf({ ...base, ...over })

describe('who can open a published site', () => {
  it('is off whenever the person switched announcing off, whatever else is true', () => {
    for (const mapping of MAPPINGS) for (const reachable of [true, false]) for (const relay of [true, false]) {
      expect(read({ announcing: false, mapping, reachable, relay }), JSON.stringify({ mapping, reachable, relay })).toEqual({ reach: 'off' })
    }
  })

  it('is direct when the node is reached and a port is mapped, with or without a relay named', () => {
    expect(read({ reachable: true, mapping: { state: 'mapped', port: 51_234 } })).toEqual({ reach: 'direct' })
    expect(read({ reachable: true, mapping: { state: 'mapped', port: 51_234 }, relay: true })).toEqual({ reach: 'direct' })
  })

  it('is relay when the node is reached, a relay is named and no port is mapped', () => {
    for (const mapping of MAPPINGS.filter((entry) => entry.state !== 'mapped')) expect(read({ reachable: true, relay: true, mapping }), mapping.state).toEqual({ reach: 'relay' })
  })

  it('is direct for a node reached with no relay and no mapping, as when the person forwarded the port by hand', () => {
    expect(read({ reachable: true, mapping: { state: 'none' } })).toEqual({ reach: 'direct' })
  })

  it('is relay for a node that follows a tunnel and holds a place on a relay', () => {
    expect(read({ reachable: true, relay: true, tunnel: true, mapping: { state: 'off' } })).toEqual({ reach: 'relay' })
  })

  it('is checking for a node that is not reached until it has run for a while', () => {
    for (const mapping of MAPPINGS) for (const relay of [true, false]) expect(read({ settled: false, mapping, relay }), `${mapping.state} ${String(relay)}`).toEqual({ reach: 'checking' })
    expect(SETTLE_MS).toBe(120_000)
  })

  it('says why a node that is not reached is not: the router did nothing, its address is private, or the port it opened is blocked', () => {
    expect(read({ mapping: { state: 'none' } })).toEqual({ reach: 'unreachable', reason: 'no-port-mapping' })
    expect(read({ mapping: { state: 'off' } })).toEqual({ reach: 'unreachable', reason: 'no-port-mapping' })
    expect(read({ mapping: { state: 'searching' } })).toEqual({ reach: 'unreachable', reason: 'no-port-mapping' })
    expect(read({ mapping: { state: 'not-public' } })).toEqual({ reach: 'unreachable', reason: 'router-not-public' })
    expect(read({ mapping: { state: 'mapped', port: 51_234 } })).toEqual({ reach: 'unreachable', reason: 'blocked' })
  })

  it('says a relay that holds no place does not change the reason', () => {
    expect(read({ relay: true, mapping: { state: 'none' } })).toEqual({ reach: 'unreachable', reason: 'no-port-mapping' })
    expect(read({ relay: true, mapping: { state: 'mapped', port: 51_234 } })).toEqual({ reach: 'unreachable', reason: 'blocked' })
  })

  it('is unreachable by the tunnel at once when the node follows one with no relay, and after a wait when a relay is named', () => {
    for (const mapping of MAPPINGS) {
      expect(read({ tunnel: true, settled: false, mapping }), mapping.state).toEqual({ reach: 'unreachable', reason: 'tunnel' })
      expect(read({ tunnel: true, settled: true, mapping }), mapping.state).toEqual({ reach: 'unreachable', reason: 'tunnel' })
      expect(read({ tunnel: true, relay: true, settled: false, mapping }), mapping.state).toEqual({ reach: 'checking' })
      expect(read({ tunnel: true, relay: true, settled: true, mapping }), mapping.state).toEqual({ reach: 'unreachable', reason: 'tunnel' })
    }
  })

  it('has a reason for unreachable and for nothing else, over the whole table', () => {
    for (const announcing of [true, false]) for (const tunnel of [true, false]) for (const relay of [true, false]) for (const mapping of MAPPINGS) for (const reachable of [true, false]) for (const settled of [true, false]) {
      const reading = reachOf({ announcing, tunnel, relay, mapping, reachable, settled })
      expect('reason' in reading, JSON.stringify(reading)).toBe(reading.reach === 'unreachable')
    }
  })

  it('never says punch, no-public-relay or symmetric-nat: the contract names them for the hole punching that comes after the router\'s port, and nothing here can know them', () => {
    const said = new Set<string>()
    for (const announcing of [true, false]) for (const tunnel of [true, false]) for (const relay of [true, false]) for (const mapping of MAPPINGS) for (const reachable of [true, false]) for (const settled of [true, false]) {
      const reading = reachOf({ announcing, tunnel, relay, mapping, reachable, settled })
      said.add(reading.reach)
      if (reading.reach === 'unreachable') said.add(reading.reason)
    }
    expect([...said].sort()).toEqual(['blocked', 'checking', 'direct', 'no-port-mapping', 'off', 'relay', 'router-not-public', 'tunnel', 'unreachable'])
    for (const word of ['punch', 'no-public-relay', 'symmetric-nat']) expect(said.has(word), word).toBe(false)
  })
})

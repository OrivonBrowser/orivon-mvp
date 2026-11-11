import { describe, expect, it } from 'vitest'
import { PUNCH_STATES, SETTLE_MS, reachOf } from '../reach.js'
import type { MappingState, PunchState, ReachInput } from '../reach.js'

const PUNCHES: readonly PunchState[] = PUNCH_STATES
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
      for (const punch of PUNCHES) {
        const reading = reachOf({ announcing, tunnel, relay, mapping, reachable, settled, punch })
        expect('reason' in reading, JSON.stringify(reading)).toBe(reading.reach === 'unreachable')
      }
    }
  })

  it('reads the node\'s punch value as the table says: ready is punch, checking is checking, and the two verdicts are unreachable with their own reason', () => {
    expect(read({ punch: 'ready' })).toEqual({ reach: 'punch' })
    expect(read({ punch: 'checking' })).toEqual({ reach: 'checking' })
    expect(read({ punch: 'symmetric-nat' })).toEqual({ reach: 'unreachable', reason: 'symmetric-nat' })
    expect(read({ punch: 'no-public-relay' })).toEqual({ reach: 'unreachable', reason: 'no-public-relay' })
  })

  it('reads a punch value that is off, or absent, as the router and the node said before', () => {
    for (const mapping of MAPPINGS) for (const reachable of [true, false]) for (const relay of [true, false]) for (const settled of [true, false]) {
      expect(read({ punch: 'off', mapping, reachable, relay, settled }), JSON.stringify({ mapping, reachable, relay, settled })).toEqual(reachOf({ announcing: true, tunnel: false, relay, mapping, reachable, settled }))
    }
  })

  it('does not wait for the node to settle to say what the node itself decided, and does not call a node reached because a place on some relay is held', () => {
    for (const settled of [true, false]) {
      expect(read({ punch: 'symmetric-nat', settled, reachable: true }), String(settled)).toEqual({ reach: 'unreachable', reason: 'symmetric-nat' })
      expect(read({ punch: 'no-public-relay', settled, reachable: true }), String(settled)).toEqual({ reach: 'unreachable', reason: 'no-public-relay' })
      expect(read({ punch: 'checking', settled, reachable: true }), String(settled)).toEqual({ reach: 'checking' })
      expect(read({ punch: 'ready', settled }), String(settled)).toEqual({ reach: 'punch' })
    }
  })

  it('follows the node from a verdict to ready and back with no other change, so a restart is never needed to hear it', () => {
    const seen = (['no-public-relay', 'ready', 'no-public-relay', 'checking', 'ready'] as const).map((punch) => read({ punch }))
    expect(seen).toEqual([
      { reach: 'unreachable', reason: 'no-public-relay' }, { reach: 'punch' }, { reach: 'unreachable', reason: 'no-public-relay' }, { reach: 'checking' }, { reach: 'punch' }
    ])
  })

  it('still reaches visitors through the relay the person named, whatever the punch says short of ready', () => {
    for (const punch of ['checking', 'symmetric-nat', 'no-public-relay'] as const) {
      expect(read({ punch, relay: true, reachable: true }), punch).toEqual({ reach: 'relay' })
      expect(read({ punch, relay: true, reachable: false, settled: true }), punch).not.toEqual({ reach: 'relay' })
      expect(read({ punch, relay: false, reachable: true }), punch).not.toEqual({ reach: 'relay' })
    }
    expect(read({ punch: 'ready', relay: true, reachable: true })).toEqual({ reach: 'punch' })
  })

  it('ignores a punch value for a node that follows a tunnel, which cannot punch', () => {
    for (const punch of PUNCHES) {
      expect(read({ punch, tunnel: true, mapping: { state: 'off' } }), punch).toEqual({ reach: 'unreachable', reason: 'tunnel' })
      expect(read({ punch, tunnel: true, relay: true, reachable: true, mapping: { state: 'off' } }), punch).toEqual({ reach: 'relay' })
    }
  })

  it('is off whenever announcing is off, whatever the node says of punching', () => {
    for (const punch of PUNCHES) expect(read({ announcing: false, punch, reachable: true })).toEqual({ reach: 'off' })
  })

  it('says punch and the two punch reasons only for the punch values that name them, over the whole table', () => {
    const said = new Map<string, Set<string>>()
    for (const announcing of [true, false]) for (const tunnel of [true, false]) for (const relay of [true, false]) for (const mapping of MAPPINGS) for (const reachable of [true, false]) for (const settled of [true, false]) for (const punch of PUNCHES) {
      const reading = reachOf({ announcing, tunnel, relay, mapping, reachable, settled, punch })
      const word = reading.reach === 'unreachable' ? reading.reason : reading.reach
      if (!said.has(word)) said.set(word, new Set())
      said.get(word)?.add(punch)
    }
    expect([...said.keys()].sort()).toEqual(['blocked', 'checking', 'direct', 'no-port-mapping', 'no-public-relay', 'off', 'punch', 'relay', 'router-not-public', 'symmetric-nat', 'tunnel'])
    expect([...(said.get('punch') ?? [])]).toEqual(['ready'])
    expect([...(said.get('symmetric-nat') ?? [])]).toEqual(['symmetric-nat'])
    expect([...(said.get('no-public-relay') ?? [])]).toEqual(['no-public-relay'])
  })
})

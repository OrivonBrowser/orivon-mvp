// Which hosted Workers share a process (share-group.ts).

import { describe, expect, it } from 'vitest'
import { shareGroup } from '../share-group.js'
import type { ShareSubject } from '../share-group.js'
import type { Principal } from '../../../broker/policy/principal.js'

const PACKET = 'sha256:packet'
/** This build carries the packet `PACKET` for two origins of its own. */
const carried = (origin: string, hash: string): boolean => hash === PACKET && (origin === 'https://ens.example' || origin === 'https://btc.example')

const subject = (over: Partial<ShareSubject> = {}): ShareSubject => ({ principal: 'integration:https://a.example#names' as Principal, origin: 'https://a.example', bundleHash: 'sha256:a', type: 'name-resolution', kind: 'installed', ...over })
const groupOf = (over: Partial<ShareSubject>): string => shareGroup(subject(over), carried)

describe('who shares a process', () => {
  it('puts the declarations of one site together, and those of another site apart', () => {
    expect(groupOf({ principal: 'integration:https://a.example#other' as Principal })).toBe(groupOf({}))
    expect(groupOf({ origin: 'https://b.example' })).not.toBe(groupOf({}))
  })

  it('puts the packets this build carries together, whatever their origins', () => {
    expect(groupOf({ origin: 'https://ens.example', bundleHash: PACKET })).toBe(groupOf({ origin: 'https://btc.example', bundleHash: PACKET }))
  })

  it('does not take a packet\'s origin or its hash alone for the packet', () => {
    const shipped = groupOf({ origin: 'https://ens.example', bundleHash: PACKET })
    // The packet's origin serving other files, and the packet's files added from another origin.
    expect(groupOf({ origin: 'https://ens.example', bundleHash: 'sha256:newer' })).not.toBe(shipped)
    expect(groupOf({ origin: 'https://copy.example', bundleHash: PACKET })).not.toBe(shipped)
  })

  it('never lets an id or a name join a group: a declaration named as a carried one stays with its own site', () => {
    const impostor = groupOf({ principal: 'integration:https://a.example#ens' as Principal, bundleHash: PACKET })
    expect(impostor).toBe(groupOf({ bundleHash: PACKET }))
    expect(impostor).not.toBe(groupOf({ origin: 'https://ens.example', bundleHash: PACKET }))
  })

  it.each(['crypto', 'link-scheme', 'payment', 'address-list'] as const)('keeps a %s apart from what reads the network', (type) => {
    expect(groupOf({ type })).not.toBe(groupOf({}))
    expect(groupOf({ type })).toBe(groupOf({ type: 'crypto' }))
  })

  it.each(['name-resolution', 'network-node', 'protocol', 'data-gathering'] as const)('puts a %s with the other readers', (type) => {
    expect(groupOf({ type })).toBe(groupOf({}))
  })

  it('never lets two routes meet in a process', () => {
    expect(new Set([groupOf({}), groupOf({ route: 'nym' }), groupOf({ route: 'socks5' })]).size).toBe(3)
  })

  it.each(['install-check', 'on-the-fly'] as const)('leaves a host of kind %s alone, even beside a carried packet', (kind) => {
    const test = groupOf({ kind, origin: 'https://ens.example', bundleHash: PACKET })
    expect(test).not.toBe(groupOf({ origin: 'https://ens.example', bundleHash: PACKET }))
    expect(test).not.toBe(groupOf({ kind, principal: 'integration:https://ens.example#other' as Principal, origin: 'https://ens.example', bundleHash: PACKET }))
  })
})

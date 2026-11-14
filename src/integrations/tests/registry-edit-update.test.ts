import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { setPrivateWindows, setState, updateDeclaration } from '../registry-edit.js'
import { entriesOf, findEntry } from '../registry-model.js'
import type { IntegrationEntry } from '../registry-model.js'
import { HASH, ORIGIN, accepted, builtIn, cryptoDeclaration, installed, installedId, nodeDeclaration, seeded } from './fixtures.js'

const ETH = 'ETH_NET_0_1_READONLY'
const NEXT_HASH = 'b'.repeat(64)
const move = (declaration: Integration, hash = NEXT_HASH) => ({ origin: ORIGIN, declaration, declarationHash: hash, installedAt: 9 })
const keysOf = (entries: readonly IntegrationEntry[], id: string): string[] => entries.filter((entry) => entry.id === id).map((entry) => entry.key)

describe('updateDeclaration', () => {
  it('replaces the declaration, its hash and its name on a row that stays, and keeps the state the person gave it', () => {
    const before = accepted(setState(seeded(builtIn('helios', 'network-node', ETH), installed(nodeDeclaration('drpc', [ETH]), ETH)), { id: installedId('drpc'), key: ETH }, 'off'))
    const next: Integration = { ...nodeDeclaration('drpc', [ETH]), name: 'Renamed' }
    const after = accepted(updateDeclaration(before, installedId('drpc'), move(next)))
    const row = findEntry(after, { id: installedId('drpc'), key: ETH })
    expect(row).toMatchObject({ name: 'Renamed', declarationHash: NEXT_HASH, declaration: next, state: 'off', installedAt: 2 })
    expect(findEntry(after, { id: 'builtin:helios', key: ETH })).toEqual(findEntry(before, { id: 'builtin:helios', key: ETH }))
  })

  it('keeps the person\'s answer to Allow in private windows', () => {
    const before = accepted(setPrivateWindows(seeded(installed(nodeDeclaration('drpc', [ETH]), ETH)), installedId('drpc'), true))
    const after = accepted(updateDeclaration(before, installedId('drpc'), move(nodeDeclaration('drpc', [ETH]))))
    expect(after[0]?.privateWindows).toBe(true)
  })

  it('adds a row for a code the update lists and takes the row of one it no longer lists', () => {
    const before = seeded(installed(nodeDeclaration('drpc', [ETH, 'IPFS_0_1']), ETH), installed(nodeDeclaration('drpc', [ETH, 'IPFS_0_1']), 'IPFS_0_1'))
    const after = accepted(updateDeclaration(before, installedId('drpc'), move(nodeDeclaration('drpc', [ETH, 'BTC_NET_0_1']))))
    expect(keysOf(after, installedId('drpc')).sort()).toEqual([ETH, 'BTC_NET_0_1'].sort())
    expect(entriesOf(after, 'network-node', 'IPFS_0_1')).toEqual([])
    expect(findEntry(after, { id: installedId('drpc'), key: 'BTC_NET_0_1' })).toMatchObject({ state: 'on', installedAt: 9, declarationHash: NEXT_HASH })
  })

  it('adds the row of a key the update lists idle when it is asked to, and on otherwise, as an install does', () => {
    const net = (...schemes: string[]): Integration => ({ type: 'protocol', id: 'net', name: 'Net', schemes, entry: 'p.html' })
    const before = seeded(installed(net('free'), 'free'))
    const after = accepted(updateDeclaration(before, installedId('net'), { ...move(net('free', 'tg', 'open')), idleKeys: ['tg'] }))
    expect(entriesOf(after, 'protocol', 'tg').map((entry) => entry.state)).toEqual(['idle'])
    expect(entriesOf(after, 'protocol', 'open').map((entry) => entry.state)).toEqual(['on'])
    expect(entriesOf(after, 'protocol', 'free').map((entry) => entry.state)).toEqual(['on'])
  })

  it('makes an integration of another type under the same id a new integration, with none of the old rows', () => {
    const before = accepted(setState(seeded(installed(nodeDeclaration('thing', [ETH]), ETH)), { id: installedId('thing'), key: ETH }, 'off'))
    const after = accepted(updateDeclaration(before, installedId('thing'), move(cryptoDeclaration('thing', ['XMR_0_1']))))
    expect(after.map((entry) => `${entry.type}|${entry.key}|${entry.state}`)).toEqual(['crypto|XMR_0_1|on'])
  })

  it('refuses an unknown id, a built-in, a declaration of another id and a hash that is not a SHA-256', () => {
    const before = seeded(builtIn('helios', 'network-node', ETH), installed(nodeDeclaration('drpc', [ETH]), ETH))
    expect(updateDeclaration(before, installedId('missing'), move(nodeDeclaration('missing', [ETH])))).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(updateDeclaration(before, 'builtin:helios', move(nodeDeclaration('helios', [ETH])))).toEqual({ ok: false, reason: 'built-in' })
    expect(updateDeclaration(before, installedId('drpc'), move(nodeDeclaration('other', [ETH])))).toEqual({ ok: false, reason: 'invalid-principal' })
    expect(updateDeclaration(before, installedId('drpc'), move(nodeDeclaration('drpc', [ETH]), 'not a hash'))).toEqual({ ok: false, reason: 'invalid-entry' })
  })

  it('moves nothing else, and an update to the same declaration changes only the hash', () => {
    const before = seeded(builtIn('helios', 'network-node', ETH), installed(nodeDeclaration('drpc', [ETH]), ETH))
    const after = accepted(updateDeclaration(before, installedId('drpc'), move(nodeDeclaration('drpc', [ETH]), HASH)))
    expect(after).toEqual(before)
  })
})

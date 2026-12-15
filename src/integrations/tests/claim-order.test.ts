import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { isBuiltIn, landOwnClaims, moveClaim } from '../claim-order.js'
import { claimedSchemes } from '../claimed-schemes.js'
import { add, remove, updateDeclaration } from '../registry-edit.js'
import { ONE_LIST_TYPES, entriesOfType } from '../registry-model.js'
import type { EntryRef, IntegrationEntry } from '../registry-model.js'
import { ORIGIN, accepted, builtIn, installed, installedId, seeded } from './fixtures.js'

const none = (): undefined => undefined
const protocolOf = (id: string, schemes: readonly string[], identity?: string): Integration & { readonly schemes: readonly string[] } =>
  ({ type: 'protocol', id, name: id.toUpperCase(), schemes, ...(identity === undefined ? {} : { identity }) }) as Integration & { readonly schemes: readonly string[] }

const schemesOf = (entries: readonly IntegrationEntry[]): string[] => claimedSchemes(entries, none).map((claim) => claim.scheme)
const refOf = (id: string, scheme: string): EntryRef => ({ id: installedId(id), key: scheme })
/** The rows of one identity as the page draws them. */
const sharing = (entries: readonly IntegrationEntry[], identity: string): EntryRef[] => claimedSchemes(entries, none).filter((claim) => claim.identity === identity).map((claim) => ({ id: claim.row, key: claim.scheme }))
/** A row of the browser's own: a built-in that runs files the browser carries under a reserved name. */
const own = (name: string, scheme: string, identity: string) => builtIn(name, 'protocol', scheme, { hosted: { origin: `https://${name}.orivon.invalid`, declaration: protocolOf(name, [scheme], identity), declarationHash: 'c'.repeat(64) } })

describe('the protocol rows are one list the person orders', () => {
  it('is a one-list type', () => {
    expect(ONE_LIST_TYPES.has('protocol')).toBe(true)
  })

  it('claims the schemes of one identity in the person\'s order, never the order they were installed in', () => {
    const entries = seeded(installed(protocolOf('first', ['anet'], 'cid'), 'anet'), installed(protocolOf('second', ['bnet'], 'cid'), 'bnet'))
    expect(schemesOf(entries)).toEqual(['anet', 'bnet'])
    const moved = accepted(moveClaim(entries, refOf('second', 'bnet'), sharing(entries, 'cid'), 0))
    expect(schemesOf(moved)).toEqual(['bnet', 'anet'])
    // The rows still stand where they were added: it is the list the person ordered that decides, not the file's order.
    expect(moved.map((row) => row.key)).toEqual(entries.map((row) => row.key))
    expect(entriesOfType(moved, 'protocol').map((row) => row.order)).toEqual([0, 1])
  })

  it('places a moved row beside the rows that are served, whatever idle or off rows stand between them', () => {
    const base = seeded(installed(protocolOf('a', ['anet'], 'cid'), 'anet'), installed(protocolOf('idle', ['anet'], 'cid'), 'anet'), installed(protocolOf('b', ['bnet'], 'cid'), 'bnet'), installed(protocolOf('c', ['cnet'], 'cid'), 'cnet'))
    expect(schemesOf(base)).toEqual(['anet', 'bnet', 'cnet'])
    const down = accepted(moveClaim(base, refOf('a', 'anet'), sharing(base, 'cid'), 2))
    expect(schemesOf(down)).toEqual(['bnet', 'cnet', 'anet'])
    const up = accepted(moveClaim(base, refOf('c', 'cnet'), sharing(base, 'cid'), 1))
    expect(schemesOf(up)).toEqual(['anet', 'cnet', 'bnet'])
  })

  it('refuses a move of a row that is not among the rows shown, a place that is no place, and changes nothing for a row alone', () => {
    const entries = seeded(installed(protocolOf('a', ['anet'], 'cid'), 'anet'), installed(protocolOf('b', ['bnet'], 'cid'), 'bnet'), installed(protocolOf('lone', ['lnet'], 'other'), 'lnet'))
    expect(moveClaim(entries, refOf('lone', 'lnet'), sharing(entries, 'cid'), 0)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(moveClaim(entries, refOf('a', 'anet'), sharing(entries, 'cid'), -1)).toEqual({ ok: false, reason: 'invalid-position' })
    expect(moveClaim(entries, refOf('nobody', 'anet'), sharing(entries, 'cid'), 0)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(accepted(moveClaim(entries, refOf('lone', 'lnet'), sharing(entries, 'other'), 0))).toBe(entries)
  })

  it('keeps the order of rows that name no identity as they were added, and moves none of them for one that names an identity', () => {
    const entries = seeded(installed(protocolOf('plain', ['pnet']), 'pnet'), installed(protocolOf('a', ['anet'], 'cid'), 'anet'), installed(protocolOf('plain2', ['qnet']), 'qnet'))
    expect(schemesOf(entries)).toEqual(['pnet', 'anet', 'qnet'])
  })
})

describe('a claim that joins', () => {
  it('stands after the browser\'s own claims of its identity, whichever was added first', () => {
    const entries = seeded(installed(protocolOf('person', ['pnet'], 'cid'), 'pnet'), own('shipped', 'snet', 'cid'))
    expect(schemesOf(entries)).toEqual(['snet', 'pnet'])
    const later = seeded(own('shipped', 'snet', 'cid'), installed(protocolOf('person', ['pnet'], 'cid'), 'pnet'))
    expect(schemesOf(later)).toEqual(['snet', 'pnet'])
  })

  it('joins after the browser\'s own when a third-party claim is removed and installed again, even after the person moved it first', () => {
    const entries = seeded(own('shipped', 'snet', 'cid'), installed(protocolOf('person', ['pnet'], 'cid'), 'pnet'))
    const first = accepted(moveClaim(entries, refOf('person', 'pnet'), sharing(entries, 'cid'), 0))
    expect(schemesOf(first)).toEqual(['pnet', 'snet'])
    const gone = accepted(remove(first, refOf('person', 'pnet')))
    const again = accepted(add(gone, installed(protocolOf('person', ['pnet'], 'cid'), 'pnet')))
    expect(schemesOf(again)).toEqual(['snet', 'pnet'])
  })

  it('stands after every row of its identity when it is not the browser\'s own, and leaves the other identities where they were', () => {
    const entries = seeded(installed(protocolOf('a', ['anet'], 'cid'), 'anet'), installed(protocolOf('x', ['xnet'], 'other'), 'xnet'), installed(protocolOf('b', ['bnet'], 'cid'), 'bnet'))
    expect(entriesOfType(entries, 'protocol').map((row) => row.key)).toEqual(['anet', 'bnet', 'xnet'])
    expect(schemesOf(entries).filter((scheme) => scheme !== 'xnet')).toEqual(['anet', 'bnet'])
  })

  it('has the rows a build adds placed after the browser\'s own and ahead of a person\'s, in the order the build lists them', () => {
    const packet = 'https://packet.example'
    const person = installed(protocolOf('person', ['pnet'], 'cid'), 'pnet')
    const added = [installed(protocolOf('pkg', ['aone', 'atwo'], 'cid'), 'aone', { origin: packet }), installed(protocolOf('pkg', ['aone', 'atwo'], 'cid'), 'atwo', { origin: packet })]
    const entries = seeded(own('shipped', 'snet', 'cid'), person, ...added)
    // Added as any install is, a row that is not built in stands after every row of its identity.
    expect(schemesOf(entries)).toEqual(['snet', 'pnet', 'aone', 'atwo'])
    const landed = landOwnClaims(entries, packet, (row) => isBuiltIn(row) || row.origin === packet)
    expect(schemesOf(landed)).toEqual(['snet', 'aone', 'atwo', 'pnet'])
    expect(landOwnClaims(landed, packet, (row) => isBuiltIn(row) || row.origin === packet)).toEqual(landed)
  })

  it('places a row whose update names another identity as a row joining that identity', () => {
    const declaration = protocolOf('mover', ['mnet'])
    const entries = seeded(installed(declaration, 'mnet'), own('shipped', 'snet', 'cid'))
    expect(schemesOf(entries)).toEqual(['mnet', 'snet'])
    const next = protocolOf('mover', ['mnet'], 'cid')
    const updated = accepted(updateDeclaration(entries, installedId('mover'), { origin: ORIGIN, declaration: next, declarationHash: 'b'.repeat(64), installedAt: 3 }))
    expect(schemesOf(updated)).toEqual(['snet', 'mnet'])
  })

  it('leaves the place of a row an update keeps as it was', () => {
    const entries = seeded(own('shipped', 'snet', 'cid'), installed(protocolOf('person', ['pnet'], 'cid'), 'pnet'))
    const first = accepted(moveClaim(entries, refOf('person', 'pnet'), sharing(entries, 'cid'), 0))
    const next = { ...protocolOf('person', ['pnet'], 'cid'), name: 'Renamed' }
    const updated = accepted(updateDeclaration(first, installedId('person'), { origin: ORIGIN, declaration: next, declarationHash: 'b'.repeat(64), installedAt: 3 }))
    expect(schemesOf(updated)).toEqual(['pnet', 'snet'])
  })
})

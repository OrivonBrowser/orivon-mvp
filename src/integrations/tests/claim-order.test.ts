import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { isBuiltIn, landOwnClaims, moveClaim } from '../claim-order.js'
import { claimedSchemes } from '../claimed-schemes.js'
import { add, remove, replaceActive, setState, updateDeclaration } from '../registry-edit.js'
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
/** A row of the browser's own: one of a package the build adds, which the caller tells by its origin. */
const OWN_ORIGINS = '.own.example'
const own = (name: string, scheme: string, identity: string) => installed(protocolOf(name, [scheme], identity), scheme, { origin: `https://${name}${OWN_ORIGINS}` })
const isOwnRow = (row: IntegrationEntry): boolean => isBuiltIn(row) || row.origin?.endsWith(OWN_ORIGINS) === true
/** `seeded`, knowing which rows are the browser's own. */
const added = (...inputs: Parameters<typeof seeded>): readonly IntegrationEntry[] => inputs.reduce<readonly IntegrationEntry[]>((entries, input) => accepted(add(entries, input, isOwnRow)), [])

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
    const entries = added(installed(protocolOf('person', ['pnet'], 'cid'), 'pnet'), own('shipped', 'snet', 'cid'))
    expect(schemesOf(entries)).toEqual(['snet', 'pnet'])
    const later = added(own('shipped', 'snet', 'cid'), installed(protocolOf('person', ['pnet'], 'cid'), 'pnet'))
    expect(schemesOf(later)).toEqual(['snet', 'pnet'])
  })

  it('joins after the browser\'s own when a third-party claim is removed and installed again, even after the person moved it first', () => {
    const entries = added(own('shipped', 'snet', 'cid'), installed(protocolOf('person', ['pnet'], 'cid'), 'pnet'), installed(protocolOf('x', ['xnet'], 'other'), 'xnet'))
    const first = accepted(moveClaim(entries, refOf('person', 'pnet'), sharing(entries, 'cid'), 0))
    expect(schemesOf(first).filter((scheme) => scheme !== 'xnet')).toEqual(['pnet', 'snet'])
    const gone = accepted(remove(first, refOf('person', 'pnet')))
    const again = accepted(add(gone, installed(protocolOf('person', ['pnet'], 'cid'), 'pnet'), isOwnRow))
    expect(schemesOf(again).filter((scheme) => scheme !== 'xnet')).toEqual(['snet', 'pnet'])
    // It joined its identity's rows, not the end of the list: a plain append would put it after the row of the other identity.
    expect(entriesOfType(again, 'protocol').map((row) => row.key)).toEqual(['snet', 'pnet', 'xnet'])
  })

  it('stands after every row of its identity when it is not the browser\'s own, and leaves the other identities where they were', () => {
    const entries = seeded(installed(protocolOf('a', ['anet'], 'cid'), 'anet'), installed(protocolOf('x', ['xnet'], 'other'), 'xnet'), installed(protocolOf('b', ['bnet'], 'cid'), 'bnet'))
    expect(entriesOfType(entries, 'protocol').map((row) => row.key)).toEqual(['anet', 'bnet', 'xnet'])
    expect(schemesOf(entries).filter((scheme) => scheme !== 'xnet')).toEqual(['anet', 'bnet'])
  })

  it('has the rows a build adds placed after the browser\'s own and ahead of a person\'s, in the order the build lists them', () => {
    const packet = 'https://packet.example'
    const person = installed(protocolOf('person', ['pnet'], 'cid'), 'pnet')
    const packaged = [installed(protocolOf('pkg', ['aone', 'atwo'], 'cid'), 'aone', { origin: packet }), installed(protocolOf('pkg', ['aone', 'atwo'], 'cid'), 'atwo', { origin: packet })]
    const entries = added(own('shipped', 'snet', 'cid'), person, ...packaged)
    // Added as any install is, a row that is not built in stands after every row of its identity.
    expect(schemesOf(entries)).toEqual(['snet', 'pnet', 'aone', 'atwo'])
    const landed = landOwnClaims(entries, (row) => isOwnRow(row) || row.origin === packet, packet)
    expect(schemesOf(landed)).toEqual(['snet', 'aone', 'atwo', 'pnet'])
    expect(landOwnClaims(landed, (row) => isOwnRow(row) || row.origin === packet, packet)).toEqual(landed)
  })

  it('places a row whose update names another identity as a row joining that identity', () => {
    const declaration = protocolOf('mover', ['mnet'])
    const entries = added(installed(declaration, 'mnet'), own('shipped', 'snet', 'cid'))
    expect(schemesOf(entries)).toEqual(['mnet', 'snet'])
    const next = protocolOf('mover', ['mnet'], 'cid')
    const updated = accepted(updateDeclaration(entries, installedId('mover'), { origin: ORIGIN, declaration: next, declarationHash: 'b'.repeat(64), installedAt: 3 }))
    expect(schemesOf(updated)).toEqual(['snet', 'mnet'])
  })

  it('leaves the place of a row an update keeps as it was', () => {
    const entries = added(own('shipped', 'snet', 'cid'), installed(protocolOf('person', ['pnet'], 'cid'), 'pnet'))
    const first = accepted(moveClaim(entries, refOf('person', 'pnet'), sharing(entries, 'cid'), 0))
    const next = { ...protocolOf('person', ['pnet'], 'cid'), name: 'Renamed' }
    const updated = accepted(updateDeclaration(first, installedId('person'), { origin: ORIGIN, declaration: next, declarationHash: 'b'.repeat(64), installedAt: 3 }))
    expect(schemesOf(updated)).toEqual(['pnet', 'snet'])
  })
})

/** A package the build lists, which no registry row marks as built in: its rows are the browser's own by the origin they came from. */
const PACKET = 'https://packet.orivon.eth'
const isPacket = (row: IntegrationEntry): boolean => row.builtIn || row.origin === PACKET
const packetRef = (scheme: string): EntryRef => ({ id: installedId('pkg', PACKET), key: scheme })
const packetRows = (...schemes: readonly string[]) => schemes.map((scheme) => installed(protocolOf('pkg', schemes, 'cid'), scheme, { origin: PACKET }))

describe('a package the build lists, whose rows are not built in', () => {
  it('lands first when it is removed and added again, ahead of a claim a person added meanwhile', () => {
    const added = (entries: readonly IntegrationEntry[]) => packetRows('aone', 'atwo').reduce((rows, input) => accepted(add(rows, input, isPacket)), entries)
    const first = added([])
    const withPerson = accepted(add(first, installed(protocolOf('person', ['pnet'], 'cid'), 'pnet')))
    expect(schemesOf(withPerson)).toEqual(['aone', 'atwo', 'pnet'])
    // Both of the package's rows go, and the person's claim stands alone.
    const gone = accepted(remove(accepted(remove(withPerson, packetRef('aone'))), packetRef('atwo')))
    expect(schemesOf(gone)).toEqual(['pnet'])
    // Added as an install adds a row without knowing the package, it stands behind the person's claim; knowing it, it stands ahead.
    expect(schemesOf(packetRows('aone', 'atwo').reduce((rows, input) => accepted(add(rows, input)), gone))).toEqual(['pnet', 'aone', 'atwo'])
    expect(schemesOf(added(gone))).toEqual(['aone', 'atwo', 'pnet'])
  })

  it('lands a scheme an update adds after the browser\'s own and ahead of a person\'s, and keeps a person\'s move of another claim', () => {
    const listed = (entries: readonly IntegrationEntry[]) => packetRows('aone').reduce((rows, input) => accepted(add(rows, input, isPacket)), entries)
    const base = accepted(add(listed([]), installed(protocolOf('person', ['pnet'], 'cid'), 'pnet')))
    const next = protocolOf('pkg', ['aone', 'anew'], 'cid')
    const update = (entries: readonly IntegrationEntry[]) => accepted(updateDeclaration(entries, installedId('pkg', PACKET), { origin: PACKET, declaration: next, declarationHash: 'b'.repeat(64), installedAt: 3 }, isPacket))
    expect(schemesOf(update(base))).toEqual(['aone', 'anew', 'pnet'])
    // Without the predicate the update joins as a person's claim does: behind every row of its identity.
    expect(schemesOf(accepted(updateDeclaration(base, installedId('pkg', PACKET), { origin: PACKET, declaration: next, declarationHash: 'b'.repeat(64), installedAt: 3 })))).toEqual(['aone', 'pnet', 'anew'])
    // The person moved their claim first: the update leaves it there and adds the new scheme after the package's own claim.
    const moved = accepted(moveClaim(base, refOf('person', 'pnet'), sharing(base, 'cid'), 0))
    expect(schemesOf(moved)).toEqual(['pnet', 'aone'])
    expect(schemesOf(update(moved))).toEqual(['pnet', 'aone', 'anew'])
  })

  it('lands every row when an update replaces all the schemes of the identity, as it landed them when installed', () => {
    const base = accepted(add(packetRows('aone').reduce((rows, input) => accepted(add(rows, input, isPacket)), [] as readonly IntegrationEntry[]), installed(protocolOf('person', ['pnet'], 'cid'), 'pnet')))
    const next = protocolOf('pkg', ['bone', 'btwo'], 'cid')
    const updated = accepted(updateDeclaration(base, installedId('pkg', PACKET), { origin: PACKET, declaration: next, declarationHash: 'b'.repeat(64), installedAt: 3 }, isPacket))
    expect(schemesOf(updated)).toEqual(['bone', 'btwo', 'pnet'])
  })
})

describe('choosing another integration for a scheme', () => {
  const same = (id: string, scheme: string, identity: string) => installed(protocolOf(id, [scheme], identity), scheme)

  it('keeps that scheme\'s place in the person\'s order, and makes no other claim first', () => {
    // The browser's own `anet` first, a person's claim of the same identity second; then another integration offers `anet` too, and starts idle.
    const entries = added(own('shipped', 'anet', 'cid'), same('person', 'pnet', 'cid'), same('better', 'anet', 'cid'))
    expect(schemesOf(entries)).toEqual(['anet', 'pnet'])
    const picked = accepted(replaceActive(entries, { id: installedId('better'), key: 'anet' }))
    expect(claimedSchemes(picked, none).map((claim) => [claim.scheme, claim.row])).toEqual([['anet', installedId('better')], ['pnet', installedId('person')]])
    // Turning it on does the same.
    const turned = accepted(setState(entries, { id: installedId('better'), key: 'anet' }, 'on'))
    expect(claimedSchemes(turned, none).map((claim) => claim.scheme)).toEqual(['anet', 'pnet'])
  })

  it('keeps a scheme that stands first where the person put it, whatever the rows of other schemes stand between its rows', () => {
    const entries = seeded(same('two', 'bnet', 'cid'), same('one', 'anet', 'cid'), same('other', 'bnet', 'cid'))
    expect(schemesOf(entries)).toEqual(['bnet', 'anet'])
    const picked = accepted(replaceActive(entries, { id: installedId('other'), key: 'bnet' }))
    expect(claimedSchemes(picked, none).map((claim) => [claim.scheme, claim.row])).toEqual([['bnet', installedId('other')], ['anet', installedId('one')]])
  })
})

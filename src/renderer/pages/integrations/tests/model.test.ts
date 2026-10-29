import { describe, expect, it } from 'vitest'
import { countOf, dropIndex, groupsOf, healthWords, mixDetail, movedWords, needsAttention, nudgedIndex, offersControls, refusalWords, rowKey, rowsOf, showsRemove, turnedOffWords } from '../model.js'
import type { IntegrationGroup, IntegrationRow, Snapshot } from '../types.js'

function row (id: string, key: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key, type: 'network-node', name: id.toUpperCase(), builtIn: id.startsWith('builtin:'), state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

function group (key: string, extra: Partial<IntegrationGroup> = {}): IntegrationGroup {
  return { type: 'network-node', key, kind: 'ordered', keepsDefault: false, heading: key, empty: false, canGoBack: false, backWords: 'Back to built-in', ...extra }
}

const SNAPSHOT: Snapshot = {
  rows: [row('b', 'IPFS_0_1', 1), row('a', 'IPFS_0_1', 0), row('a', 'SWARM_0_1', 0), row('c', 'x', 0, { type: 'tunnel' })],
  groups: [group('IPFS_0_1'), group('SWARM_0_1'), group('x', { type: 'tunnel' })]
}

describe('the sidebar counts and the groups of a type', () => {
  it('counts an integration once however many keys it answers', () => {
    expect(countOf(SNAPSHOT, 'network-node')).toBe(2)
    expect(countOf(SNAPSHOT, 'tunnel')).toBe(1)
    expect(countOf(SNAPSHOT, 'search')).toBe(0)
  })

  it('lists the groups of a type and the rows of a group in the person\'s order', () => {
    expect(groupsOf(SNAPSHOT, 'network-node').map((each) => each.key)).toEqual(['IPFS_0_1', 'SWARM_0_1'])
    expect(rowsOf(SNAPSHOT, { type: 'network-node', key: 'IPFS_0_1' }).map((each) => each.id)).toEqual(['a', 'b'])
  })

  it('tells the rows of one integration apart by their key', () => {
    expect(rowKey(row('a', 'IPFS_0_1', 0))).not.toBe(rowKey(row('a', 'SWARM_0_1', 0)))
  })
})

describe('needsAttention', () => {
  it('is true for a row that needs setup or fails, and false for one that is off, starting or working', () => {
    const with_ = (extra: Partial<IntegrationRow>): Snapshot => ({ rows: [row('a', 'k', 0, extra)], groups: [] })
    expect(needsAttention(with_({ health: { status: 'needs-setup', reason: 'no node' } }))).toBe(true)
    expect(needsAttention(with_({ health: { status: 'failing', reason: 'x' } }))).toBe(true)
    expect(needsAttention(with_({ health: { status: 'starting' } }))).toBe(false)
    expect(needsAttention(with_({ state: 'off', health: { status: 'needs-ok', reason: 'new publisher' } }))).toBe(true)
    expect(needsAttention(with_({}))).toBe(false)
    expect(needsAttention(with_({ state: 'off', health: { status: 'needs-setup' } }))).toBe(false)
  })
})

describe('where a dragged or nudged row lands', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id, order) => row(id, 'k', order))

  it('counts a drop below the row\'s own place one less, because the row is lifted out first', () => {
    expect(dropIndex(rows, 'a', 3)).toBe(2)
    expect(dropIndex(rows, 'a', 4)).toBe(3)
    expect(dropIndex(rows, 'c', 0)).toBe(0)
    expect(dropIndex(rows, 'c', 2)).toBe(2)
    expect(dropIndex(rows, 'c', 3)).toBe(2)
  })

  it('moves a row one place up or down, and nowhere past either end', () => {
    expect(nudgedIndex(rows, 'b', -1)).toBe(0)
    expect(nudgedIndex(rows, 'b', 1)).toBe(2)
    expect(nudgedIndex(rows, 'a', -1)).toBeNull()
    expect(nudgedIndex(rows, 'd', 1)).toBeNull()
    expect(nudgedIndex(rows, 'nobody', 1)).toBeNull()
  })

  it('says where a row went in words', () => {
    expect(movedWords('MINE', 1, 5)).toBe('MINE moved to 2 of 5')
  })
})

describe('the words', () => {
  it('says what a row\'s health is, with the reason when it needs the person', () => {
    expect(healthWords({ status: 'working' })).toBe('Working')
    expect(healthWords({ status: 'off' })).toBe('Off')
    expect(healthWords({ status: 'off', reason: 'Not the one in use' })).toBe('Not the one in use')
    expect(healthWords({ status: 'needs-setup', reason: 'no Ethereum node' })).toBe('Needs setup: no Ethereum node')
    expect(healthWords({ status: 'failing' })).toBe('Failing')
    expect(healthWords({ status: 'needs-ok', reason: 'new publisher' })).toBe('Needs your OK: new publisher')
  })

  it('reads a row Orivon turned off with the reason, and offers it no control but Remove', () => {
    expect(turnedOffWords('It sent addresses away.')).toBe('Turned off by Orivon: It sent addresses away.')
    expect(refusalWords('turned-off')).toBe('Orivon turned this off, so it cannot be turned on.')
    const installed = row('https://site.example#mine', 'IPFS_0_1', 0, { turnedOff: 'It sent addresses away.' })
    expect(offersControls(installed)).toBe(false)
    expect(offersControls(row('builtin:a', 'IPFS_0_1', 0))).toBe(true)
    expect(showsRemove(installed, false)).toBe(true)
    expect(showsRemove(installed, true)).toBe(false)
    expect(showsRemove(row('builtin:ens', '.eth', 0, { turnedOff: 'x' }), false)).toBe(false)
    expect(showsRemove(row('https://site.example#mine', 'IPFS_0_1', 0), false)).toBe(false)
  })

  it('puts a refusal in words and never shows a code', () => {
    expect(refusalWords('private-session')).toBe('Integrations are added, removed and allowed in a normal window.')
    expect(refusalWords('built-in')).toContain('never removed')
    expect(refusalWords('failed', 'This site declares no integrations')).toBe('This site declares no integrations')
    expect(refusalWords('wrong-state')).toBe('That could not be done.')
  })
})

describe('mixDetail: what the Scores switch changes', () => {
  it('says the first provider that answers sets the level while mixing is on, and what a softer colour needs', () => {
    expect(mixDetail(true)).toBe('The first provider that answers sets the level you see. Softer colours and automatic connection need the first provider and no warnings.')
  })

  it('says only the first is asked, and that the others learn nothing, while it is off', () => {
    expect(mixDetail(false)).toBe('Only the first provider is asked, so the others learn nothing about the sites you visit. Softer colours and automatic connection need the first provider and no warnings.')
  })
})

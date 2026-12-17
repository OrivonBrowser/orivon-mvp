import { describe, expect, it } from 'vitest'
import { copyWords, countOf, dropIndex, engineMoveWords, groupKeyOf, groupsOf, healthCard, healthWords, keepServed, loadSources, mixDetail, movedWords, movesAboveEngine, needsAttention, nudgedIndex, offersControls, offersMakeDefault, placeKey, problemRows, refusalWords, rowKey, rowsOf, servedRowsOf, setAsideRefusalWords, setAsideWords, showsRemove, turnedOffWords, typeNoun, withIcons, shownWithoutMarks } from '../model.js'
import type { IntegrationGroup, IntegrationRow, Snapshot } from '../types.js'

function row (id: string, key: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key, type: 'network-node', name: id.toUpperCase(), builtIn: id.startsWith('builtin:'), state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

function group (key: string, extra: Partial<IntegrationGroup> = {}): IntegrationGroup {
  return { type: 'network-node', key, kind: 'ordered', keepsDefault: false, heading: key, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in', ...extra }
}

const SNAPSHOT: Snapshot = {
  rows: [row('b', 'IPFS_0_1', 1), row('a', 'IPFS_0_1', 0), row('a', 'SWARM_0_1', 0), row('c', 'x', 0, { type: 'tunnel' })],
  groups: [group('IPFS_0_1'), group('SWARM_0_1'), group('x', { type: 'tunnel' })],
  gaps: []
}

describe('the index counts and the groups of a type', () => {
  it('counts an integration once however many keys it answers', () => {
    expect(countOf(SNAPSHOT, 'network-node')).toBe(2)
    expect(countOf(SNAPSHOT, 'tunnel')).toBe(1)
    expect(countOf(SNAPSHOT, 'search')).toBe(0)
  })

  it('leaves out the engine rows of the name resolvers, which are the browser\'s own networking and no integration', () => {
    const names = { ...SNAPSHOT, rows: [row('builtin:ens', '.eth', 0, { type: 'name-resolution' }), row('builtin:chromium-eth', '.eth', 1, { type: 'name-resolution', engine: true }), row('builtin:chromium', '*', 0, { type: 'name-resolution', engine: true })] }
    expect(countOf(names, 'name-resolution')).toBe(1)
  })

  it('lists the groups of a type and the rows of a group in the person\'s order', () => {
    expect(groupsOf(SNAPSHOT, 'network-node').map((each) => each.key)).toEqual(['IPFS_0_1', 'SWARM_0_1'])
    expect(rowsOf(SNAPSHOT, { type: 'network-node', key: 'IPFS_0_1' }).map((each) => each.id)).toEqual(['a', 'b'])
  })

  it('tells the rows of one integration apart by their key', () => {
    expect(rowKey(row('a', 'IPFS_0_1', 0))).not.toBe(rowKey(row('a', 'SWARM_0_1', 0)))
  })
})

describe('a row listed under a key it serves', () => {
  const helios = row('builtin:helios', 'ETH_NET_0_1_READONLY', 0)
  const snapshot: Snapshot = {
    rows: [helios, row('mine', 'ETH_NET_0_1', 0), row('other', 'ETH_NET_0_1_READONLY', 1)],
    groups: [
      group('ETH_NET_0_1', { servedBy: [{ id: 'builtin:helios', key: 'ETH_NET_0_1_READONLY' }, { id: 'gone', key: 'ETH_NET_0_1_READONLY' }] }),
      group('ETH_NET_0_1_READONLY', { servedBy: [{ id: 'mine', key: 'ETH_NET_0_1' }] })
    ],
    gaps: []
  }

  it('is found among the rows of the page by the id and the stored key main sent, in the order main sent them, and left out when the page no longer holds it', () => {
    expect(servedRowsOf(snapshot, snapshot.groups[0] as IntegrationGroup).map((each) => [each.id, each.key])).toEqual([['builtin:helios', 'ETH_NET_0_1_READONLY']])
    expect(servedRowsOf(snapshot, snapshot.groups[1] as IntegrationGroup).map((each) => each.id)).toEqual(['mine'])
    expect(servedRowsOf(snapshot, group('IPFS_0_1'))).toEqual([])
  })

  it('is drawn under its own key by its stored key, and under another by a key of its own, so the keyboard and a drag find one element', () => {
    expect(placeKey(helios, { key: 'ETH_NET_0_1_READONLY' })).toBe(rowKey(helios))
    const shown = placeKey(helios, { key: 'ETH_NET_0_1' })
    expect(shown).not.toBe(rowKey(helios))
    expect(placeKey(helios, { key: 'BTC_NET_0_1' })).not.toBe(shown)
    expect(shown.startsWith(rowKey(helios))).toBe(true)
  })

  it('never takes a place that another stored row has under its own key', () => {
    const places = new Set<string>()
    for (const each of snapshot.groups) {
      for (const shown of [...rowsOf(snapshot, each), ...servedRowsOf(snapshot, each)]) {
        const place = placeKey(shown, each)
        expect(places.has(place), place).toBe(false)
        places.add(place)
      }
    }
    expect(places.size).toBe(5)
  })
})

describe('a row listed under a key it serves that is switched off', () => {
  const READONLY = 'ETH_NET_0_1_READONLY'
  const helios = (state: IntegrationRow['state'] = 'on'): IntegrationRow => row('builtin:helios', 'ETH_NET_0_1', 0, { state })
  const second = (state: IntegrationRow['state'] = 'on'): IntegrationRow => row('second', 'ETH_NET_0_1', 1, { state })
  /** What main sends: a row that is off is in no group's `servedBy`. */
  const sent = (rows: IntegrationRow[], serving: string[]): Snapshot => ({
    rows,
    groups: [group('ETH_NET_0_1'), group(READONLY, { servedBy: serving.map((id) => ({ id, key: 'ETH_NET_0_1' })) })],
    gaps: []
  })
  const listedIn = (snapshot: Snapshot): string[] => servedRowsOf(snapshot, snapshot.groups[1] as IntegrationGroup).map((each) => each.id)

  it('lists the same rows as main sends the first time and remembers them by group', () => {
    const first = keepServed(sent([helios(), second()], ['builtin:helios', 'second']), new Map())
    expect(listedIn(first.snapshot)).toEqual(['builtin:helios', 'second'])
    expect(first.listed.get(groupKeyOf(group(READONLY)))).toEqual([{ id: 'builtin:helios', key: 'ETH_NET_0_1' }, { id: 'second', key: 'ETH_NET_0_1' }])
  })

  it('keeps it in the group once its switch turns it off, in its place among the others, until the lists are forgotten', () => {
    const first = keepServed(sent([helios(), second()], ['builtin:helios', 'second']), new Map())
    const off = keepServed(sent([helios('off'), second()], ['second']), first.listed)
    expect(listedIn(off.snapshot)).toEqual(['builtin:helios', 'second'])
    expect(off.snapshot.groups[1]?.servedBy).toHaveLength(2)
    // Another change main announces: it stays, and it does not move below the row that still serves.
    const again = keepServed(sent([helios('off'), second()], ['second']), off.listed)
    expect(listedIn(again.snapshot)).toEqual(['builtin:helios', 'second'])
    // The page drawn from scratch lists only what serves.
    expect(listedIn(keepServed(sent([helios('off'), second()], ['second']), new Map()).snapshot)).toEqual(['second'])
  })

  it('is listed as it serves when its switch is turned back on, with no second copy of it', () => {
    const first = keepServed(sent([helios(), second()], ['builtin:helios', 'second']), new Map())
    const off = keepServed(sent([helios('off'), second()], ['second']), first.listed)
    const back = sent([helios(), second()], ['builtin:helios', 'second'])
    const on = keepServed(back, off.listed)
    expect(listedIn(on.snapshot)).toEqual(['builtin:helios', 'second'])
    expect(on.snapshot.groups[1]?.servedBy).toBe(back.groups[1]?.servedBy)
    expect(on.listed.get(groupKeyOf(group(READONLY)))).toHaveLength(2)
  })

  it('does not stay when it is on though main no longer lists it, or when the registry no longer holds it', () => {
    const first = keepServed(sent([helios(), second()], ['builtin:helios', 'second']), new Map())
    expect(listedIn(keepServed(sent([helios(), second()], ['second']), first.listed).snapshot)).toEqual(['second'])
    expect(listedIn(keepServed(sent([second()], ['second']), first.listed).snapshot)).toEqual(['second'])
  })

  it('keeps the place it was listed in among rows of an equal order stored under different keys', () => {
    // The order counts within a key, so a row of each key sits at 0 and main lists the two in the order the registry holds them.
    const tied = (a: IntegrationRow['state'], b: IntegrationRow['state']): Snapshot => ({
      rows: [row('a', 'K0', 0, { state: a }), row('b', 'K1', 0, { state: b })],
      groups: [group('K0'), group('K1'), group(READONLY, { servedBy: [...(a === 'on' ? [{ id: 'a', key: 'K0' }] : []), ...(b === 'on' ? [{ id: 'b', key: 'K1' }] : [])] })],
      gaps: []
    })
    const listed = (snapshot: Snapshot): string[] => servedRowsOf(snapshot, snapshot.groups[2] as IntegrationGroup).map((each) => each.id)
    const first = keepServed(tied('on', 'on'), new Map())
    expect(listed(first.snapshot)).toEqual(['a', 'b'])
    const aOff = keepServed(tied('off', 'on'), first.listed)
    expect(listed(aOff.snapshot)).toEqual(['a', 'b'])
    const bOff = keepServed(tied('on', 'off'), first.listed)
    expect(listed(bOff.snapshot)).toEqual(['a', 'b'])
    // Both off, and one back on: neither moves, whichever was switched first.
    const both = keepServed(tied('off', 'off'), aOff.listed)
    expect(listed(both.snapshot)).toEqual(['a', 'b'])
    expect(listed(keepServed(tied('off', 'on'), both.listed).snapshot)).toEqual(['a', 'b'])
    expect(listed(keepServed(tied('on', 'off'), both.listed).snapshot)).toEqual(['a', 'b'])
    // A row listed in the other order keeps it.
    const reversed = keepServed({ ...tied('on', 'on'), groups: [group('K0'), group('K1'), group(READONLY, { servedBy: [{ id: 'b', key: 'K1' }, { id: 'a', key: 'K0' }] })] }, new Map())
    expect(listed(reversed.snapshot)).toEqual(['b', 'a'])
    expect(listed(keepServed(tied('off', 'on'), reversed.listed).snapshot)).toEqual(['b', 'a'])
    expect(listed(keepServed(tied('on', 'off'), reversed.listed).snapshot)).toEqual(['b', 'a'])
  })

  it('does not list in a group a row it never listed, though that row is off', () => {
    const first = keepServed(sent([helios('off'), second()], ['second']), new Map())
    expect(listedIn(first.snapshot)).toEqual(['second'])
  })

  it('leaves the group of the key it is stored under as it is, which lists the row as its own', () => {
    const first = keepServed(sent([helios(), second()], ['builtin:helios']), new Map())
    const off = keepServed(sent([helios('off'), second()], []), first.listed)
    expect(rowsOf(off.snapshot, { type: 'network-node', key: 'ETH_NET_0_1' }).map((each) => [each.id, each.state])).toEqual([['builtin:helios', 'off'], ['second', 'on']])
    expect(off.snapshot.groups[0]?.servedBy).toEqual([])
  })
})

describe('the places of the load order the page holds', () => {
  const gathering = (id: string, key: string, order: number): IntegrationRow => row(id, key, order, { type: 'data-gathering' })

  it('are the rows, and each gap main keeps as an Off placeholder named for its record type', () => {
    const snapshot: Snapshot = {
      rows: [gathering('builtin:load-owner', 'contenthash', 0), gathering('builtin:load-https', 'https', 2)],
      groups: [],
      gaps: [{ id: 'builtin:no-source-arw', key: 'arw', order: 1 }, { id: 'builtin:no-source-magnet', key: 'magnet', order: 3 }]
    }
    const sources = loadSources(snapshot)
    expect(sources.map((each) => `${each.id}:${each.order}`)).toEqual(['builtin:load-owner:0', 'builtin:load-https:2', 'builtin:no-source-arw:1', 'builtin:no-source-magnet:3'])
    expect(sources.slice(2)).toMatchObject([{ name: 'Arweave', type: 'data-gathering', state: 'off', placeholder: true }, { name: 'Torrent', state: 'off', placeholder: true }])
    expect(sources[0]?.placeholder).toBeUndefined()
  })

  it('are only the rows before the page has any gap', () => {
    expect(loadSources({ rows: [], groups: [], gaps: [] })).toEqual([])
  })
})

describe('needsAttention', () => {
  it('is true for a row that needs setup or fails, and false for one that is off, starting or working', () => {
    const with_ = (extra: Partial<IntegrationRow>): Snapshot => ({ rows: [row('a', 'k', 0, extra)], groups: [], gaps: [] })
    expect(needsAttention(with_({ health: { status: 'needs-setup', reason: 'no node' } }))).toBe(true)
    expect(needsAttention(with_({ health: { status: 'failing', reason: 'x' } }))).toBe(true)
    expect(needsAttention(with_({ health: { status: 'starting' } }))).toBe(false)
    expect(needsAttention(with_({ state: 'off', health: { status: 'needs-ok', reason: 'new publisher' } }))).toBe(true)
    expect(needsAttention(with_({}))).toBe(false)
    expect(needsAttention(with_({ state: 'off', health: { status: 'needs-setup' } }))).toBe(false)
  })

  it('is true for a row Orivon turned off, off or not, since the Health view has a card for it', () => {
    const with_ = (extra: Partial<IntegrationRow>): Snapshot => ({ rows: [row('a', 'k', 0, extra)], groups: [], gaps: [] })
    expect(needsAttention(with_({ turnedOff: 'It sent addresses away.' }))).toBe(true)
    expect(needsAttention(with_({ state: 'off', health: { status: 'off' }, turnedOff: 'It sent addresses away.' }))).toBe(true)
  })

  it('is true while a file of the registry cannot be used, with no row at all', () => {
    expect(needsAttention({ rows: [], groups: [], gaps: [], blocked: 'Orivon cannot use the list of integrations you installed.' })).toBe(true)
    expect(needsAttention({ rows: [], groups: [], gaps: [] })).toBe(false)
  })
})

describe('records this version cannot read, in the Health view', () => {
  const kept = { origin: 'https://site.example', records: 2, words: 'two records are kept', confirm: 'Press again.' }

  it('need the person like a failing row does, though no row is listed for them', () => {
    expect(needsAttention({ rows: [], groups: [], gaps: [], kept: [kept] })).toBe(true)
    expect(needsAttention({ rows: [], groups: [], gaps: [], kept: [] })).toBe(false)
    expect(needsAttention({ rows: [], groups: [], gaps: [] })).toBe(false)
  })

  it('say after a set-aside how many records went, for which site, what was taken back, and where the copy of the file is', () => {
    expect(setAsideWords('https://site.example', 2, ['grants.set-aside-7.json'])).toBe('Set aside 2 records kept for https://site.example, and took back what the integrations they held were given. A copy of the file that held them is kept as grants.set-aside-7.json in the integrations folder of your profile.')
    expect(setAsideWords('https://site.example', 1, ['grants.set-aside-7.json'])).toContain('Set aside 1 record kept for')
    expect(setAsideWords('https://site.example', 1, ['grants.set-aside-7.json'])).toContain('held it')
  })

  it('say when what the site left behind could not be removed, and when not everything the records held could be taken back', () => {
    expect(setAsideWords('https://site.example', 1, ['c.json'], { release: 'stuck' })).toContain('tries again when it starts')
    expect(setAsideWords('https://site.example', 1, ['c.json'], { release: 'unfinished' })).toContain('does not try again when it starts')
    expect(setAsideWords('https://site.example', 1, ['c.json'], { release: 'released' })).not.toContain('left behind')
    expect(setAsideWords('https://site.example', 1, ['c.json'], { leftover: 'the choice' })).toContain('Not everything those integrations were given could be taken back')
    expect(setAsideWords('https://site.example', 2, ['grants.set-aside-7.json', 'installed.set-aside-7.json'])).toContain('Copies of the files that held them are kept as grants.set-aside-7.json and installed.set-aside-7.json in the integrations folder of your profile.')
  })

  it('list a copy by its file name and the time it was made', () => {
    expect(copyWords({ name: 'grants.set-aside-1700000000000.json', at: 1700000000000 })).toBe('grants.set-aside-1700000000000.json (2023-11-14 22:13 UTC)')
  })

  it('say in their own words why nothing was set aside, never of an integration', () => {
    expect(setAsideRefusalWords('not-saved')).toContain('records are still kept')
    expect(setAsideRefusalWords('unknown-entry')).toContain('No record')
    expect(setAsideRefusalWords('private-session')).toContain('normal window')
    expect(setAsideRefusalWords('list-unreadable')).toContain('Nothing was set aside')
    expect(setAsideRefusalWords('list-unreadable')).toContain('start with a new list')
    expect(setAsideRefusalWords('list-unreadable', 'Orivon cannot use builtins.json.')).toBe('Nothing was set aside. Orivon cannot use builtins.json.')
    expect(setAsideRefusalWords('half-set-aside', 'installed.set-aside-9.json')).toContain('installed.set-aside-9.json')
    expect(setAsideRefusalWords('half-set-aside', 'installed.set-aside-9.json')).toContain('Press Set aside again')
    expect(setAsideRefusalWords('something else')).toBe(refusalWords('something else'))
  })
})

describe('the cards of the Health view', () => {
  const snapshot = (rows: IntegrationRow[], groups: IntegrationGroup[] = []): Snapshot => ({ rows, groups, gaps: [] })

  it('has one card for each integration that is not working, whatever number of keys it answers', () => {
    const rows = [
      row('a', 'IPFS_0_1', 0, { health: { status: 'needs-setup', reason: 'no IPFS node' } }),
      row('a', 'SWARM_0_1', 0, { health: { status: 'needs-setup', reason: 'no IPFS node' } }),
      row('b', 'IPFS_0_1', 1)
    ]
    expect(problemRows(snapshot(rows)).map((each) => each.id)).toEqual(['a'])
    expect(problemRows(snapshot([row('b', 'k', 0), row('c', 'k', 1, { state: 'off', health: { status: 'off' } })]))).toEqual([])
  })

  it('has a card for a row that stands Off and needs setup, which is a row held Off for another row\'s sake, and none for one the person switched Off', () => {
    const held = row('node', 'IPFS_0_1', 0, { state: 'off', health: { status: 'needs-setup', reason: 'Turned off in Integrations, under Loading', heldOff: true } })
    expect(problemRows(snapshot([held, row('mine', 'k', 0, { state: 'off', health: { status: 'off' } })])).map((each) => each.id)).toEqual(['node'])
    expect(problemRows(snapshot([row('failed', 'k', 0, { state: 'off', health: { status: 'failing', reason: 'x', since: 1 } })]))).toEqual([])
  })

  it('lights no amber dot for a row held Off for another row\'s sake, which keeps its card and its words, and still lights one for a row that needs the person beside it', () => {
    const held = row('node', 'IPFS_0_1', 0, { state: 'off', health: { status: 'needs-setup', reason: 'Turned off in Integrations, under Loading', heldOff: true } })
    expect(problemRows(snapshot([held])).map((each) => each.id), 'the card stays').toEqual(['node'])
    expect(needsAttention(snapshot([held])), 'but nothing needs the person: their own row decides it').toBe(false)
    expect(needsAttention(snapshot([held, row('needy', 'k', 0, { health: { status: 'needs-setup', reason: 'x' } })]))).toBe(true)
    expect(needsAttention(snapshot([held, row('revoked', 'k', 1, { turnedOff: 'It sent addresses away.' })]))).toBe(true)
    expect(needsAttention(snapshot([held, row('failing', 'k', 2, { health: { status: 'failing', reason: 'y', since: 1 } })]))).toBe(true)
  })

  it('lists what Orivon turned off first, then what fails, then what needs setup', () => {
    const rows = [
      row('setup', 'k', 0, { health: { status: 'needs-setup', reason: 'x' } }),
      row('failing', 'k', 1, { health: { status: 'failing', reason: 'y', since: 1 } }),
      row('revoked', 'k', 2, { turnedOff: 'It sent addresses away.' })
    ]
    expect(problemRows(snapshot(rows)).map((each) => each.id)).toEqual(['revoked', 'failing', 'setup'])
  })

  it('names a card by the type in the words a person says', () => {
    expect(typeNoun('network-node')).toBe('Network node')
    expect(typeNoun('web3-score')).toBe('Web3 Score provider')
  })

  it('offers the built-in instead for an installed row that can go back, and Find one for a code nobody answers', () => {
    const installed = row('https://s.example#n', 'ETH_NET_0_1', 0, { builtIn: false, site: 's.example', health: { status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' } })
    const data = snapshot([installed, row('builtin:helios', 'ETH_NET_0_1', 1)], [group('ETH_NET_0_1', { canGoBack: true }), group('BTC_NET_0_1', { canGoBack: true })])
    const card = healthCard(installed, data, false, true, false)
    expect(card).toMatchObject({ typeWords: 'Network node', words: 'Needs setup: no Ethereum node', findCode: 'ETH_NET_0_1_READONLY', remove: false })
    expect(card.goBack.map((each) => each.key)).toEqual(['ETH_NET_0_1'])
    expect(card.since).toBeUndefined()
    expect(healthCard(installed, data, false, false, false).findCode).toBeNull()
  })

  it('offers no way back for a built-in, and says since when a row fails', () => {
    const builtIn = row('builtin:ipfs-node', 'IPFS_0_1', 0, { health: { status: 'failing', reason: 'It stopped', since: 1_700_000_000_000 } })
    const card = healthCard(builtIn, snapshot([builtIn], [group('IPFS_0_1', { canGoBack: true })]), false, true, false)
    expect(card).toMatchObject({ words: 'Failing: It stopped', since: 1_700_000_000_000, goBack: [], findCode: null, remove: false })
  })

  it('offers Report this problem on a row that fails and on one Orivon could not start, when the page can report', () => {
    const failing = row('https://s.example#n', 'k', 0, { builtIn: false, health: { status: 'failing', reason: 'did not answer 3 times', since: 1 } })
    const notStarted = row('https://s.example#m', 'k', 1, { builtIn: false, health: { status: 'needs-setup', reason: 'Could not start in the background', startFailed: true } })
    const data = snapshot([failing, notStarted], [])
    expect(healthCard(failing, data, false, true, true).report).toBe(true)
    expect(healthCard(notStarted, data, false, true, true)).toMatchObject({ report: true, words: 'Could not start in the background' })
    expect(healthCard(failing, data, false, true, false).report).toBe(false)
    expect(healthCard(notStarted, data, false, true, false).report).toBe(false)
  })

  it('offers no report on a row that waits for the person, whose setup is not Orivon\'s to report', () => {
    const waiting = row('https://s.example#n', 'k', 0, { builtIn: false, health: { status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' } })
    const keyless = row('https://s.example#m', 'k', 1, { builtIn: false, health: { status: 'needs-setup', reason: 'Waiting for a key' } })
    const publisher = row('https://s.example#p', 'k', 2, { builtIn: false, health: { status: 'needs-ok', reason: 'new publisher' } })
    const data = snapshot([waiting, keyless, publisher], [])
    for (const each of [waiting, keyless, publisher]) expect(healthCard(each, data, false, true, true).report).toBe(false)
  })

  it('offers no report on a row Orivon turned off, whatever it reported before', () => {
    const revoked = row('https://s.example#n', 'k', 0, { builtIn: false, turnedOff: 'It sent addresses away.', health: { status: 'failing', reason: 'x', since: 1 } })
    expect(healthCard(revoked, snapshot([revoked], []), false, true, true).report).toBe(false)
  })

  it('reads Turned off by Orivon with Remove and nothing else, for an installed row in a normal window', () => {
    const revoked = row('https://s.example#n', 'k', 0, { builtIn: false, turnedOff: 'It sent addresses away.', health: { status: 'needs-setup', reason: 'no node', code: 'X' } })
    const data = snapshot([revoked], [group('k', { canGoBack: true })])
    expect(healthCard(revoked, data, false, true, true)).toMatchObject({ words: 'Turned off by Orivon: It sent addresses away.', goBack: [], findCode: null, remove: true })
    expect(healthCard(revoked, data, true, true, true).remove).toBe(false)
    expect(healthCard({ ...revoked, builtIn: true }, data, false, true, true).remove).toBe(false)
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

  it('needs the person\'s yes for a move that puts a row above the engine row of a group the internet\'s DNS answers, and for no other', () => {
    const names = [row('a', 'k', 0), row('b', 'k', 1), row('engine', 'k', 2, { engine: true }), row('d', 'k', 3)]
    const dns = { ...group('k'), engineFirst: true as const }
    expect(movesAboveEngine(dns, names, 'd', 0)).toBe(true)
    expect(movesAboveEngine(dns, names, 'd', 2)).toBe(true)
    expect(movesAboveEngine(dns, names, 'd', 3)).toBe(false)
    expect(movesAboveEngine(dns, names, 'a', 1)).toBe(false)
    expect(movesAboveEngine(dns, names, 'engine', 3)).toBe(true)
    expect(movesAboveEngine(dns, names, 'engine', 2)).toBe(false)
    expect(movesAboveEngine(dns, names, 'engine', 0)).toBe(false)
    expect(movesAboveEngine(group('k'), names, 'd', 0)).toBe(false)
    expect(movesAboveEngine(dns, [row('a', 'k', 0), row('d', 'k', 1)], 'd', 0)).toBe(false)
    expect(movesAboveEngine(dns, names, 'nobody', 0)).toBe(false)
  })

  it('moving the engine row below a resolver is the same move as the resolver going above it', () => {
    const dns = { ...group('k'), engineFirst: true as const }
    expect(movesAboveEngine(dns, [row('engine', 'k', 0, { engine: true }), row('d', 'k', 1)], 'engine', 1)).toBe(true)
  })

  it('says in plain words what the integration will answer in place of the built-in engine, and how the engine looks names up', () => {
    expect(engineMoveWords('MINE', '.com')).toBe("MINE will answer names ending .com, in place of the built-in engine, which looks them up on the internet's DNS or lets your proxy or tunnel do it.")
    expect(engineMoveWords('MINE', '*')).toBe("MINE will answer every name no other resolver covers, in place of the built-in engine, which looks them up on the internet's DNS or lets your proxy or tunnel do it.")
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

  it('says that Orivon could not start a row in the reason alone, not as a setup the person owes', () => {
    expect(healthWords({ status: 'needs-setup', reason: 'Could not start in the background', startFailed: true })).toBe('Could not start in the background')
    expect(healthWords({ status: 'needs-setup', reason: 'Waiting for a key' })).toBe('Needs setup: Waiting for a key')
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

  it('offers no Make default in a private window on a Crypto, an AI agent or a protocol, which the browser refuses to replace there', () => {
    for (const type of ['crypto', 'ai-agent', 'protocol'] as const) {
      expect(offersMakeDefault(row('https://site.example#mine', 'NOSTR_0_1', 0, { type }), false)).toBe(true)
      expect(offersMakeDefault(row('https://site.example#mine', 'NOSTR_0_1', 0, { type }), true)).toBe(false)
    }
    expect(offersMakeDefault(row('https://site.example#mine', 'IPFS_0_1', 0, { type: 'dashboard' }), true)).toBe(true)
  })

  it('puts a refusal in words and never shows a code', () => {
    expect(refusalWords('private-session')).toBe('Integrations are added, removed and allowed in a normal window.')
    expect(refusalWords('built-in')).toContain('never removed')
    expect(refusalWords('not-switchable')).toBe('A payment is never available in a private window.')
    expect(refusalWords('not-saved')).toBe('That change could not be saved.')
    expect(refusalWords('last-web3-engine')).toBe('Turn on another Web3 engine first: the address bar always searches with one.')
    expect(refusalWords('last-web2-engine')).toBe('Turn on another Web2 engine first: the address bar always searches with one.')
    const noRoom = refusalWords('no-room')
    expect(noRoom).not.toBe(refusalWords('not-saved'))
    for (const part of ['Nothing was removed', 'no room left to keep safe the copies beside this one', 'not in the list may make room', 'move index.json out of the libraries folder of the profile and start it again']) expect(noRoom).toContain(part)
    expect(refusalWords('failed', 'This site declares no integrations')).toBe('This site declares no integrations')
    expect(refusalWords('declined')).toContain('Your dashboard stays as it was')
    expect(refusalWords('declined', 'Orivon Nostr stays as it was: you did not replace it.')).toBe('Orivon Nostr stays as it was: you did not replace it.')
    expect(refusalWords('wrong-state')).toBe('That could not be done.')
    expect(refusalWords('invalid-request', 'ipfs:// addresses cannot name a publisher, so no integration can be added from one.')).toBe('ipfs:// addresses cannot name a publisher, so no integration can be added from one.')
    expect(refusalWords('invalid-request')).toBe('That could not be done.')
    expect(refusalWords('list-unreadable', 'Orivon cannot use the list of integrations you installed (integrations/installed.json).')).toBe('Orivon cannot use the list of integrations you installed (integrations/installed.json).')
    expect(refusalWords('list-unreadable')).toContain('Integrations, Health says how')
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

describe('withIcons', () => {
  const icons = { a: 'data:image/png;base64,AAAA', 'builtin:x': 'data:image/png;base64,BBBB', toString: 'data:image/png;base64,CCCC' }

  it('sets the icon main vetted on every row of the integration it belongs to, and no other', () => {
    const rows = withIcons({ ...SNAPSHOT, icons }).rows
    expect(rows.filter((each) => each.iconUrl !== undefined).map((each) => `${each.id}/${each.key}`)).toEqual(['a/IPFS_0_1', 'a/SWARM_0_1'])
    expect(rows.find((each) => each.id === 'b')).not.toHaveProperty('iconUrl')
  })

  it('sets it on the rows a private window leaves out as well, never on a built-in among them', () => {
    const list: Snapshot = { ...SNAPSHOT, icons, leftOut: [row('a', 'account', 0, { type: 'account' }), row('builtin:x', 'account', 1, { type: 'account' })] }
    const left = withIcons(list).leftOut ?? []
    expect(left.map((each) => each.iconUrl)).toEqual([icons.a, undefined])
  })

  it('never sets one on a built-in, whatever the list says', () => {
    const list: Snapshot = { ...SNAPSHOT, rows: [row('builtin:x', 'IPFS_0_1', 0)], icons }
    expect(withIcons(list).rows[0]).not.toHaveProperty('iconUrl')
  })

  it('reads only the ids the list names, not what every object inherits', () => {
    const list: Snapshot = { ...SNAPSHOT, rows: [row('toString', 'k', 0), row('constructor', 'k', 0)], icons: {} }
    expect(withIcons(list).rows.some((each) => each.iconUrl !== undefined)).toBe(false)
  })

  it('is the snapshot itself when main sent no icons', () => {
    expect(withIcons(SNAPSHOT)).toBe(SNAPSHOT)
  })
})

describe('what a registry read says apart from its marks', () => {
  const asking = { level: null, why: 'asking' as const }

  it('is the same for two reads that differ only in the marks the rows wear', () => {
    const before: Snapshot = { ...SNAPSHOT, rows: SNAPSHOT.rows.map((each, at) => at === 0 ? { ...each, mark: asking } : each) }
    const after: Snapshot = { ...SNAPSHOT, rows: SNAPSHOT.rows.map((each, at) => at === 0 ? { ...each, mark: { level: 4 as const, by: 'Attila' } } : at === 1 ? { ...each, mark: asking } : each) }
    expect(shownWithoutMarks(before)).toBe(shownWithoutMarks(after))
    expect(shownWithoutMarks(before)).toBe(shownWithoutMarks(SNAPSHOT))
  })

  it('differs when anything else changes: a row\'s health, a group, a row more', () => {
    const base = shownWithoutMarks(SNAPSHOT)
    expect(shownWithoutMarks({ ...SNAPSHOT, rows: SNAPSHOT.rows.map((each, at) => at === 0 ? { ...each, health: { status: 'failing' as const } } : each) })).not.toBe(base)
    expect(shownWithoutMarks({ ...SNAPSHOT, groups: [group('IPFS_0_1', { canGoBack: true }), ...SNAPSHOT.groups.slice(1)] })).not.toBe(base)
    expect(shownWithoutMarks({ ...SNAPSHOT, rows: [...SNAPSHOT.rows, row('d', 'x', 1)] })).not.toBe(base)
    expect(shownWithoutMarks({ ...SNAPSHOT, blocked: 'a file cannot be used' })).not.toBe(base)
  })
})

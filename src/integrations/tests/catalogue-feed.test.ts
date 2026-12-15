import { describe, expect, it } from 'vitest'
import {
  CATALOGUE_FORMAT, FEED_READER, MAX_FEED_BYTES, MAX_FEED_ENTRIES, addableUrl, contentAddress, isNameAddress, matchCatalogues, parseCatalogueFeed, parseCatalogueFeedText, parseKeptFeedText, rankCandidates, serializeCatalogueFeed
} from '../catalogue-feed.js'
import type { Catalogue, CatalogueEntry, CatalogueFeed } from '../catalogue-feed.js'

const CID = `bafy${'a'.repeat(50)}`
const CID_B = `bafy${'b'.repeat(50)}`
const CID_C = `bafy${'c'.repeat(50)}`
const NOTHING = { codes: [], recordTypes: [], namespaces: [], types: [] }

const feedOf = (...entries: unknown[]): unknown => ({ format: CATALOGUE_FORMAT, name: 'Fixture', entries })
const entry = (address: string, provides: Partial<CatalogueEntry['provides']>, name = 'A node'): CatalogueEntry => ({ address, name, summary: '', provides: { ...NOTHING, ...provides } })
const catalogue = (id: string, ...entries: CatalogueEntry[]): Catalogue => ({ id, name: `Catalogue ${id}`, feed: { name: 'x', entries } })

describe('the address a feed is read by', () => {
  it('is the content identifier of the file, as ipfs://', () => {
    expect(contentAddress(`ipfs://${CID}`)).toEqual({ ok: true, cid: CID })
    expect(contentAddress(`ipfs://Qm${'1'.repeat(44)}`)).toEqual({ ok: true, cid: `Qm${'1'.repeat(44)}` })
  })

  it.each([
    ['an IPNS key', 'ipns://k51qzi5uqu5dh', 'ipns'],
    ['a web address', 'https://feed.example/list.json', 'web'],
    ['a plain http address', 'http://feed.example/list.json', 'web'],
    ['an ENS name', 'catalogue.eth', 'name'],
    ['a name under another top-level domain', 'catalogue.fixturens', 'name'],
    ['an ipfs:// name', 'ipfs://catalogue.orivonstack.eth', 'name'],
    ['a name under a top-level domain the browser keeps for itself', 'catalogue.example', 'invalid'],
    ['a name a URL parser refuses', 'xn--a.fixturens', 'invalid'],
    ['a CID with a path', `ipfs://${CID}/list.json`, 'invalid'],
    ['a short CID', 'ipfs://bafy', 'invalid'],
    ['nothing', '', 'invalid']
  ])('is refused for %s', (_what, address, why) => {
    expect(contentAddress(address)).toEqual({ ok: false, why })
  })
})

describe('the address a site is added from', () => {
  it('is the https origin of a name, and none for a content address', () => {
    expect(addableUrl('node.orivonstack.eth')).toBe('https://node.orivonstack.eth/')
    expect(addableUrl(`ipfs://${CID}`)).toBeUndefined()
    expect(addableUrl('https://node.fixturens')).toBeUndefined()
  })

  it('is the https origin of a name under any top-level domain, by its shape alone', () => {
    expect(addableUrl('node.fixturens')).toBe('https://node.fixturens/')
    expect(addableUrl('deep.node.fixturens')).toBe('https://deep.node.fixturens/')
    expect(addableUrl('node.xn--p1ai')).toBe('https://node.xn--p1ai/')
  })

  it.each([
    ['a single label', 'localhost'],
    ['an address of digits and dots', '127.0.0.1'],
    ['a name with a port', 'node.fixturens:8080'],
    ['a name with a path', 'node.fixturens/app'],
    ['a name with a hyphen at the end of a label', 'node-.fixturens'],
    ['a name with a hyphen at the start of a label', '-node.fixturens'],
    ['a label a URL parser refuses (invalid punycode)', 'xn--a.fixturens'],
    ['a name under a top-level domain the browser keeps for itself', 'node.example'],
    ['a name under localhost', 'node.localhost'],
    ['a name under a home-network domain', 'node.local'],
    ['a name of ten labels', 'a.b.c.d.e.f.g.h.i.fixturens'],
    ['a top-level domain that starts with a digit', 'node.1fixturens'],
    ['upper case', 'Node.fixturens'],
    ['a name past 253 characters', `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.${'e'.repeat(20)}.fixturens`],
    ['nothing', '']
  ])('is none for %s', (_what, address) => {
    expect(isNameAddress(address)).toBe(false)
    expect(addableUrl(address)).toBeUndefined()
  })
})

describe('parsing a feed', () => {
  it('reads the entries it knows, bounded and cleaned', () => {
    const parsed = parseCatalogueFeed(feedOf({ address: `ipfs://${CID}`, name: '  Bitcoin\n node ', summary: 'Reads the chain.', provides: { codes: ['BTC_NET_0_1'], recordTypes: ['arw'], namespaces: ['.sol'], types: ['network-node'] } }))
    expect(parsed).toEqual({ ok: true, feed: { name: 'Fixture', entries: [{ address: `ipfs://${CID}`, name: 'Bitcoin node', summary: 'Reads the chain.', provides: { codes: ['BTC_NET_0_1'], recordTypes: ['arw'], namespaces: ['.sol'], types: ['network-node'] } }] } })
  })

  it.each([
    ['a zero-width space', 'Pay\u200bPal'],
    ['a Braille blank', 'Pay\u2800Pal'],
    ['a Hangul filler', 'Pay\u3164Pal'],
    ['a right-to-left mark', 'Pay\u200fPal'],
    ['a non-joiner and a joiner', 'Pay\u200c\u200dPal']
  ])('keeps %s in a name and a summary as the feed wrote it, for whoever draws it to spell', (_name, written) => {
    const parsed = parseCatalogueFeed(feedOf({ address: `ipfs://${CID}`, name: written, summary: written }))
    expect(parsed.ok && parsed.feed.entries.map((item) => [item.name, item.summary])).toEqual([[written, written]])
  })

  it('reads a line break, a tab and a line separator as a space', () => {
    const parsed = parseCatalogueFeed(feedOf({ address: `ipfs://${CID}`, name: 'Pay\n\tPal\u2028Co', summary: 'Pay\r\nPal\u0085Co' }))
    expect(parsed.ok && parsed.feed.entries.map((item) => [item.name, item.summary])).toEqual([['Pay Pal Co', 'Pay Pal Co']])
  })

  it('counts a name in the code points the feed wrote', () => {
    const fits = parseCatalogueFeed(feedOf({ address: `ipfs://${CID}`, name: `${'n'.repeat(79)}\u200b` }))
    expect(fits.ok && fits.feed.entries[0]?.name).toBe(`${'n'.repeat(79)}\u200b`)
    const over = parseCatalogueFeed(feedOf({ address: `ipfs://${CID}`, name: `${'n'.repeat(80)}\u200b` }))
    expect(over.ok && over.feed.entries).toEqual([])
  })

  it('keeps 41 emoji in a name, which are 41 drawn characters and 82 UTF-16 units', () => {
    const name = '\u{1F600}'.repeat(41)
    const parsed = parseCatalogueFeed(feedOf({ address: `ipfs://${CID}`, name, summary: '\u{1F600}'.repeat(200) }))
    expect(parsed.ok && parsed.feed.entries.map((item) => [item.name, item.summary])).toEqual([[name, '\u{1F600}'.repeat(200)]])
    const over = parseCatalogueFeed(feedOf({ address: `ipfs://${CID}`, name: '\u{1F600}'.repeat(81) }))
    expect(over.ok && over.feed.entries).toEqual([])
  })

  it('shrinks runs of white space before it counts, and keeps a byte order mark at either end', () => {
    const spaced = parseCatalogueFeed(feedOf({ address: `ipfs://${CID}`, name: `  a${' \n\t '.repeat(60)}b  ` }))
    expect(spaced.ok && spaced.feed.entries[0]?.name).toBe('a b')
    const marked = parseCatalogueFeed(feedOf({ address: `ipfs://${CID}`, name: ' \ufeffa\ufeff ' }))
    expect(marked.ok && marked.feed.entries[0]?.name).toBe('\ufeffa\ufeff')
  })

  describe('a feed that is stored and read again', () => {
    const PERSIAN = `${'\u0645\u06cc\u200c\u062e\u0648'.repeat(3)}${'\u0627'.repeat(60)}`
    const entryFeed = (name: string, summary = ''): unknown => feedOf({ address: `ipfs://${CID}`, name, summary })

    it.each([
      ['a 75-character Persian feed name with 3 non-joiners', { format: CATALOGUE_FORMAT, name: PERSIAN, entries: [] }],
      ['an entry named by 40 letters each followed by a non-joiner', entryFeed('x\u200c'.repeat(40))],
      ['entries made of zero-width spaces', entryFeed('\u200b'.repeat(80), '\u200b'.repeat(280))]
    ])('comes back unchanged for %s', (_name, raw) => {
      const first = parseCatalogueFeed(raw)
      expect(first.ok).toBe(true)
      expect(first.ok && parseCatalogueFeedText(serializeCatalogueFeed(first.feed))).toEqual(first)
    })

    it('keeps a 75-character Persian feed name with its non-joiners, and an entry of 40 letters each followed by one', () => {
      expect([...PERSIAN]).toHaveLength(75)
      expect(parseCatalogueFeed({ format: CATALOGUE_FORMAT, name: PERSIAN, entries: [] })).toEqual({ ok: true, feed: { name: PERSIAN, entries: [] } })
      const parsed = parseCatalogueFeed(entryFeed('x\u200c'.repeat(40)))
      expect(parsed.ok && parsed.feed.entries.map((item) => item.name)).toEqual(['x\u200c'.repeat(40)])
    })

    it('comes back unchanged, and within the size a feed may be, for a feed full of zero-width spaces', () => {
      const entries = Array.from({ length: 1200 }, (_, index) => ({ address: `node${String(index)}.eth`, name: `n${'\u200b'.repeat(79)}`, summary: '\u200b'.repeat(280) }))
      const raw = feedOf(...entries)
      expect(JSON.stringify(raw).length).toBeLessThan(MAX_FEED_BYTES)
      const first = parseCatalogueFeed(raw)
      expect(first.ok && first.feed.entries).toHaveLength(1200)
      const text = first.ok ? serializeCatalogueFeed(first.feed) : ''
      expect(text.length).toBeLessThan(MAX_FEED_BYTES)
      expect(parseCatalogueFeedText(text)).toEqual(first)
    })
  })

  it.each([
    ['null', null],
    ['an array', []],
    ['another format', { format: 'orivon-catalogue/2', name: 'x', entries: [] }],
    ['no name', { format: CATALOGUE_FORMAT, entries: [] }],
    ['a name that is only spaces', { format: CATALOGUE_FORMAT, name: '   ', entries: [] }],
    ['a name over 80 characters', { format: CATALOGUE_FORMAT, name: 'n'.repeat(81), entries: [] }],
    ['no entries', { format: CATALOGUE_FORMAT, name: 'x' }],
    ['entries that are not a list', { format: CATALOGUE_FORMAT, name: 'x', entries: {} }]
  ])('refuses %s', (_what, value) => {
    expect(parseCatalogueFeed(value)).toMatchObject({ ok: false })
  })

  it('takes 2000 entries and refuses 2001', () => {
    const many = (count: number): unknown => feedOf(...Array.from({ length: count }, (_, index) => ({ address: `node${String(index)}.eth`, name: 'N' })))
    const accepted = parseCatalogueFeed(many(MAX_FEED_ENTRIES))
    expect(accepted.ok && accepted.feed.entries.length).toBe(MAX_FEED_ENTRIES)
    expect(parseCatalogueFeed(many(MAX_FEED_ENTRIES + 1))).toMatchObject({ ok: false })
  })

  it('refuses text over 1 MiB and text that is not JSON', () => {
    expect(parseCatalogueFeedText(' '.repeat(MAX_FEED_BYTES + 1))).toMatchObject({ ok: false, reason: 'the feed is larger than 1 MiB' })
    expect(parseCatalogueFeedText('{')).toMatchObject({ ok: false, reason: 'the feed is not JSON' })
  })

  it('leaves out an entry it cannot read and keeps the rest', () => {
    const parsed = parseCatalogueFeed(feedOf(
      { address: 'https://node.fixturens/app', name: 'A web address with a path' },
      { address: 'http://node.fixturens/', name: 'A plain http address' },
      { address: 'https://node.fixturens:8443/', name: 'A web address with a port' },
      { address: `ipfs://${CID}/path`, name: 'A path' },
      { address: 'node.example', name: 'A name under a top-level domain the browser keeps for itself' },
      { address: 'https://xn--a.fixturens/', name: 'A name a URL parser refuses' },
      { address: `ipfs://${CID}` },
      { address: `ipfs://${CID}`, name: 'x'.repeat(81) },
      { address: `ipfs://${CID}`, name: 'Too much', summary: 's'.repeat(281) },
      'text',
      { address: `ipfs://${CID_B}`, name: 'Kept' }
    ))
    expect(parsed.ok && parsed.feed.entries.map((item) => item.name)).toEqual(['Kept'])
  })

  it('reads a name written as ipfs://, https:// or bare as the name', () => {
    const parsed = parseCatalogueFeed(feedOf(
      { address: 'ipfs://node.orivonstack.eth', name: 'One' },
      { address: 'https://other.eth/', name: 'Two' },
      { address: 'third.eth', name: 'Three' },
      { address: 'THIRD.eth', name: 'Upper case' },
      { address: 'node.orivonstack.eth', name: 'Again' }
    ))
    expect(parsed.ok && parsed.feed.entries.map((item) => item.address)).toEqual(['node.orivonstack.eth', 'other.eth', 'third.eth'])
  })

  it('reads a name under any top-level domain, however the feed wrote it, and leaves it to the browser to say whether a resolver serves it', () => {
    const parsed = parseCatalogueFeed(feedOf(
      { address: 'node.fixturens', name: 'Bare' },
      { address: 'ipfs://other.fixturens', name: 'As ipfs' },
      { address: 'https://third.fixturens/', name: 'Over https' },
      { address: 'fourth.eth', name: 'Dot eth' }
    ))
    expect(parsed.ok && parsed.feed.entries.map((item) => item.address)).toEqual(['node.fixturens', 'other.fixturens', 'third.fixturens', 'fourth.eth'])
  })

  it('keeps the first of two entries at one address', () => {
    const parsed = parseCatalogueFeed(feedOf({ address: `ipfs://${CID}`, name: 'First' }, { address: `ipfs://${CID}`, name: 'Second' }))
    expect(parsed.ok && parsed.feed.entries.map((item) => item.name)).toEqual(['First'])
  })

  it('drops values that are not codes, record types, namespaces or integration types, and bounds each list at 16', () => {
    const parsed = parseCatalogueFeed(feedOf({
      address: `ipfs://${CID}`,
      name: 'N',
      provides: {
        codes: ['btc_net', 'BTC_NET_0_1', 'BTC_NET_0_1', ...Array.from({ length: 20 }, (_, index) => `C${String(index)}_0_1`)],
        recordTypes: ['Arw', 'arw', 7],
        namespaces: ['sol', '.sol', '..x'],
        types: ['network-node', 'sponsored']
      }
    }))
    const provides = parsed.ok ? parsed.feed.entries[0]?.provides : undefined
    expect(provides?.codes).toHaveLength(16)
    expect(provides?.codes[0]).toBe('BTC_NET_0_1')
    expect(provides?.recordTypes).toEqual(['arw'])
    expect(provides?.namespaces).toEqual(['.sol'])
    expect(provides?.types).toEqual(['network-node'])
  })

  it('copies no field the format does not define, so a feed cannot carry a payment or a ranking into a match', () => {
    const parsed = parseCatalogueFeed({ ...(feedOf({ address: `ipfs://${CID}`, name: 'N', sponsored: true, paid: 100, rank: 1, boost: 9, provides: { codes: ['BTC_NET_0_1'], weight: 5 } }) as object), sponsor: 'x' })
    expect(parsed.ok && JSON.stringify(parsed.feed)).not.toMatch(/sponsor|paid|rank|boost|weight/)
    expect(parsed.ok && Object.keys(parsed.feed.entries[0]!).sort()).toEqual(['address', 'name', 'provides', 'summary'])
  })

  it('parses what it serialised to the same feed', () => {
    const feed: CatalogueFeed = { name: 'Round', entries: [entry(`ipfs://${CID}`, { codes: ['BTC_NET_0_1'] }), entry('node.eth', { recordTypes: ['arw'] })] }
    expect(parseCatalogueFeedText(serializeCatalogueFeed(feed))).toEqual({ ok: true, feed })
  })

  describe('a kept file', () => {
    const feed: CatalogueFeed = { name: 'Kept', entries: [entry('node.eth', { codes: ['BTC_NET_0_1'] })] }

    it('names the reader that made it, and is read back as made by this one', () => {
      expect(JSON.parse(serializeCatalogueFeed(feed))).toMatchObject({ format: CATALOGUE_FORMAT, reader: FEED_READER })
      expect(parseKeptFeedText(serializeCatalogueFeed(feed))).toEqual({ ok: true, feed, current: true })
    })

    it('is read back as made by an earlier reader when it names none or another one, and the feed is still read', () => {
      const earlier = { format: CATALOGUE_FORMAT, name: 'Kept', entries: feed.entries }
      expect(parseKeptFeedText(JSON.stringify(earlier))).toEqual({ ok: true, feed, current: false })
      expect(parseKeptFeedText(JSON.stringify({ ...earlier, reader: FEED_READER - 1 }))).toEqual({ ok: true, feed, current: false })
      expect(parseKeptFeedText(JSON.stringify({ ...earlier, reader: String(FEED_READER) }))).toEqual({ ok: true, feed, current: false })
    })

    it('is refused as a feed is, and the mark of a feed a publisher wrote is no mark: only a kept file is read for it', () => {
      expect(parseKeptFeedText('{')).toMatchObject({ ok: false, reason: 'the feed is not JSON' })
      expect(parseKeptFeedText(' '.repeat(MAX_FEED_BYTES + 1))).toMatchObject({ ok: false })
      expect(parseCatalogueFeed({ ...(feedOf() as object), reader: FEED_READER })).toEqual({ ok: true, feed: { name: 'Fixture', entries: [] } })
    })
  })
})

describe('the package an entry offers', () => {
  const named = (address: string, name: string, value: unknown): unknown => ({ address, name, package: value })
  const read = (...entries: unknown[]): readonly CatalogueEntry[] => { const parsed = parseCatalogueFeed(feedOf(...entries)); if (!parsed.ok) throw new Error('refused'); return parsed.feed.entries }

  it('is kept when it is a package name, and dropped, with the entry kept, when it is not', () => {
    const entries = read(named(`ipfs://${CID}`, 'A', 'com.example.app'), named(`ipfs://${CID_B}`, 'B', 'Com.Example'), named(`ipfs://${CID_C}`, 'C', 5), { address: 'plain.eth', name: 'D' })
    expect(entries.map((each) => each.package)).toEqual(['com.example.app', undefined, undefined, undefined])
    expect(entries.map((each) => 'package' in each)).toEqual([true, false, false, false])
  })

  it('comes back unchanged when a feed is stored and read again', () => {
    const parsed = parseCatalogueFeed(feedOf(named(`ipfs://${CID}`, 'A', 'com.example.app')))
    if (!parsed.ok) throw new Error('refused')
    expect(parseCatalogueFeed(JSON.parse(serializeCatalogueFeed(parsed.feed)))).toEqual(parsed)
  })

  it('is what a query for the package matches, by its exact name, in the order of the catalogues', () => {
    const one = { ...entry(`ipfs://${CID}`, {}), package: 'com.example.app' }
    const other = { ...entry(`ipfs://${CID_B}`, { types: ['network-node'] }), package: 'com.example.app.extra' }
    const second = { ...entry('node.eth', {}), package: 'com.example.app' }
    expect(matchCatalogues([catalogue('a', other, one), catalogue('b', second)], { package: 'com.example.app' }).map((found) => `${found.catalogue.id}:${found.entry.address}`)).toEqual([`a:ipfs://${CID}`, 'b:node.eth'])
    expect(matchCatalogues([catalogue('a', one)], { package: 'com.example' })).toEqual([])
    expect(matchCatalogues([catalogue('a', entry(`ipfs://${CID}`, { codes: ['BTC_NET_0_1'] }))], { package: 'com.example.app' })).toEqual([])
  })
})

describe('matching a need', () => {
  const nodes = catalogue('a', entry(`ipfs://${CID}`, { codes: ['BTC_NET_0_1'] }, 'Bitcoin node'), entry('arweave.eth', { recordTypes: ['arw'], types: ['data-gathering'] }, 'Arweave'), entry('sol.eth', { namespaces: ['.sol'] }, 'Solana names'))

  it('finds an entry by the code it provides, by the rules of standard codes', () => {
    expect(matchCatalogues([nodes], { code: 'BTC_NET_0_1' }).map((c) => c.entry.name)).toEqual(['Bitcoin node'])
    expect(matchCatalogues([nodes], { code: 'BTC_NET_0_2' })).toEqual([])
    expect(matchCatalogues([catalogue('b', entry('n.eth', { codes: ['ETH_NET_0_1_READONLY'] }))], { code: 'ETH_NET_0_1_READONLY' })).toHaveLength(1)
  })

  it('finds an entry by record type, namespace and integration type', () => {
    expect(matchCatalogues([nodes], { recordType: 'arw' }).map((c) => c.entry.name)).toEqual(['Arweave'])
    expect(matchCatalogues([nodes], { namespace: '.sol' }).map((c) => c.entry.name)).toEqual(['Solana names'])
    expect(matchCatalogues([nodes], { type: 'data-gathering' }).map((c) => c.entry.name)).toEqual(['Arweave'])
    expect(matchCatalogues([nodes], { recordType: 'magnet' })).toEqual([])
  })

  it('lists the catalogues in the order given, then each feed in its own order, and an address once', () => {
    const first = catalogue('first', entry('one.eth', { codes: ['BTC_NET_0_1'] }, 'One'), entry('two.eth', { codes: ['BTC_NET_0_1'] }, 'Two'))
    const second = catalogue('second', entry('two.eth', { codes: ['BTC_NET_0_1'] }, 'Two again'), entry('three.eth', { codes: ['BTC_NET_0_1'] }, 'Three'))
    const found = matchCatalogues([second, first], { code: 'BTC_NET_0_1' })
    expect(found.map((c) => [c.catalogue.id, c.entry.name])).toEqual([['second', 'Two again'], ['second', 'Three'], ['first', 'One']])
  })

  it('names the catalogue by the row, not by what the feed calls itself', () => {
    const row: Catalogue = { id: 'row', name: 'Row name', feed: { name: 'Orivon Featured', entries: [entry('one.eth', { codes: ['BTC_NET_0_1'] })] } }
    expect(matchCatalogues([row], { code: 'BTC_NET_0_1' })[0]?.catalogue).toEqual({ id: 'row', name: 'Row name' })
  })
})

describe('ranking the candidates', () => {
  const first = catalogue('first', entry(`ipfs://${CID}`, { codes: ['X_0_1'] }, 'Low'), entry(`ipfs://${CID_B}`, { codes: ['X_0_1'] }, 'High'), entry(`ipfs://${CID_C}`, { codes: ['X_0_1'] }, 'Unrated'))
  const second = catalogue('second', entry('later.eth', { codes: ['X_0_1'] }, 'Later'))
  const levels: Record<string, number> = { [`ipfs://${CID}`]: 1, [`ipfs://${CID_B}`]: 4, 'later.eth': 4 }

  it('puts the person\'s first catalogue first, and the better score first inside it', () => {
    const ranked = rankCandidates(matchCatalogues([first, second], { code: 'X_0_1' }), (address) => levels[address])
    expect(ranked.map((c) => c.entry.name)).toEqual(['High', 'Low', 'Unrated', 'Later'])
  })

  it('keeps the feed\'s order for equal scores', () => {
    const ranked = rankCandidates(matchCatalogues([first], { code: 'X_0_1' }), () => 2)
    expect(ranked.map((c) => c.entry.name)).toEqual(['Low', 'High', 'Unrated'])
  })

  it('does not reorder a better score of a later catalogue ahead of an earlier one', () => {
    const ranked = rankCandidates(matchCatalogues([second, first], { code: 'X_0_1' }), (address) => levels[address])
    expect(ranked[0]?.entry.name).toBe('Later')
  })
})

import { describe, expect, it } from 'vitest'
import type { Catalogue, CatalogueEntry } from '../../../integrations/catalogue-feed.js'
import { createCatalogueService, MAX_OFFERED } from '../catalogue-service.js'
import type { ScoreLevel } from '../catalogue-service.js'

const at = (letter: string): string => `ipfs://bafy${letter.repeat(50)}`
const entry = (address: string, name: string, codes = ['BTC_NET_0_1'], recordTypes: string[] = []): CatalogueEntry => ({ address, name, summary: '', provides: { codes, recordTypes, namespaces: [], types: [] } })
const catalogue = (id: string, ...entries: CatalogueEntry[]): Catalogue => ({ id, name: `Row ${id}`, feed: { name: id, entries } })

function rig (catalogues: Catalogue[], levels: Record<string, ScoreLevel | null | undefined> = {}, levelOf?: (address: string) => Promise<ScoreLevel | null | undefined>, scoreWaitMs?: number, serves: (name: string) => boolean = () => true) {
  const asked: string[] = []
  let refreshed = 0
  const found: string[] = []
  const sourced: Array<readonly [string, object | undefined]> = []
  const service = createCatalogueService({
    feeds: { catalogues: () => Promise.resolve(catalogues), refresh: () => { refreshed += 1; return Promise.resolve() } },
    serves,
    levelOf: levelOf ?? ((address) => { asked.push(address); return Promise.resolve(levels[address]) }),
    findOne: (code) => { found.push(code); return Promise.resolve() },
    findSource: (recordType, caller) => { sourced.push([recordType, caller]); return Promise.resolve() },
    ...(scoreWaitMs === undefined ? {} : { scoreWaitMs })
  })
  return { service, asked, found, sourced, refreshed: () => refreshed }
}

describe('the candidates for a need', () => {
  it('matches locally and asks for the score of the entries that matched, by their address alone', async () => {
    const { service, asked } = rig([catalogue('a', entry(at('a'), 'Node'), entry(at('b'), 'Other', ['ETH_NET_0_1']))])
    const found = await service.candidates({ code: 'BTC_NET_0_1' })
    expect(found.map((candidate) => candidate.entry.name)).toEqual(['Node'])
    expect(asked).toEqual([at('a')])
  })

  it('puts the better score first inside a catalogue, and an entry that is not rated after the rated', async () => {
    const { service } = rig([catalogue('a', entry(at('a'), 'Low'), entry(at('b'), 'High'), entry(at('c'), 'Unrated'))], { [at('a')]: 1, [at('b')]: 4, [at('c')]: null })
    expect((await service.candidates({ code: 'BTC_NET_0_1' })).map((candidate) => [candidate.entry.name, candidate.level])).toEqual([['High', 4], ['Low', 1], ['Unrated', null]])
  })

  it('lists an entry whose score could not be read, and one whose lookup threw', async () => {
    const { service } = rig(
      [catalogue('a', entry(at('a'), 'Silent'), entry(at('b'), 'Broken'))], {},
      (address) => address === at('b') ? Promise.reject(new Error('down')) : Promise.resolve(undefined)
    )
    const found = await service.candidates({ code: 'BTC_NET_0_1' })
    expect(found.map((candidate) => [candidate.entry.name, candidate.level])).toEqual([['Silent', undefined], ['Broken', undefined]])
  })

  it('lists an entry unrated when its score is not in within the wait, and does not hold the answer for it', async () => {
    const { service } = rig(
      [catalogue('a', entry(at('a'), 'Quick'), entry(at('b'), 'Slow'))], {},
      (address) => address === at('b') ? new Promise(() => {}) : Promise.resolve(3),
      20
    )
    const found = await service.candidates({ code: 'BTC_NET_0_1' })
    expect(found.map((candidate) => [candidate.entry.name, candidate.level])).toEqual([['Quick', 3], ['Slow', undefined]])
  })

  it('offers five by default, and looks up no more than twelve scores', async () => {
    const many = Array.from({ length: 30 }, (_, index) => entry(`ipfs://bafy${String.fromCharCode(97 + index)}${'x'.repeat(49)}`, `Node ${String(index)}`))
    const { service, asked } = rig([catalogue('a', ...many)])
    expect(await service.candidates({ code: 'BTC_NET_0_1' })).toHaveLength(MAX_OFFERED)
    expect(asked).toHaveLength(12)
    expect(await service.candidates({ code: 'BTC_NET_0_1' }, { limit: 2 })).toHaveLength(2)
  })

  it('leaves out the entries a caller refuses before any score is asked for', async () => {
    const { service, asked } = rig([catalogue('a', entry(at('a'), 'By content'), entry('node.eth', 'By name'))])
    const found = await service.candidates({ code: 'BTC_NET_0_1' }, { only: (item) => item.address.endsWith('.eth') })
    expect(found.map((candidate) => candidate.entry.name)).toEqual(['By name'])
    expect(asked).toEqual(['node.eth'])
  })

  describe('an entry at a name', () => {
    /** The names a fixture resolver serves: whatever is under `.fixturens`, and `.eth`; no other top-level domain. */
    const served = (name: string): boolean => name.endsWith('.fixturens') || name.endsWith('.eth')

    it('is offered and rated when the name is under a top-level domain a resolver serves, whichever it is', async () => {
      const { service, asked } = rig([catalogue('a', entry('node.fixturens', 'Fixture node'), entry('node.eth', 'Eth node'))], { 'node.fixturens': 3, 'node.eth': 2 }, undefined, undefined, served)
      const found = await service.candidates({ code: 'BTC_NET_0_1' })
      expect(found.map((candidate) => [candidate.entry.name, candidate.level])).toEqual([['Fixture node', 3], ['Eth node', 2]])
      expect(asked.sort()).toEqual(['node.eth', 'node.fixturens'])
    })

    it('is neither rated nor offered when no resolver serves the name, and the entry stays in the catalogue', async () => {
      const entries = [entry('node.nobody', 'Nobody serves it'), entry('node.fixturens', 'Served'), entry(at('a'), 'By content')]
      const { service, asked } = rig([catalogue('a', ...entries)], {}, undefined, undefined, served)
      expect((await service.candidates({ code: 'BTC_NET_0_1' })).map((candidate) => candidate.entry.name)).toEqual(['Served', 'By content'])
      expect(asked.sort()).toEqual([at('a'), 'node.fixturens'])
      expect(asked).not.toContain('node.nobody')
    })

    it('is offered when a resolver that serves it appears, and left out again when it goes: the one service follows a change', async () => {
      const entries = [entry('node.nobody', 'Appears later'), entry('node.fixturens', 'Served'), entry(at('a'), 'By content')]
      const servedNow = new Set(['node.fixturens'])
      const { service, asked } = rig([catalogue('a', ...entries)], {}, undefined, undefined, (name) => servedNow.has(name))
      const names = async (): Promise<string[]> => (await service.candidates({ code: 'BTC_NET_0_1' })).map((candidate) => candidate.entry.name)
      expect(await names()).toEqual(['Served', 'By content'])
      expect(asked).not.toContain('node.nobody')
      servedNow.add('node.nobody')
      expect(await names()).toEqual(['Appears later', 'Served', 'By content'])
      expect(asked).toContain('node.nobody')
      servedNow.delete('node.nobody')
      servedNow.delete('node.fixturens')
      expect(await names()).toEqual(['By content'])
    })

    it('says whether an address is offered now, as a row chosen later asks: a content address always, a name while a resolver serves it', () => {
      const servedNow = new Set(['node.fixturens'])
      const { service } = rig([], {}, undefined, undefined, (name) => servedNow.has(name))
      expect([service.serves('node.fixturens'), service.serves('node.nobody'), service.serves(at('a'))]).toEqual([true, false, true])
      servedNow.clear()
      expect(service.serves('node.fixturens')).toBe(false)
    })

    it('does not use up one of the twelve scores the matches are looked up for', async () => {
      const unserved = Array.from({ length: 20 }, (_, index) => entry(`node${String(index)}.nobody`, `Unserved ${String(index)}`))
      const { service, asked } = rig([catalogue('a', ...unserved, entry('node.fixturens', 'Served'))], {}, undefined, undefined, served)
      expect((await service.candidates({ code: 'BTC_NET_0_1' })).map((candidate) => candidate.entry.name)).toEqual(['Served'])
      expect(asked).toEqual(['node.fixturens'])
    })

    it('asks the resolvers about the name as the entry wrote it, and about no entry at a content address', async () => {
      const names: string[] = []
      const { service } = rig([catalogue('a', entry(at('a'), 'By content'), entry('node.fixturens', 'Served'))], {}, undefined, undefined, (name) => { names.push(name); return true })
      await service.candidates({ code: 'BTC_NET_0_1' })
      expect(names).toEqual(['node.fixturens'])
    })
  })

  it('keeps a score from reordering the person\'s catalogues', async () => {
    const { service } = rig([catalogue('first', entry(at('a'), 'Mine')), catalogue('second', entry(at('b'), 'Better'))], { [at('a')]: 1, [at('b')]: 4 })
    expect((await service.candidates({ code: 'BTC_NET_0_1' })).map((candidate) => candidate.entry.name)).toEqual(['Mine', 'Better'])
  })

  it('answers nothing for a need no entry provides', async () => {
    const { service } = rig([catalogue('a', entry(at('a'), 'Node'))])
    expect(await service.candidates({ recordType: 'arw' })).toEqual([])
  })

  it('matches a record type by what the entries say they gather, and no entry for another', async () => {
    const { service } = rig([catalogue('a', entry('arweave.eth', 'Arweave gateway', [], ['arw']), entry('torrent.eth', 'Torrent client', [], ['magnet']), entry('node.eth', 'Node'))])
    expect((await service.candidates({ recordType: 'arw' })).map((candidate) => candidate.entry.name)).toEqual(['Arweave gateway'])
    expect((await service.candidates({ recordType: 'magnet' })).map((candidate) => candidate.entry.name)).toEqual(['Torrent client'])
    expect(await service.candidates({ recordType: 'bzz' })).toEqual([])
  })

  it('opens the sheet for a record type in the tab that asked', async () => {
    const { service, sourced } = rig([])
    const caller = { window: () => undefined, stillOn: () => true }
    await service.findSource('arw', caller)
    await service.findSource('magnet')
    expect(sourced).toEqual([['arw', caller], ['magnet', undefined]])
  })

  it('refreshes the feeds and opens the sheet for a code', async () => {
    const { service, refreshed, found } = rig([])
    await service.refresh()
    await service.findOne('BTC_NET_0_1')
    expect(refreshed()).toBe(1)
    expect(found).toEqual(['BTC_NET_0_1'])
  })
})

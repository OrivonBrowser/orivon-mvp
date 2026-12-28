import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CATALOGUE_FORMAT, FEED_READER } from '../../../integrations/catalogue-feed.js'
import type { CatalogueFeed } from '../../../integrations/catalogue-feed.js'
import type { FetchedJson } from '../../browsing/score-provider-client.js'
import { createCatalogueFeeds, FEEDS_DIR } from '../catalogue-feeds.js'
import type { CatalogueRow } from '../catalogue-feeds.js'
import { profile } from './support.js'

const CID = `bafy${'a'.repeat(50)}`
const CID_B = `bafy${'b'.repeat(50)}`
const body = (name = 'Fixture', ...addresses: string[]): unknown => ({ format: CATALOGUE_FORMAT, name, entries: addresses.map((address) => ({ address, name: `At ${address}`, provides: { codes: ['BTC_NET_0_1'] } })) })
const row = (id: string, address: string, on = true): CatalogueRow => ({ id, name: `Row ${id}`, on, source: { address } })
const ok = (value: unknown): FetchedJson => ({ kind: 'ok', body: value })
const folderOf = (userData: string): string => join(userData, 'integrations', FEEDS_DIR)

function rig (rows: CatalogueRow[], answer: (url: string) => FetchedJson = () => ok(body('Fixture', 'one.eth'))) {
  const userData = profile()
  const asked: string[] = []
  const log = vi.fn()
  const clock = { now: 1_000 }
  const make = (data: string | null = userData): ReturnType<typeof createCatalogueFeeds> => createCatalogueFeeds({
    userData: data,
    rows: () => rows,
    fetchJson: (url) => { asked.push(url); return Promise.resolve(answer(url)) },
    now: () => clock.now,
    log
  })
  return { userData, asked, log, clock, make, rows }
}

describe('reading the feeds ahead of a need', () => {
  it('fetches the feed of a row by its address, keeps it in the profile and offers it', async () => {
    const { make, asked, userData } = rig([row('a', `ipfs://${CID}`)])
    const feeds = make()
    expect(await feeds.catalogues()).toEqual([])
    await feeds.refresh()
    expect(asked).toEqual([`ipfs://${CID}`])
    expect(existsSync(join(folderOf(userData), `${CID}.json`))).toBe(true)
    const [catalogue] = await feeds.catalogues()
    expect(catalogue).toMatchObject({ id: 'a', name: 'Row a' })
    expect(catalogue?.feed.entries.map((entry) => entry.address)).toEqual(['one.eth'])
  })

  it('does not fetch again while the declared identifier is held, in this run or in a later one', async () => {
    const { make, asked } = rig([row('a', `ipfs://${CID}`)])
    await make().refresh()
    await make().refresh()
    await make().refresh()
    expect(asked).toHaveLength(1)
    const later = make()
    expect((await later.catalogues())[0]?.feed.entries).toHaveLength(1)
    expect(asked).toHaveLength(1)
  })

  it('fetches a different identifier when a row declares another one, and drops the file no row declares', async () => {
    const { make, asked, rows, userData } = rig([row('a', `ipfs://${CID}`)])
    const feeds = make()
    await feeds.refresh()
    rows[0] = row('a', `ipfs://${CID_B}`)
    await feeds.refresh()
    expect(asked).toEqual([`ipfs://${CID}`, `ipfs://${CID_B}`])
    expect(readdirSync(folderOf(userData))).toEqual([`${CID_B}.json`])
  })

  it('keeps the file of a row that is off, and fetches nothing for it', async () => {
    const { make, asked, userData } = rig([row('a', `ipfs://${CID}`)])
    await make().refresh()
    const off = rig([row('a', `ipfs://${CID}`, false)])
    const feeds = off.make(userData)
    await feeds.refresh()
    expect(off.asked).toEqual([])
    expect(await feeds.catalogues()).toEqual([])
    expect(readdirSync(folderOf(userData))).toEqual([`${CID}.json`])
    expect(asked).toHaveLength(1)
  })

  it.each([
    ['an IPNS key', 'ipns://k51qzi5uqu5dh'],
    ['a web address', 'https://feed.example/list.json'],
    ['an ENS name', 'catalogue.eth'],
    ['a content identifier with a path', `ipfs://${CID}/list.json`]
  ])('never asks for a feed at %s', async (_what, address) => {
    const { make, asked } = rig([row('a', address)])
    const feeds = make()
    await feeds.refresh()
    expect(asked).toEqual([])
    expect(await feeds.catalogues()).toEqual([])
  })

  it('keeps nothing from an answer that is not a catalogue, and waits before asking again', async () => {
    const { make, asked, clock, userData } = rig([row('a', `ipfs://${CID}`)], () => ok({ format: 'other' }))
    const feeds = make()
    await feeds.refresh()
    await feeds.refresh()
    expect(asked).toHaveLength(1)
    expect(existsSync(folderOf(userData))).toBe(false)
    clock.now += 10 * 60_000 + 1
    await feeds.refresh()
    expect(asked).toHaveLength(2)
  })

  it('treats a failed fetch like that and offers nothing', async () => {
    const { make, asked } = rig([row('a', `ipfs://${CID}`)], () => ({ kind: 'failed', reason: 'down' }))
    const feeds = make()
    await feeds.refresh()
    await feeds.refresh()
    expect(asked).toHaveLength(1)
    expect(await feeds.catalogues()).toEqual([])
  })

  it('refuses an answer over 1 MiB', async () => {
    const huge = { format: CATALOGUE_FORMAT, name: 'Big', entries: [{ address: 'one.eth', name: 'x', summary: 's'.repeat(2_000_000) }] }
    const { make, userData } = rig([row('a', `ipfs://${CID}`)], () => ok(huge))
    const feeds = make()
    await feeds.refresh()
    expect(await feeds.catalogues()).toEqual([])
    expect(existsSync(folderOf(userData))).toBe(false)
  })

  describe('a file an earlier reader kept', () => {
    const keptFile = (userData: string): string => join(folderOf(userData), `${CID}.json`)
    const earlierReaderKept = (userData: string, ...addresses: string[]): void => {
      mkdirSync(folderOf(userData), { recursive: true })
      // What a reader kept before the mark: the parsed feed alone, short of the entries that reader could not read.
      writeFileSync(keptFile(userData), JSON.stringify(body('Fixture', ...addresses)))
    }
    const addressesOf = async (feeds: ReturnType<typeof createCatalogueFeeds>): Promise<string[]> => ((await feeds.catalogues())[0]?.feed.entries ?? []).map((entry) => entry.address)

    it('is offered as it is, then fetched again, and the file kept after is this reader\'s: a later run asks for nothing', async () => {
      const { make, asked, userData } = rig([row('a', `ipfs://${CID}`)], () => ok(body('Fixture', 'one.eth', 'node.fixturens')))
      earlierReaderKept(userData, 'one.eth')
      const feeds = make()
      expect(await addressesOf(feeds)).toEqual(['one.eth'])
      expect(asked).toEqual([])
      await feeds.refresh()
      expect(asked).toEqual([`ipfs://${CID}`])
      expect(await addressesOf(feeds)).toEqual(['one.eth', 'node.fixturens'])
      expect(JSON.parse(readFileSync(keptFile(userData), 'utf8'))).toMatchObject({ reader: FEED_READER })
      const later = make()
      await later.refresh()
      expect(asked).toHaveLength(1)
      expect(await addressesOf(later)).toEqual(['one.eth', 'node.fixturens'])
    })

    it('goes on being offered while the fetch fails, and is asked for again after the wait', async () => {
      let up = false
      const { make, asked, clock, userData } = rig([row('a', `ipfs://${CID}`)], () => up ? ok(body('Fixture', 'one.eth', 'node.fixturens')) : { kind: 'failed', reason: 'down' })
      earlierReaderKept(userData, 'one.eth')
      const feeds = make()
      await feeds.refresh()
      await feeds.refresh()
      expect(asked).toHaveLength(1)
      expect(await addressesOf(feeds)).toEqual(['one.eth'])
      up = true
      clock.now += 10 * 60_000 + 1
      await feeds.refresh()
      expect(asked).toHaveLength(2)
      expect(await addressesOf(feeds)).toEqual(['one.eth', 'node.fixturens'])
    })

    it('is offered as it is when what is fetched is no catalogue, and the file is left', async () => {
      const { make, asked, userData } = rig([row('a', `ipfs://${CID}`)], () => ok({ format: 'other' }))
      earlierReaderKept(userData, 'one.eth')
      const feeds = make()
      await feeds.refresh()
      expect(asked).toHaveLength(1)
      expect(await addressesOf(feeds)).toEqual(['one.eth'])
      expect(JSON.parse(readFileSync(keptFile(userData), 'utf8'))).not.toHaveProperty('reader')
    })

    it('is not fetched while its row is off, and is dropped with the row that declared it', async () => {
      const { make, asked, rows, userData } = rig([row('a', `ipfs://${CID}`, false)])
      earlierReaderKept(userData, 'one.eth')
      const feeds = make()
      await feeds.refresh()
      expect(asked).toEqual([])
      rows[0] = row('a', `ipfs://${CID_B}`)
      await feeds.refresh()
      expect(readdirSync(folderOf(userData))).toEqual([`${CID_B}.json`])
    })

    it('is read again at once in a private session, which keeps and reads no file', async () => {
      const { make, asked, userData } = rig([row('a', `ipfs://${CID}`)])
      earlierReaderKept(userData, 'one.eth')
      const feeds = make(null)
      await feeds.refresh()
      expect(asked).toHaveLength(1)
      expect(readFileSync(keptFile(userData), 'utf8')).not.toContain('reader')
    })
  })

  it('fetches again a kept file that has been damaged', async () => {
    const { make, asked, userData } = rig([row('a', `ipfs://${CID}`)])
    mkdirSync(folderOf(userData), { recursive: true })
    writeFileSync(join(folderOf(userData), `${CID}.json`), '{"format": "orivon-catalogue/1", "name": "x", "entries": 4}')
    const feeds = make()
    await feeds.refresh()
    expect(asked).toEqual([`ipfs://${CID}`])
    expect((await feeds.catalogues())[0]?.feed.entries).toHaveLength(1)
  })

  it('lists the catalogues of the rows that are on in the order of the rows, a built-in\'s feed from memory', async () => {
    const memory: CatalogueFeed = { name: 'Orivon Featured', entries: [] }
    const { make } = rig([{ id: 'builtin:featured', name: 'Orivon Featured', on: true, source: { feed: memory } }, row('a', `ipfs://${CID}`), row('b', `ipfs://${CID_B}`, false)])
    const feeds = make()
    await feeds.refresh()
    expect((await feeds.catalogues()).map((catalogue) => catalogue.id)).toEqual(['builtin:featured', 'a'])
  })

  it('keeps and reads nothing in a private session', async () => {
    const { make, asked, userData } = rig([row('a', `ipfs://${CID}`)])
    const feeds = make(null)
    await feeds.refresh()
    expect(asked).toHaveLength(1)
    expect(existsSync(folderOf(userData))).toBe(false)
    expect((await feeds.catalogues())[0]?.feed.entries).toHaveLength(1)
  })

  it('reads a row added while a refresh runs', async () => {
    const rows: CatalogueRow[] = [row('a', `ipfs://${CID}`)]
    let release: (() => void) | undefined
    const asked: string[] = []
    const feeds = createCatalogueFeeds({
      userData: profile(),
      rows: () => rows,
      fetchJson: async (url) => { asked.push(url); if (asked.length === 1) await new Promise<void>((resolve) => { release = resolve }); return ok(body('Fixture', 'one.eth')) },
      log: () => {}
    })
    const first = feeds.refresh()
    await vi.waitFor(() => { expect(release).toBeDefined() })
    rows.push(row('b', `ipfs://${CID_B}`))
    const second = feeds.refresh()
    release?.()
    await Promise.all([first, second])
    expect(asked).toEqual([`ipfs://${CID}`, `ipfs://${CID_B}`])
  })
})

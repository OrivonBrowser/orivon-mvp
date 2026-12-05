// What `orivon.fetch` tells a page about bytes whose only check is the word of an installed reader: `checked` holds only while the person's Web3 Score providers do not rate that reader
// Level 1, asked on each read (`reader-word.ts` holds the rule, `page-fetch.ts` applies it to the verifier's answer).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECKED_BY_HEADER, LOADED_UNDER_HEADER } from '../../../loader/fetch/content-root.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { errorPageHeaders } from '../../../protocols/verifier-host/serve/error-pages.js'
import { setSiteRoutes } from '../../route/site-routes.js'
import { readerWordCounts } from '../../verifier/reader-word.js'
import type { SourceRating } from '../../browsing/site-trust.js'
import { CID, page, text, world } from './page-fetch-world.test-helpers.js'

vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: () => false }))
vi.mock('../../route/outside-dns.js', () => ({ isNameOutsideDns: (host: string) => host.endsWith('.alt') }))

beforeEach(() => {
  setSiteRoutes({ profileFor: () => undefined })
  NAME_ROUTER.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'a', state: 'on' }] }])
})
afterEach(() => {
  setSiteRoutes(undefined)
  NAME_ROUTER.setGroups([])
})

const READER = 'https://reader.example#ipfs@ipfs'
/** What the verifier answers for bytes the reader's word checked. */
const byReader = (): Response => page('bytes', { headers: { [LOADED_UNDER_HEADER]: 'checked', [CHECKED_BY_HEADER]: encodeURIComponent(READER) } })
/** The rating the providers give the reader now, which a test moves between reads. */
function rated (): { rating: SourceRating, readerCounts: (row: string) => Promise<boolean>, asked: string[] } {
  const state = { rating: 'not rated' as SourceRating, asked: [] as string[] }
  return Object.defineProperties({ asked: state.asked, readerCounts: async (row: string) => { state.asked.push(row); return await readerWordCounts(row, async () => state.rating) } }, {
    rating: { get: () => state.rating, set: (value: SourceRating) => { state.rating = value } }
  }) as ReturnType<typeof rated>
}

describe('orivon.fetch and the rating of the reader whose word checked the bytes', () => {
  it('is checked when nobody rated the reader, since an unrated reader lends what it lends a page', async () => {
    const providers = rated()
    const web = world(byReader, { readerCounts: providers.readerCounts })
    const result = await web.pageFetch({ input: 'vitalik.eth' })
    expect(result.head.checked).toBe(true)
    expect(await text(result.body)).toBe('bytes')
    expect(providers.asked).toEqual([READER])
  })

  it('is not checked when a provider rates the reader Level 1, though the bytes are the ones it was asked for', async () => {
    const providers = rated()
    providers.rating = { level: 1, by: 'a provider' }
    const web = world(byReader, { readerCounts: providers.readerCounts })
    const result = await web.pageFetch({ input: 'vitalik.eth' })
    expect(result.head).toMatchObject({ status: 200, checked: false })
    expect(await text(result.body)).toBe('bytes')
  })

  it('is checked for a reader rated Level 2, 3 or 4', async () => {
    for (const level of [2, 3, 4] as const) {
      const providers = rated()
      providers.rating = { level, by: 'a provider' }
      expect((await world(byReader, { readerCounts: providers.readerCounts }).pageFetch({ input: 'vitalik.eth' })).head.checked, `Level ${String(level)}`).toBe(true)
    }
  })

  it('takes the rating of each read as it stands: a reader that moves to Level 1 between two reads checks only the first', async () => {
    const providers = rated()
    providers.rating = { level: 4, by: 'a provider' }
    const web = world(byReader, { readerCounts: providers.readerCounts })
    expect((await web.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(true)
    providers.rating = { level: 1, by: 'a provider' }
    expect((await web.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(false)
    providers.rating = 'not rated'
    expect((await web.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(true)
  })

  it('holds the 404 for a path the content lacks to the same rating, since the reader vouched for the root', async () => {
    const providers = rated()
    const gone = (): Response => new Response('gone', { status: 404, headers: errorPageHeaders('not-found', { servedRoot: CID, checkedBy: READER, loadedUnder: 'checked' }) })
    const web = world(gone, { readerCounts: providers.readerCounts })
    expect((await web.pageFetch({ input: 'vitalik.eth/missing' })).head).toMatchObject({ status: 404, checked: true })
    providers.rating = { level: 1, by: 'a provider' }
    expect((await web.pageFetch({ input: 'vitalik.eth/missing' })).head).toMatchObject({ status: 404, checked: false })
  })

  it('does not call the 404 of a reader the verifier already drops checked: the host names no reader for a word that does not count, and says so on the page', async () => {
    const providers = rated()
    providers.rating = { level: 1, by: 'a provider' }
    // What the host sends when its own question about the reader was answered Level 1: the root, no reader, and the word the 200s of that mount carry.
    const gone = (): Response => new Response('gone', { status: 404, headers: errorPageHeaders('not-found', { servedRoot: CID, loadedUnder: 'unchecked-https' }) })
    const result = await world(gone, { readerCounts: providers.readerCounts }).pageFetch({ input: 'vitalik.eth/missing' })
    expect(result.head).toMatchObject({ status: 404, checked: false })
    expect(providers.asked).toEqual([])
  })

  it('asks no one about bytes Orivon hashed itself, and about no answer the front did not decide content', async () => {
    const providers = rated()
    providers.rating = { level: 1, by: 'a provider' }
    const hashed = world(() => page('x', { headers: { [LOADED_UNDER_HEADER]: 'checked' } }), { readerCounts: providers.readerCounts })
    expect((await hashed.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(true)
    const thirdParty = world(byReader, { readerCounts: providers.readerCounts })
    thirdParty.decision = 'address'
    expect((await thirdParty.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(false)
    expect(providers.asked).toEqual([])
  })

  it('never says checked for a reader the verifier named in a way that is no row', async () => {
    const providers = rated()
    const web = world(() => page('x', { headers: { [LOADED_UNDER_HEADER]: 'checked', [CHECKED_BY_HEADER]: '%E0%A4%A' } }), { readerCounts: providers.readerCounts })
    expect((await web.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(false)
    expect(providers.asked).toEqual([])
  })
})

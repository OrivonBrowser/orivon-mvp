import { describe, expect, it } from 'vitest'
import type { CatalogueIntegration, SearchIntegration } from '../../../contracts/index.js'
import type { FetchedJson } from '../../browsing/score-provider-client.js'
import { servedFeedUrl } from '../catalogue-feed-url.js'
import { checkCatalogueFeed, checkSearchTemplate } from '../provider-checks.js'
import type { ProviderCheckDeps } from '../provider-checks.js'

function depsOver (files: Record<string, FetchedJson | 'hang'>, answerMs = 50): ProviderCheckDeps {
  return {
    answerMs,
    fetchJson: async (url) => {
      const file = files[url] ?? { kind: 'missing' as const }
      return file === 'hang' ? await new Promise<FetchedJson>(() => {}) : file
    }
  }
}

const served = (body: unknown): FetchedJson => ({ kind: 'ok', body })

/** The site that offers the catalogue. */
const SITE = 'https://shop.example'

describe('checkCatalogueFeed', () => {
  const FEED = `ipfs://bafy${'f'.repeat(50)}`
  const catalogue: CatalogueIntegration = { type: 'catalogue', id: 'cat', name: 'Cat', feed: FEED }
  const feed = (body: unknown): ProviderCheckDeps => depsOver({ [servedFeedUrl(FEED)]: served(body) })

  it('passes a feed in the catalogue format', async () => {
    expect(await checkCatalogueFeed(catalogue, feed({ format: 'orivon-catalogue/1', name: 'Cat', entries: [{ address: 'node.eth', name: 'A node' }] }), SITE)).toEqual({ ok: true })
  })

  it.each([
    ['another format', { format: 'x/1', name: 'x', entries: [] }],
    ['no name', { format: 'orivon-catalogue/1', entries: [] }],
    ['no entries', { format: 'orivon-catalogue/1', name: 'x' }],
    ['too many entries', { format: 'orivon-catalogue/1', name: 'x', entries: Array.from({ length: 2001 }, () => ({ address: 'a.eth', name: 'b' })) }],
    ['a list', []]
  ])('refuses a feed with %s', async (_what, body) => {
    expect(await checkCatalogueFeed(catalogue, feed(body), SITE)).toMatchObject({ ok: false, refusal: { code: 'feed-unreadable' } })
  })

  it('refuses a feed that is not there', async () => {
    expect(await checkCatalogueFeed(catalogue, depsOver({}), SITE)).toMatchObject({ ok: false, refusal: { code: 'feed-unreadable' } })
  })

  it('refuses a feed that does not answer within the time it has, and one whose read ends with an error', async () => {
    expect(await checkCatalogueFeed(catalogue, depsOver({ [servedFeedUrl(FEED)]: 'hang' }, 20), SITE)).toMatchObject({ ok: false, refusal: { code: 'feed-unreadable' } })
    expect(await checkCatalogueFeed(catalogue, { fetchJson: () => Promise.reject(new Error('socket hang up')) }, SITE)).toMatchObject({ ok: false, refusal: { code: 'feed-unreadable' } })
  })

  it.each([
    ['an IPNS key', 'ipns://k51qzi5uqu5dh'],
    ['a web address', 'https://feed.example/list.json'],
    ['an ENS name', 'catalogue.eth'],
    ['a name under another top-level domain', 'catalogue.sol']
  ])('refuses a feed at %s without asking for it', async (_what, address) => {
    const asked: string[] = []
    const deps: ProviderCheckDeps = { fetchJson: (url) => { asked.push(url); return Promise.resolve(served({ format: 'orivon-catalogue/1', name: 'x', entries: [] })) } }
    expect(await checkCatalogueFeed({ ...catalogue, feed: address }, deps, SITE)).toMatchObject({ ok: false, refusal: { code: 'feed-not-content-addressed' } })
    expect(asked).toEqual([])
  })
})

describe('checkSearchTemplate', () => {
  const engine = (url: string): SearchIntegration => ({ type: 'search', id: 's', name: 'S', url })

  it('passes an https address, or one of a protocol Orivon opens, with the query in it, and refuses any other', () => {
    for (const url of ['https://search.example/?q=%s', 'ipfs://search.eth/#/search?q=%s', 'unclaimed://search/?q=%s']) expect(checkSearchTemplate(engine(url)), url).toEqual({ ok: true })
    for (const url of ['https://search.example/?q=', 'http://search.example/?q=%s', 'https://%s.example/', 'https://user:pw@search.example/?q=%s', 'orivon://settings/?q=%s', 'ipfs://search.eth/']) {
      expect(checkSearchTemplate(engine(url))).toMatchObject({ ok: false, refusal: { code: 'bad-search' } })
    }
  })
})

import { describe, expect, it } from 'vitest'
import type { CatalogueIntegration, SearchIntegration, Web3ScoreIntegration } from '../../../contracts/index.js'
import type { FetchedJson } from '../../browsing/score-provider-client.js'
import { servedFeedUrl } from '../catalogue-feed-url.js'
import { checkCatalogueFeed, checkScoreProvider, checkSearchTemplate } from '../provider-checks.js'
import type { ProviderCheckDeps } from '../provider-checks.js'

const BASE = 'https://score.example'
const provider: Web3ScoreIntegration = { type: 'web3-score', id: 'score', name: 'Score', address: BASE }
const descriptor = { standard: 'orivon-web3-score/1', name: 'Score', bucketHexChars: 1 }
const bucket = (subject: string): unknown => ({ standard: 'orivon-web3-score/1', subject, bucket: '0', entries: [] })

function depsOver (files: Record<string, FetchedJson | 'hang'>, asked: string[] = [], answerMs = 50): ProviderCheckDeps {
  return {
    isDevEthName: () => false,
    answerMs,
    fetchJson: async (url) => {
      asked.push(url)
      const file = files[url] ?? { kind: 'missing' as const }
      return file === 'hang' ? await new Promise<FetchedJson>(() => {}) : file
    }
  }
}

const served = (body: unknown): FetchedJson => ({ kind: 'ok', body })
const FULL = {
  [`${BASE}/provider.json`]: served(descriptor),
  [`${BASE}/website/0.json`]: served(bucket('website')),
  [`${BASE}/operation/0.json`]: served(bucket('operation')),
  [`${BASE}/integration/0.json`]: served(bucket('integration'))
}

describe('checkScoreProvider', () => {
  it('passes a provider that answers in the format, reading one bucket of each output', async () => {
    const asked: string[] = []
    expect(await checkScoreProvider(provider, depsOver(FULL, asked))).toEqual({ ok: true })
    expect(asked).toEqual([`${BASE}/provider.json`, `${BASE}/website/0.json`, `${BASE}/operation/0.json`, `${BASE}/integration/0.json`])
  })

  it('reads only the outputs it declares', async () => {
    const asked: string[] = []
    await checkScoreProvider({ ...provider, outputs: ['website'] }, depsOver(FULL, asked))
    expect(asked).toEqual([`${BASE}/provider.json`, `${BASE}/website/0.json`])
  })

  it('refuses an integration bucket that is not in the format, naming the output, and reads it when the provider declares it', async () => {
    const files = { ...FULL, [`${BASE}/integration/0.json`]: served({ standard: 'orivon-web3-score/1', subject: 'website', bucket: '0', entries: [] }) }
    expect(await checkScoreProvider(provider, depsOver(files))).toMatchObject({ ok: false, refusal: { code: 'provider-malformed', words: expect.stringContaining('integration files') } })
    const asked: string[] = []
    await checkScoreProvider({ ...provider, outputs: ['integration'] }, depsOver(FULL, asked))
    expect(asked).toEqual([`${BASE}/provider.json`, `${BASE}/integration/0.json`])
  })

  it('passes a provider that holds nothing in a bucket', async () => {
    expect(await checkScoreProvider(provider, depsOver({ [`${BASE}/provider.json`]: served(descriptor) }))).toEqual({ ok: true })
  })

  it('finds the files a web3-score-manager build publishes in score/', async () => {
    const files = { [`${BASE}/score/provider.json`]: served(descriptor) }
    expect(await checkScoreProvider(provider, depsOver(files))).toEqual({ ok: true })
  })

  it.each([
    ['no description', {}, `${BASE}/provider.json does not exist`],
    ['a server that fails', { [`${BASE}/provider.json`]: { kind: 'failed', reason: 'down' } satisfies FetchedJson }, 'down'],
    ['a description that is not the format', { [`${BASE}/provider.json`]: served({ standard: 'something/1' }) }, `${BASE}/provider.json is not a Web3 Score provider description`],
    ['a description with a bucket size the format does not allow', { [`${BASE}/provider.json`]: served({ ...descriptor, bucketHexChars: 3 }) }, `${BASE}/provider.json is not a Web3 Score provider description`]
  ])('refuses %s as a provider that did not answer, and says what it met', async (_what, files, met) => {
    expect(await checkScoreProvider(provider, depsOver(files))).toEqual({ ok: false, refusal: { code: 'provider-silent', words: 'This score provider did not answer.', detail: met } })
  })

  it('refuses a provider that does not answer within the time it has', async () => {
    const result = await checkScoreProvider(provider, depsOver({ [`${BASE}/provider.json`]: 'hang' }, [], 20))
    expect(result).toMatchObject({ ok: false, refusal: { code: 'provider-silent', detail: 'nothing answered within 0 s' } })
  })

  it('ends at once on a read that answered it could not reach the provider, long before the time it has', async () => {
    const lines: string[] = []
    const reason = `${BASE}/provider.json could not be reached.`
    const deps: ProviderCheckDeps = { ...depsOver({ [`${BASE}/provider.json`]: { kind: 'failed', reason, transient: true } }, [], 60_000), log: (line) => { lines.push(line) } }
    const began = Date.now()
    expect(await checkScoreProvider(provider, deps)).toEqual({ ok: false, refusal: { code: 'provider-silent', words: 'This score provider did not answer.', detail: reason } })
    expect(Date.now() - began).toBeLessThan(5_000)
    expect(lines).toEqual([expect.stringMatching(new RegExp(`^\\[integrations\\] score provider check of ${BASE}: refused provider-silent in \\d+ ms \\(${reason.replace(/\./g, '\\.')}\\)$`))])
  })

  it('never passes a provider whose read ended with an error, and says so', async () => {
    const deps: ProviderCheckDeps = { isDevEthName: () => false, fetchJson: () => Promise.reject(new Error('socket hang up')) }
    expect(await checkScoreProvider(provider, { ...deps, log: () => {} })).toMatchObject({ ok: false, refusal: { code: 'provider-silent', detail: 'a read ended with an error: Error: socket hang up' } })
  })

  it('says in one line how a check that passed ended, and how long it took', async () => {
    const lines: string[] = []
    expect(await checkScoreProvider(provider, { ...depsOver(FULL), log: (line) => { lines.push(line) } })).toEqual({ ok: true })
    expect(lines).toEqual([expect.stringMatching(new RegExp(`^\\[integrations\\] score provider check of ${BASE}: answered in \\d+ ms$`))])
  })

  it('refuses an address that cannot be opened', async () => {
    expect(await checkScoreProvider({ ...provider, address: 'not an address' }, depsOver(FULL))).toMatchObject({ ok: false, refusal: { code: 'provider-silent' } })
  })

  it('refuses a bucket that is not in the format, naming the output', async () => {
    const files = { ...FULL, [`${BASE}/operation/0.json`]: served({ standard: 'orivon-web3-score/1', subject: 'operation', bucket: '7', entries: [] }) }
    expect(await checkScoreProvider(provider, depsOver(files))).toEqual({ ok: false, refusal: { code: 'provider-malformed', words: 'This score provider\'s operation files are not in the Web3 Score format.' } })
  })

  it('refuses a bucket whose fetch fails', async () => {
    const files = { ...FULL, [`${BASE}/website/0.json`]: { kind: 'failed', reason: 'reset' } satisfies FetchedJson }
    expect(await checkScoreProvider(provider, depsOver(files))).toMatchObject({ ok: false, refusal: { code: 'provider-silent' } })
  })
})

describe('checkCatalogueFeed', () => {
  const FEED = `ipfs://bafy${'f'.repeat(50)}`
  const catalogue: CatalogueIntegration = { type: 'catalogue', id: 'cat', name: 'Cat', feed: FEED }
  const feed = (body: unknown): ProviderCheckDeps => depsOver({ [servedFeedUrl(FEED)]: served(body) })

  it('passes a feed in the catalogue format', async () => {
    expect(await checkCatalogueFeed(catalogue, feed({ format: 'orivon-catalogue/1', name: 'Cat', entries: [{ address: 'node.eth', name: 'A node' }] }))).toEqual({ ok: true })
  })

  it.each([
    ['another format', { format: 'x/1', name: 'x', entries: [] }],
    ['no name', { format: 'orivon-catalogue/1', entries: [] }],
    ['no entries', { format: 'orivon-catalogue/1', name: 'x' }],
    ['too many entries', { format: 'orivon-catalogue/1', name: 'x', entries: Array.from({ length: 2001 }, () => ({ address: 'a.eth', name: 'b' })) }],
    ['a list', []]
  ])('refuses a feed with %s', async (_what, body) => {
    expect(await checkCatalogueFeed(catalogue, feed(body))).toMatchObject({ ok: false, refusal: { code: 'feed-unreadable' } })
  })

  it('refuses a feed that is not there', async () => {
    expect(await checkCatalogueFeed(catalogue, depsOver({}))).toMatchObject({ ok: false, refusal: { code: 'feed-unreadable' } })
  })

  it.each([
    ['an IPNS key', 'ipns://k51qzi5uqu5dh'],
    ['a web address', 'https://feed.example/list.json'],
    ['an ENS name', 'catalogue.eth'],
    ['a name under another top-level domain', 'catalogue.sol']
  ])('refuses a feed at %s without asking for it', async (_what, address) => {
    const asked: string[] = []
    const deps: ProviderCheckDeps = { fetchJson: (url) => { asked.push(url); return Promise.resolve(served({ format: 'orivon-catalogue/1', name: 'x', entries: [] })) }, isDevEthName: () => false }
    expect(await checkCatalogueFeed({ ...catalogue, feed: address }, deps)).toMatchObject({ ok: false, refusal: { code: 'feed-not-content-addressed' } })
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

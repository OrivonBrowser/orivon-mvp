import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_CHOICES_PER_SITE, MAX_CHOICE_SITES, createOnTheFlyChoices } from '../on-the-fly-choices.js'
import type { OnTheFlyChoice } from '../on-the-fly-choices.js'

const SITE = 'https://bisq.eth'
const HASH = 'a'.repeat(64)

const choice = (declarationId: string, extra: Partial<OnTheFlyChoice> = {}): OnTheFlyChoice =>
  ({ origin: SITE, declarationId, declarationHash: HASH, name: `Price ${declarationId}`, codes: ['BTC_PRICE_0_1'], ...extra })
const fileIn = (): string => join(mkdtempSync(join(tmpdir(), 'orivon-otf-')), 'integrations', 'on-the-fly.json')

describe('the integrations chosen to run on the fly', () => {
  it('keeps a choice for a site, replaces it for the same declaration and lists them in the order made', () => {
    const store = createOnTheFlyChoices(null)
    expect(store.put(choice('a'))).toBe(true)
    expect(store.put(choice('b'))).toBe(true)
    expect(store.put(choice('a', { name: 'Renamed' }))).toBe(true)
    expect(store.ofSite(SITE).map((each) => [each.declarationId, each.name])).toEqual([['b', 'Price b'], ['a', 'Renamed']])
    expect(store.get(SITE, 'b')?.declarationHash).toBe(HASH)
    expect(store.get(SITE, 'missing')).toBeUndefined()
    expect(store.sites()).toEqual([SITE])
  })

  it('refuses a choice it would not read back', () => {
    const store = createOnTheFlyChoices(null)
    expect(store.put(choice('a', { declarationHash: 'short' }))).toBe(false)
    expect(store.put(choice('a', { name: '' }))).toBe(false)
    expect(store.put(choice('a', { codes: [] }))).toBe(false)
    expect(store.put(choice('a', { codes: ['not a code'] }))).toBe(false)
    expect(store.put(choice('bad id!'))).toBe(false)
    expect(store.put(choice('a', { origin: 'https://bisq.eth/path' }))).toBe(false)
    expect(store.put(choice('a', { origin: 'ftp://bisq.eth' }))).toBe(false)
    expect(store.put(choice('a', { keys: [''] }))).toBe(false)
    expect(store.sites()).toEqual([])
  })

  it('forgets one integration, a whole site, or everything', () => {
    const store = createOnTheFlyChoices(null)
    store.put(choice('a'))
    store.put(choice('b'))
    store.put(choice('c', { origin: 'https://other.eth' }))
    store.forget(SITE, 'a')
    expect(store.ofSite(SITE).map((each) => each.declarationId)).toEqual(['b'])
    store.forget(SITE)
    expect(store.ofSite(SITE)).toEqual([])
    expect(store.sites()).toEqual(['https://other.eth'])
    store.forget('https://unknown.eth')
    store.forgetAll()
    expect(store.sites()).toEqual([])
  })

  it('keeps no more than a bounded number of integrations for a site, and of sites, dropping the oldest', () => {
    const store = createOnTheFlyChoices(null)
    for (let index = 0; index < MAX_CHOICES_PER_SITE + 3; index += 1) store.put(choice(`d${index}`))
    expect(store.ofSite(SITE)).toHaveLength(MAX_CHOICES_PER_SITE)
    expect(store.get(SITE, 'd0')).toBeUndefined()
    expect(store.get(SITE, `d${MAX_CHOICES_PER_SITE + 2}`)).toBeDefined()
    const many = createOnTheFlyChoices(null)
    for (let index = 0; index < MAX_CHOICE_SITES + 2; index += 1) many.put(choice('a', { origin: `https://site${index}.eth` }))
    expect(many.sites()).toHaveLength(MAX_CHOICE_SITES)
    expect(many.ofSite('https://site0.eth')).toEqual([])
    expect(many.ofSite(`https://site${MAX_CHOICE_SITES + 1}.eth`)).toHaveLength(1)
  })

  it('writes a file of its own, reads it back, and writes nothing in a private session', async () => {
    const path = fileIn()
    const store = createOnTheFlyChoices(path)
    expect(store.persistent).toBe(true)
    store.put(choice('a', { keys: ['eth'] }))
    await store.flush()
    const reopened = createOnTheFlyChoices(path)
    expect(reopened.ofSite(SITE)).toEqual([choice('a', { keys: ['eth'] })])
    reopened.forget(SITE)
    await reopened.flush()
    expect(createOnTheFlyChoices(path).sites()).toEqual([])

    const privateStore = createOnTheFlyChoices(null)
    expect(privateStore.persistent).toBe(false)
    privateStore.put(choice('a'))
    await privateStore.flush()
    expect(privateStore.ofSite(SITE)).toHaveLength(1)
  })

  it('starts empty from a file that is missing, corrupt or of another version, and skips the entries it cannot read', async () => {
    const path = fileIn()
    expect(createOnTheFlyChoices(path).sites()).toEqual([])
    const store = createOnTheFlyChoices(path)
    store.put(choice('a'))
    await store.flush()
    writeFileSync(path, '{ not json')
    expect(createOnTheFlyChoices(path).sites()).toEqual([])
    writeFileSync(path, JSON.stringify({ version: 99, sites: { [SITE]: [choice('a')] } }))
    expect(createOnTheFlyChoices(path).sites()).toEqual([])
    const { origin: _origin, ...stored } = choice('a')
    writeFileSync(path, JSON.stringify({ version: 1, sites: { [SITE]: [stored, { ...stored, declarationId: 'b', declarationHash: 'nope' }, 7], 'https://bisq.eth/x': [stored], broken: 3 } }))
    const read = createOnTheFlyChoices(path)
    expect(read.sites()).toEqual([SITE])
    expect(read.ofSite(SITE).map((each) => each.declarationId)).toEqual(['a'])
    expect(JSON.parse(readFileSync(path, 'utf8')).version).toBe(1)
  })
})

describe('a choice this build cannot read', () => {
  /** What a newer build or a hand edit could have left: a hash this build does not know, spaced, numbered and escaped as JSON.stringify never writes it. */
  const FUTURE = `{ "declarationId": "future",  "declarationHash": "sha3:feed", "name": "Future \\u00e9", "codes": ["TELEPORT_0_9"], "n": 1.0 }`
  const stored = (declarationId: string, extra: Record<string, unknown> = {}): Record<string, unknown> =>
    ({ declarationId, declarationHash: HASH, name: `Price ${declarationId}`, codes: ['BTC_PRICE_0_1'], ...extra })
  const seed = (text: string): string => {
    const path = fileIn()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    return path
  }
  const lines = (log: string[]) => (line: string): void => { log.push(line) }

  it('is in the file byte for byte after a readable choice next to it is made, forgotten and saved', async () => {
    const path = seed(`{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))},${FUTURE},${JSON.stringify(stored('b'))}]}}`)
    const store = createOnTheFlyChoices(path, () => {})
    expect(store.ofSite(SITE).map((each) => each.declarationId)).toEqual(['a', 'b'])
    store.put(choice('c'))
    store.forget(SITE, 'a')
    await store.flush()
    const text = readFileSync(path, 'utf8')
    expect(text).toContain(FUTURE)
    expect((JSON.parse(text) as { sites: Record<string, Array<{ declarationId: string }>> }).sites[SITE]?.map((each) => each.declarationId)).toEqual(['future', 'b', 'c'])
    expect(createOnTheFlyChoices(path, () => {}).ofSite(SITE).map((each) => each.declarationId)).toEqual(['b', 'c'])
  })

  it('chooses nothing: it is no choice of the site, and a site with only such choices has none', () => {
    const path = seed(`{"version":1,"sites":{"${SITE}":[${FUTURE}],"https://other.eth":[${JSON.stringify(stored('a'))},{"declarationId":"future","codes":[]}]}}`)
    const store = createOnTheFlyChoices(path, () => {})
    expect(store.ofSite(SITE)).toEqual([])
    expect(store.get(SITE, 'future')).toBeUndefined()
    expect(store.sites()).toEqual(['https://other.eth'])
    expect(store.ofSite('https://other.eth').map((each) => each.declarationId)).toEqual(['a'])
  })

  it('stays beside a choice made for a site that has only such choices, and when the readable ones of its site are all forgotten', async () => {
    const path = seed(`{"version":1,"sites":{"${SITE}":[${FUTURE}],"https://other.eth":[${JSON.stringify(stored('a'))},${FUTURE}]}}`)
    const store = createOnTheFlyChoices(path, () => {})
    store.put(choice('new'))
    store.forget('https://other.eth')
    store.forgetAll()
    await store.flush()
    const written = JSON.parse(readFileSync(path, 'utf8')) as { sites: Record<string, unknown[]> }
    expect(Object.keys(written.sites)).toEqual(['https://other.eth', SITE])
    expect(written.sites[SITE]).toEqual([JSON.parse(FUTURE)])
    expect(written.sites['https://other.eth']).toEqual([JSON.parse(FUTURE)])
    expect(store.sites()).toEqual([])
  })

  it('keeps a site this build cannot read as a whole: an origin that is none, an entry that is no list, and the sites past the room it has', async () => {
    const odd = '{"version":1,"sites":{"https://bisq.eth/x":[1],  "broken":3,"https://list.eth":{"a":1.0}'
    const sites = Array.from({ length: MAX_CHOICE_SITES + 2 }, (_, index) => `"https://site${String(index)}.eth":[${JSON.stringify(stored('a'))}]`)
    const path = seed(`${odd},${sites.join(',')}}}`)
    const store = createOnTheFlyChoices(path, () => {})
    expect(store.sites()).toHaveLength(MAX_CHOICE_SITES)
    expect(store.sites()).not.toContain('https://site0.eth')
    store.put(choice('z'))
    await store.flush()
    const text = readFileSync(path, 'utf8')
    for (const kept of ['"https://bisq.eth/x":[1]', '"broken":3', '"https://list.eth":{"a":1.0}', `"https://site0.eth":[${JSON.stringify(stored('a'))}]`, `"https://site1.eth":[${JSON.stringify(stored('a'))}]`]) expect(text).toContain(kept)
    expect(Object.keys((JSON.parse(text) as { sites: object }).sites)).toHaveLength(MAX_CHOICE_SITES + 5)
  })

  it('keeps the choices past the room a site has, and a second choice for one integration', async () => {
    const many = Array.from({ length: MAX_CHOICES_PER_SITE + 2 }, (_, index) => JSON.stringify(stored(`d${String(index)}`)))
    const repeated = JSON.stringify(stored('d0', { name: 'Repeated' }))
    const path = seed(`{"version":1,"sites":{"${SITE}":[${[...many, repeated].join(',')}]}}`)
    const store = createOnTheFlyChoices(path, () => {})
    expect(store.ofSite(SITE)).toHaveLength(MAX_CHOICES_PER_SITE)
    expect(store.get(SITE, 'd0')?.name).toBe('Price d0')
    store.forget(SITE, 'd1')
    await store.flush()
    const text = readFileSync(path, 'utf8')
    expect(text).toContain(many[MAX_CHOICES_PER_SITE] ?? '')
    expect(text).toContain(repeated)
  })

  it('leaves the keys of a choice it reads and of the file as they are, for as long as the choice is the one they came with', async () => {
    const path = seed(`{"version":1,"future":{"n":1.0},"sites":{"${SITE}":[${JSON.stringify(stored('a', { pinned: [1, 2], note: 'x' }))}]},"also":2}`)
    const store = createOnTheFlyChoices(path, () => {})
    store.put(choice('b'))
    await store.flush()
    let text = readFileSync(path, 'utf8')
    expect(text).toContain('"pinned":[1,2],"note":"x"}')
    expect(text.endsWith(',"future":{"n":1.0},"also":2}')).toBe(true)
    store.put(choice('a', { name: 'Chosen again' }))
    await store.flush()
    expect(readFileSync(path, 'utf8')).toContain('"pinned"')
    store.put(choice('a', { declarationHash: 'b'.repeat(64) }))
    await store.flush()
    text = readFileSync(path, 'utf8')
    expect(text).not.toContain('"pinned"')
    expect(text.endsWith(',"future":{"n":1.0},"also":2}')).toBe(true)
  })

  it('is said once in the log', () => {
    const path = seed(`{"version":1,"sites":{"${SITE}":[${FUTURE}],"broken":3}}`)
    const log: string[] = []
    createOnTheFlyChoices(path, lines(log)).sites()
    expect(log).toEqual([expect.stringContaining('cannot be read by this build')])
  })

  describe('in a file that cannot be used as a whole', () => {
    it.each([
      ['is not JSON', '{ not json'],
      ['is of another version', `{"version":99,"sites":{"${SITE}":[${FUTURE}]}}`],
      ['holds no object of sites', '{"version":1,"sites":[]}']
    ])('is copied beside the file when it %s, which is read as empty and written over', async (_what, text) => {
      const path = seed(text)
      const store = createOnTheFlyChoices(path, () => {})
      expect(store.sites()).toEqual([])
      store.put(choice('a'))
      await store.flush()
      expect(readFileSync(`${path}.corrupt`, 'utf8')).toBe(text)
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, sites: { [SITE]: [stored('a', { name: 'Price a' })] } })
    })

    it('is not written over when no copy could be made', async () => {
      const text = '{ not json'
      const path = seed(text)
      mkdirSync(`${path}.corrupt`)
      const log: string[] = []
      const store = createOnTheFlyChoices(path, lines(log))
      expect(store.put(choice('a'))).toBe(true)
      await store.flush()
      expect(readFileSync(path, 'utf8')).toBe(text)
      expect(store.ofSite(SITE)).toHaveLength(1)
      expect(log.join('\n')).toContain('no copy could be kept')
    })

    it('is not copied or written over when it is missing', async () => {
      const path = fileIn()
      const store = createOnTheFlyChoices(path, () => {})
      expect(store.sites()).toEqual([])
      expect(existsSync(`${path}.corrupt`)).toBe(false)
    })
  })
})

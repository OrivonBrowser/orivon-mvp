import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { MAX_CHOICES_PER_SITE, MAX_CHOICE_SITES, createOnTheFlyChoices } from '../on-the-fly-choices.js'
import type { OnTheFlyChoice } from '../on-the-fly-choices.js'

const SITE = 'https://bisq.eth'
const HASH = 'a'.repeat(64)

const choice = (declarationId: string, extra: Partial<OnTheFlyChoice> = {}): OnTheFlyChoice =>
  ({ origin: SITE, declarationId, declarationHash: HASH, name: `Price ${declarationId}`, codes: ['BTC_PRICE_0_1'], ...extra })
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => { noted.length = 0 })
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

  it('chooses nothing: it is no choice of the site, a site with only such choices has none, and the file keeps them when a choice is made beside them', async () => {
    const path = seed(`{"version":1,"sites":{"${SITE}":[${FUTURE}],"https://other.eth":[${JSON.stringify(stored('a'))},{"declarationId":"future","codes":[]}]}}`)
    const before = readFileSync(path, 'utf8')
    const store = createOnTheFlyChoices(path, () => {})
    expect(store.ofSite(SITE)).toEqual([])
    expect(store.get(SITE, 'future')).toBeUndefined()
    expect(store.sites()).toEqual(['https://other.eth'])
    expect(store.ofSite('https://other.eth').map((each) => each.declarationId)).toEqual(['a'])
    expect(readFileSync(path, 'utf8')).toBe(before)
    store.put(choice('x', { origin: 'https://third.eth' }))
    await store.flush()
    const text = readFileSync(path, 'utf8')
    expect(text).toContain(FUTURE)
    expect(text).toContain('{"declarationId":"future","codes":[]}')
    expect(createOnTheFlyChoices(path, () => {}).sites()).toEqual(['https://other.eth', 'https://third.eth'])
  })

  it('stays beside a choice made for a site that has only such choices', async () => {
    const path = seed(`{"version":1,"sites":{"${SITE}":[${FUTURE}],"https://other.eth":[${JSON.stringify(stored('a'))},${FUTURE}]}}`)
    const store = createOnTheFlyChoices(path, () => {})
    expect(store.put(choice('new'))).toBe(true)
    await store.flush()
    const written = JSON.parse(readFileSync(path, 'utf8')) as { sites: Record<string, unknown[]> }
    expect(Object.keys(written.sites)).toEqual(['https://other.eth', SITE])
    expect(written.sites[SITE]).toEqual([JSON.parse(FUTURE), { declarationId: 'new', declarationHash: HASH, name: 'Price new', codes: ['BTC_PRICE_0_1'] }])
    expect(written.sites['https://other.eth']).toEqual([stored('a'), JSON.parse(FUTURE)])
  })

  describe('when the person forgets what it belongs to', () => {
    const many = (count: number): string[] => Array.from({ length: count }, (_, index) => JSON.stringify(stored(`d${String(index)}`)))
    const sitesOf = (path: string): Record<string, Array<{ declarationId: string, name?: string }>> => (JSON.parse(readFileSync(path, 'utf8')) as { sites: Record<string, Array<{ declarationId: string, name?: string }>> }).sites

    it('takes out the repeat of a choice with it, so a forgotten choice is not found again after a restart', async () => {
      const first = JSON.stringify(stored('d0', { name: 'A' }))
      const repeat = JSON.stringify(stored('d0', { name: 'B' }))
      const path = seed(`{"version":1,"sites":{"${SITE}":[${first},${repeat},${JSON.stringify(stored('d1'))}]}}`)
      const store = createOnTheFlyChoices(path, () => {})
      expect(store.get(SITE, 'd0')?.name).toBe('B')
      store.forget(SITE, 'd0')
      await store.flush()
      expect(sitesOf(path)[SITE]?.map((each) => each.declarationId)).toEqual(['d1'])
      const next = createOnTheFlyChoices(path, () => {})
      expect(next.get(SITE, 'd0')).toBeUndefined()
      expect(next.ofSite(SITE).map((each) => each.declarationId)).toEqual(['d1'])
    })

    it('takes out every copy of the site with the site, and with everything', async () => {
      const copies = `${JSON.stringify(stored('d0', { name: 'A' }))},${JSON.stringify(stored('d0', { name: 'B' }))}`
      const path = seed(`{"version":1,"sites":{"${SITE}":[${copies}],"https://other.eth":[${copies}]}}`)
      const store = createOnTheFlyChoices(path, () => {})
      store.forget(SITE)
      await store.flush()
      expect(Object.keys(sitesOf(path))).toEqual(['https://other.eth'])
      store.forgetAll()
      await store.flush()
      expect(sitesOf(path)).toEqual({})
      expect(createOnTheFlyChoices(path, () => {}).sites()).toEqual([])
    })

    it('takes out the choices past the room a site has with the choice they are for, and with the site', async () => {
      const path = seed(`{"version":1,"sites":{"${SITE}":[${many(MAX_CHOICES_PER_SITE + 2).join(',')}]}}`)
      const store = createOnTheFlyChoices(path, () => {})
      expect(store.ofSite(SITE).map((each) => each.declarationId)).toEqual(Array.from({ length: MAX_CHOICES_PER_SITE }, (_, index) => `d${String(index + 2)}`))
      store.forget(SITE, 'd0')
      await store.flush()
      expect(sitesOf(path)[SITE]?.map((each) => each.declarationId)).not.toContain('d0')
      expect(sitesOf(path)[SITE]?.map((each) => each.declarationId)).toContain('d1')
      store.forgetAll()
      await store.flush()
      expect(sitesOf(path)).toEqual({})
    })

    it('takes out the choice this build cannot read that names the integration, and no other', async () => {
      const path = seed(`{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))},${FUTURE},{"nothing":"named"}]}}`)
      const store = createOnTheFlyChoices(path, () => {})
      store.forget(SITE, 'a')
      await store.flush()
      expect(readFileSync(path, 'utf8')).toBe(`{"version":1,"sites":{"${SITE}":[${FUTURE},{"nothing":"named"}]}}`)
      store.forget(SITE, 'future')
      await store.flush()
      expect(sitesOf(path)[SITE]).toEqual([{ nothing: 'named' }])
      store.forget(SITE)
      await store.flush()
      expect(sitesOf(path)).toEqual({})
    })

    it('takes out a site past the room the file has, and an entry for a site that is no list, with the site, and leaves the members that name no site', async () => {
      const sites = Array.from({ length: MAX_CHOICE_SITES + 2 }, (_, index) => `"https://site${String(index)}.eth":[${JSON.stringify(stored('a'))}]`)
      const path = seed(`{"version":1,"sites":{"broken":3,"https://list.eth":{"a":1.0},${sites.join(',')}}}`)
      const store = createOnTheFlyChoices(path, () => {})
      store.forget('https://site0.eth')
      store.forget('https://list.eth')
      await store.flush()
      expect(Object.keys(sitesOf(path))).not.toContain('https://site0.eth')
      expect(Object.keys(sitesOf(path))).not.toContain('https://list.eth')
      expect(Object.keys(sitesOf(path))).toContain('https://site1.eth')
      store.forgetAll()
      await store.flush()
      expect(readFileSync(path, 'utf8')).toBe('{"version":1,"sites":{"broken":3}}')
    })
  })

  it('reads the choice made last after a restart, when the site is past the room it has', async () => {
    const path = seed(`{"version":1,"sites":{"${SITE}":[${Array.from({ length: MAX_CHOICES_PER_SITE + 2 }, (_, index) => JSON.stringify(stored(`d${String(index)}`))).join(',')}]}}`)
    const store = createOnTheFlyChoices(path, () => {})
    store.put(choice('latest'))
    await store.flush()
    const next = createOnTheFlyChoices(path, () => {})
    expect(next.get(SITE, 'latest')?.name).toBe('Price latest')
    expect(next.ofSite(SITE)).toHaveLength(MAX_CHOICES_PER_SITE)
  })

  it('is not written over by a choice for a site whose entry it cannot read: the choice is not kept', async () => {
    const path = seed(`{"version":1,"sites":{"https://list.eth":{"a": 1.0},"${SITE}":[${JSON.stringify(stored('a'))}]}}`)
    const store = createOnTheFlyChoices(path, () => {})
    expect(store.put(choice('x', { origin: 'https://list.eth' }))).toBe(false)
    expect(store.put(choice('y'))).toBe(true)
    await store.flush()
    expect(readFileSync(path, 'utf8')).toContain('"https://list.eth":{"a": 1.0}')
    expect(createOnTheFlyChoices(path, () => {}).sites()).toEqual([SITE])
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

  it('reads the newest choices of a site and keeps the oldest ones as written, past the room the site has', async () => {
    const many = Array.from({ length: MAX_CHOICES_PER_SITE + 2 }, (_, index) => JSON.stringify(stored(`d${String(index)}`)))
    const path = seed(`{"version":1,"sites":{"${SITE}":[${many.join(',')}]}}`)
    const store = createOnTheFlyChoices(path, () => {})
    expect(store.ofSite(SITE)).toHaveLength(MAX_CHOICES_PER_SITE)
    expect(store.get(SITE, 'd0')).toBeUndefined()
    expect(store.get(SITE, `d${String(MAX_CHOICES_PER_SITE + 1)}`)?.name).toBe(`Price d${String(MAX_CHOICES_PER_SITE + 1)}`)
    store.put(choice('z'))
    await store.flush()
    const text = readFileSync(path, 'utf8')
    expect(text).toContain(`${many[0] ?? ''},${many[1] ?? ''}`)
    expect(text).not.toContain('"d2"')
    expect(text).toContain('"z"')
  })

  it('has one choice for an integration, the last one the file has, and writes a second copy of it once', async () => {
    const repeated = JSON.stringify(stored('d0', { name: 'Repeated' }))
    const path = seed(`{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('d0'))},${JSON.stringify(stored('d1'))},${repeated}]}}`)
    const store = createOnTheFlyChoices(path, () => {})
    expect(store.ofSite(SITE).map((each) => each.name)).toEqual(['Price d1', 'Repeated'])
    store.put(choice('z'))
    await store.flush()
    expect(readFileSync(path, 'utf8')).not.toContain('Price d0')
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

  it('is said once in the log under the name of the store, and to a report as a count in fixed words', () => {
    const path = seed(`{"version":1,"sites":{"${SITE}":[${FUTURE}],"broken":3}}`)
    const log: string[] = []
    createOnTheFlyChoices(path, lines(log)).sites()
    expect(log).toEqual([expect.stringMatching(/^\[on-the-fly-choices\] 2 entries of the integrations chosen to run on the fly cannot be read by this build/)])
    expect(noted).toEqual([{ area: 'on-the-fly-choices', summary: 'The integrations chosen to run on the fly: 2 entries are kept as the file has them, because this build cannot read them.', code: 'kept-records', detail: 'on-the-fly.json' }])
  })

  describe('when the room is full', () => {
    it('takes a choice the room has no longer for out with what the file kept under its name, so it is not live again after a restart and no newer choice is lost', async () => {
      const first = JSON.stringify(stored('d0', { name: 'A' }))
      const repeat = JSON.stringify(stored('d0', { name: 'B' }))
      const others = Array.from({ length: MAX_CHOICES_PER_SITE - 1 }, (_, index) => JSON.stringify(stored(`d${String(index + 1)}`)))
      const path = seed(`{"version":1,"sites":{"${SITE}":[${repeat},${first},${others.join(',')}]}}`)
      const store = createOnTheFlyChoices(path, () => {})
      expect(store.get(SITE, 'd0')?.name).toBe('A')
      expect(store.put(choice('d16'))).toBe(true)
      expect(store.get(SITE, 'd0')).toBeUndefined()
      await store.flush()
      const text = readFileSync(path, 'utf8')
      expect(text).not.toContain('"B"')
      const next = createOnTheFlyChoices(path, () => {})
      expect(next.get(SITE, 'd0')).toBeUndefined()
      expect(next.get(SITE, 'd1')?.name).toBe('Price d1')
      expect(next.get(SITE, 'd16')?.name).toBe('Price d16')
      expect(next.ofSite(SITE)).toHaveLength(MAX_CHOICES_PER_SITE)
    })

    it('takes a site the room has no longer for out with the entry the file kept under its name', async () => {
      const sites = Array.from({ length: MAX_CHOICE_SITES }, (_, index) => `"https://site${String(index)}.eth":[${JSON.stringify(stored('a'))}]`)
      // The file names a site once (of a key it repeats only the last member stays), so nothing written for the oldest site outlives it.
      const path = seed(`{"version":1,"sites":{"https://site0.eth":{"stale":1},${sites.join(',')}}}`)
      const store = createOnTheFlyChoices(path, () => {})
      expect(store.put(choice('z', { origin: 'https://new.eth' }))).toBe(true)
      await store.flush()
      expect(Object.keys((JSON.parse(readFileSync(path, 'utf8')) as { sites: object }).sites)).not.toContain('https://site0.eth')
      expect(readFileSync(path, 'utf8')).not.toContain('stale')
      const next = createOnTheFlyChoices(path, () => {})
      expect(next.sites()).toHaveLength(MAX_CHOICE_SITES)
      expect(next.sites()).not.toContain('https://site0.eth')
    })
  })

  describe('an entry a hand edit left empty', () => {
    it.each([['a list', '[]'], ['an object', '{}']])('as %s holds no choice and does not refuse the choices of its site', async (_what, empty) => {
      const path = seed(`{"version":1,"sites":{"${SITE}":${empty},"https://other.eth":[${JSON.stringify(stored('a'))}]}}`)
      const store = createOnTheFlyChoices(path, () => {})
      expect(store.sites()).toEqual(['https://other.eth'])
      expect(store.put(choice('a'))).toBe(true)
      await store.flush()
      expect([...createOnTheFlyChoices(path, () => {}).sites()].sort()).toEqual([SITE, 'https://other.eth'].sort())
      expect(noted).toEqual([])
    })
  })

  describe('what a report is told of an entry past the room', () => {
    it('is that it is past the room the store has, apart from the entries this build cannot read', () => {
      const many = Array.from({ length: MAX_CHOICES_PER_SITE + 1 }, (_, index) => JSON.stringify(stored(`d${String(index)}`)))
      const path = seed(`{"version":1,"sites":{"${SITE}":[${many.join(',')},${FUTURE}]}}`)
      createOnTheFlyChoices(path, () => {}).sites()
      expect(noted.map((each) => [each.code, each.summary])).toEqual([
        ['kept-records', 'The integrations chosen to run on the fly: 1 entry is kept as the file has it, because this build cannot read it.'],
        ['kept-over', 'The integrations chosen to run on the fly: 1 entry is kept as the file has it, because it is past the room the store has or repeats another.']
      ])
    })
  })

  describe('in a file that cannot be used as a whole', () => {
    it('is copied beside the file when it is not JSON, which is read as empty and written over once the copy is read back, and the store says so under its own name and to a report', async () => {
      const text = '{ not json'
      const path = seed(text)
      const log: string[] = []
      const store = createOnTheFlyChoices(path, lines(log))
      expect(store.sites()).toEqual([])
      store.put(choice('a'))
      await store.flush()
      expect(readFileSync(`${path}.corrupt`, 'utf8')).toBe(text)
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, sites: { [SITE]: [stored('a', { name: 'Price a' })] } })
      expect(log).toEqual([expect.stringMatching(/^\[on-the-fly-choices\] .*a copy is kept beside it$/)])
      expect(noted).toEqual([expect.objectContaining({ area: 'on-the-fly-choices', code: 'set-aside', detail: 'on-the-fly.json' })])
    })

    it.each([
      ['is of another version', `{"version":99,"sites":{"${SITE}":[${FUTURE}]}}`],
      ['holds no object of sites', '{"version":1,"sites":[]}'],
      ['holds only its version', '{"version":1}']
    ])('is copied beside the file and left as it is when it %s: a choice is refused, nothing is written over it, and the store says so under its own name and to a report', async (_what, text) => {
      const path = seed(text)
      const log: string[] = []
      const store = createOnTheFlyChoices(path, lines(log))
      expect(store.sites()).toEqual([])
      expect(store.put(choice('a'))).toBe(false)
      expect(() => { store.forget(SITE) }).toThrow('written down')
      expect(() => { store.forgetAll() }).toThrow('written down')
      await store.flush()
      expect(readFileSync(`${path}.corrupt`, 'utf8')).toBe(text)
      expect(readFileSync(path, 'utf8')).toBe(text)
      expect(store.ofSite(SITE)).toEqual([])
      expect(log[0]).toMatch(/^\[on-the-fly-choices\] .*a copy is kept beside it$/)
      expect(noted).toEqual([expect.objectContaining({ area: 'on-the-fly-choices', code: 'blocked', detail: 'on-the-fly.json' })])
      expect(noted[0]?.summary).toContain('left as it is')
    })

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is left as it is when it cannot be read, which a restart may mend, and a choice is refused', async () => {
      const text = `{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))}]}}`
      const path = seed(text)
      chmodSync(path, 0o000)
      try {
        const store = createOnTheFlyChoices(path, () => {})
        expect(store.sites()).toEqual([])
        expect(store.put(choice('b'))).toBe(false)
        expect(() => { store.forget(SITE, 'a') }).toThrow('written down')
        await store.flush()
        expect(noted[0]).toEqual(expect.objectContaining({ area: 'on-the-fly-choices', code: 'blocked' }))
        expect(noted[0]?.summary).toContain('could not be read, which a restart may mend')
      } finally {
        chmodSync(path, 0o600)
      }
      expect(readFileSync(path, 'utf8')).toBe(text)
      // The forget it refused is made at the start that reads the file.
      expect(createOnTheFlyChoices(path, () => {}).sites()).toEqual([])
    })

    it('is not written over when no copy could be made, and a choice is refused, not kept for this run in silence', async () => {
      const text = '{ not json'
      const path = seed(text)
      for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
      const log: string[] = []
      const store = createOnTheFlyChoices(path, lines(log))
      expect(store.put(choice('a'))).toBe(false)
      await store.flush()
      expect(readFileSync(path, 'utf8')).toBe(text)
      expect(store.ofSite(SITE)).toEqual([])
      expect(log.join('\n')).toContain('no copy could be kept')
      expect(log.every((line) => line.startsWith('[on-the-fly-choices]'))).toBe(true)
      expect(noted).toEqual([expect.objectContaining({ area: 'on-the-fly-choices', code: 'blocked' })])
    })

    it('owes the forget it refuses, and makes it at the first load that reads the file: before any answer, with the grants of what it takes out let go of', async () => {
      const other = 'https://other.eth'
      const path = seed(`{"version":2,"sites":{"${SITE}":[${JSON.stringify(stored('a'))}]}}`)
      const store = createOnTheFlyChoices(path, () => {})
      expect(() => { store.forget(SITE, 'a') }).toThrow('written down')
      expect(() => { store.forget(SITE) }).toThrow('made at the first start that can read the file')
      expect(() => { store.forgetAll() }).toThrow('written down')
      const owedPath = join(dirname(path), 'on-the-fly-owed.json')
      expect(JSON.parse(readFileSync(owedPath, 'utf8'))).toEqual({ version: 1, origins: [`${SITE} a`, SITE, '*'] })
      expect(readFileSync(path, 'utf8')).toContain('"version":2')
      // A restart that reads the file: it holds choices for two sites, one of them made since by a build that could.
      writeFileSync(path, `{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))},${JSON.stringify(stored('b'))}],"${other}":[${JSON.stringify(stored('c'))}]}}`)
      const released: string[] = []
      const next = createOnTheFlyChoices(path, () => {}, { released: (origin, ids) => { released.push(`${origin} ${ids.join(',')}`) } })
      expect(next.sites()).toEqual([])
      expect(released).toEqual([`${SITE} a`, `${SITE} b`, `${other} c`])
      expect(readFileSync(path, 'utf8')).toBe('{"version":1,"sites":{}}')
      expect(JSON.parse(readFileSync(owedPath, 'utf8'))).toEqual({ version: 1, origins: [] })
    })

    it('drops the forgets it owes at a start that finds bytes that are not JSON, which the store starts over once they are copied, so a choice made since is not taken back at the next', async () => {
      const path = seed(`{"version":2,"sites":{"${SITE}":[${JSON.stringify(stored('a'))}]}}`)
      const log: string[] = []
      expect(() => { createOnTheFlyChoices(path, () => {}).forget(SITE, 'a') }).toThrow('written down')
      expect(() => { createOnTheFlyChoices(path, () => {}).forgetAll() }).toThrow('written down')
      writeFileSync(path, '{ not json')
      const second = createOnTheFlyChoices(path, lines(log))
      expect(second.put(choice('b'))).toBe(true)
      await second.flush()
      const third = createOnTheFlyChoices(path, () => {})
      expect(third.ofSite(SITE).map((each) => each.declarationId)).toEqual(['b'])
      expect(JSON.parse(readFileSync(join(dirname(path), 'on-the-fly-owed.json'), 'utf8'))).toEqual({ version: 1, origins: [] })
      expect(log.join('\n')).toContain('dropped')
    })

    it('keeps the forgets it owes at a start that finds no file, and makes them at the start that reads a file put back', () => {
      const path = seed(`{"version":2,"sites":{"${SITE}":[${JSON.stringify(stored('a'))}]}}`)
      const owedPath = join(dirname(path), 'on-the-fly-owed.json')
      expect(() => { createOnTheFlyChoices(path, () => {}).forget(SITE, 'a') }).toThrow('written down')
      expect(() => { createOnTheFlyChoices(path, () => {}).forgetAll() }).toThrow('written down')
      rmSync(path)
      expect(createOnTheFlyChoices(path, () => {}).sites()).toEqual([])
      expect(JSON.parse(readFileSync(owedPath, 'utf8'))).toEqual({ version: 1, origins: [`${SITE} a`, '*'] })
      writeFileSync(path, `{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))},${JSON.stringify(stored('b'))}]}}`)
      expect(createOnTheFlyChoices(path, () => {}).sites()).toEqual([])
      expect(readFileSync(path, 'utf8')).toBe('{"version":1,"sites":{}}')
      expect(JSON.parse(readFileSync(owedPath, 'utf8'))).toEqual({ version: 1, origins: [] })
    })

    it('makes the forget again before a choice is kept at a start that finds no file, so the choice made since is not taken back at the next', async () => {
      const path = seed(`{"version":2,"sites":{"${SITE}":[${JSON.stringify(stored('a'))}]}}`)
      expect(() => { createOnTheFlyChoices(path, () => {}).forget(SITE, 'a') }).toThrow('written down')
      rmSync(path)
      const second = createOnTheFlyChoices(path, () => {})
      expect(second.put(choice('b'))).toBe(true)
      await second.flush()
      expect(createOnTheFlyChoices(path, () => {}).ofSite(SITE).map((each) => each.declarationId)).toEqual(['b'])
      expect(JSON.parse(readFileSync(join(dirname(path), 'on-the-fly-owed.json'), 'utf8'))).toEqual({ version: 1, origins: [] })
    })

    it('does not say the forgets it owes were dropped when the list of them could not be written, and keeps them on it', () => {
      const path = seed(`{"version":2,"sites":{}}`)
      expect(() => { createOnTheFlyChoices(path, () => {}).forget(SITE, 'a') }).toThrow('written down')
      writeFileSync(path, '{ not json')
      const owedPath = join(dirname(path), 'on-the-fly-owed.json')
      const stuck = `${owedPath}.${String(process.pid)}.tmp`
      mkdirSync(stuck)
      const log: string[] = []

      expect(createOnTheFlyChoices(path, lines(log)).sites()).toEqual([])
      rmSync(stuck, { recursive: true })

      expect(log.join('\n')).toContain('could not be taken off the list')
      expect(log.join('\n')).not.toContain('dropped')
      expect(JSON.parse(readFileSync(owedPath, 'utf8'))).toEqual({ version: 1, origins: [`${SITE} a`] })
    })

    it('keeps a forget it made but could not take off the list from being made again over a choice made since: the choice is refused until the forget is finished', async () => {
      const other = 'https://other.eth'
      const path = seed('{"version":2}')
      expect(() => { createOnTheFlyChoices(path, () => {}).forget(SITE, 'a') }).toThrow('written down')
      writeFileSync(path, `{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))},${JSON.stringify(stored('b'))}]}}`)
      const owedPath = join(dirname(path), 'on-the-fly-owed.json')
      const stuck = `${owedPath}.${String(process.pid)}.tmp`
      mkdirSync(stuck)
      const log: string[] = []

      const store = createOnTheFlyChoices(path, lines(log))
      expect(store.ofSite(SITE).map((each) => each.declarationId)).toEqual(['b'])

      expect(log.join('\n')).toContain('could not be taken off the list')
      expect(noted).toContainEqual(expect.objectContaining({ area: 'on-the-fly-owed', code: 'owed-unpaid', detail: 'on-the-fly.json and on-the-fly-owed.json' }))
      expect(store.put(choice('a'))).toBe(false)
      expect(store.put(choice('c', { origin: other }))).toBe(true)
      expect(JSON.parse(readFileSync(owedPath, 'utf8'))).toEqual({ version: 1, origins: [`${SITE} a`] })

      rmSync(stuck, { recursive: true })
      expect(store.put(choice('a'))).toBe(true)
      await store.flush()

      expect(JSON.parse(readFileSync(owedPath, 'utf8'))).toEqual({ version: 1, origins: [] })
      expect(createOnTheFlyChoices(path, () => {}).ofSite(SITE).map((each) => each.declarationId)).toEqual(['b', 'a'])
    })

    it('refuses every choice while the list of forgets it owes cannot be read, since one it holds may be for the site', () => {
      const path = seed(`{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))}]}}`)
      writeFileSync(join(dirname(path), 'on-the-fly-owed.json'), '{"version":2,"origins":[]}')
      const store = createOnTheFlyChoices(path, () => {})

      expect(store.put(choice('b'))).toBe(false)
      expect(store.ofSite(SITE).map((each) => each.declarationId)).toEqual(['a'])
    })

    it('says why a choice was not kept to whoever asked, and how to get out of a refusal that lasts', () => {
      const restart = 'Restart Orivon; if this stays, move both on-the-fly.json and on-the-fly-owed.json out of your profile folder.'
      const reasons = (store: ReturnType<typeof createOnTheFlyChoices>, extra: Partial<OnTheFlyChoice> = {}): string[] => {
        const said: string[] = []
        expect(store.put(choice('z', extra), (why) => { said.push(why) })).toBe(false)
        return said
      }
      const blocked = seed('{"version":2}')
      expect(reasons(createOnTheFlyChoices(blocked, () => {}))).toEqual([expect.stringContaining('cannot be changed safely')])

      const named = seed(`{"version":1,"sites":{"${SITE}":"not a list"}}`)
      expect(reasons(createOnTheFlyChoices(named, () => {}))).toEqual([expect.stringContaining('holds an entry for this site that this version of Orivon cannot read')])

      const unread = seed(`{"version":1,"sites":{}}`)
      writeFileSync(join(dirname(unread), 'on-the-fly-owed.json'), '{"version":2,"origins":[]}')
      const unreadable = reasons(createOnTheFlyChoices(unread, () => {}))
      expect(unreadable).toEqual([expect.stringContaining('could not be read')])
      expect(unreadable[0]).toContain(restart)

      const stuckPath = seed('{"version":2}')
      expect(() => { createOnTheFlyChoices(stuckPath, () => {}).forget(SITE, 'a') }).toThrow('written down')
      writeFileSync(stuckPath, `{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))}]}}`)
      mkdirSync(`${join(dirname(stuckPath), 'on-the-fly-owed.json')}.${String(process.pid)}.tmp`)
      const unfinished = reasons(createOnTheFlyChoices(stuckPath, () => {}), { declarationId: 'a' })
      expect(unfinished).toEqual([expect.stringContaining('could not be finished')])
      expect(unfinished[0]).toContain(restart)
    })

    it('is not a clear that finished while the list of forgets it owes cannot be read, since every choice stays refused', () => {
      const path = seed(`{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))}]}}`)
      writeFileSync(join(dirname(path), 'on-the-fly-owed.json'), '{"version":2,"origins":[]}')
      const store = createOnTheFlyChoices(path, () => {})

      expect(() => { store.forgetAll() }).toThrow('still owes')

      expect(store.sites()).toEqual([])
      expect(store.put(choice('b'))).toBe(false)
    })

    it('is not a clear that finished while a forget of every site stays on the list, and is one once the list can be cleared', () => {
      const path = seed('{"version":2}')
      expect(() => { createOnTheFlyChoices(path, () => {}).forgetAll() }).toThrow('written down')
      writeFileSync(path, `{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))}]}}`)
      const stuck = `${join(dirname(path), 'on-the-fly-owed.json')}.${String(process.pid)}.tmp`
      mkdirSync(stuck)
      const store = createOnTheFlyChoices(path, () => {})
      expect(store.put(choice('b'))).toBe(false)

      expect(() => { store.forgetAll() }).toThrow('still owes')

      rmSync(stuck, { recursive: true })
      expect(() => { store.forgetAll() }).not.toThrow()
      expect(store.put(choice('b'))).toBe(true)
    })

    it('owes one integration of a site alone when only that one was forgotten, and leaves the others of the site', () => {
      const path = seed(`{"version":2}`)
      expect(() => { createOnTheFlyChoices(path, () => {}).forget(SITE, 'a') }).toThrow('written down')
      writeFileSync(path, `{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))},${JSON.stringify(stored('b'))}]}}`)
      const next = createOnTheFlyChoices(path, () => {})
      expect(next.ofSite(SITE).map((each) => each.declarationId)).toEqual(['b'])
    })

    it('says that the forget could not be written down either when the list of what is owed cannot be written', () => {
      const path = seed(`{"version":2}`)
      mkdirSync(join(dirname(path), 'on-the-fly-owed.json'))
      expect(() => { createOnTheFlyChoices(path, () => {}).forgetAll() }).toThrow('could not be written down either')
    })

    it('is not copied when it is missing, and the first choice writes the file', async () => {
      const path = fileIn()
      const store = createOnTheFlyChoices(path, () => {})
      expect(store.sites()).toEqual([])
      expect(existsSync(path)).toBe(false)
      expect(store.put(choice('a'))).toBe(true)
      await store.flush()
      expect(existsSync(`${path}.corrupt`)).toBe(false)
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, sites: { [SITE]: [stored('a', { name: 'Price a' })] } })
      expect(noted).toEqual([])
    })
  })
})

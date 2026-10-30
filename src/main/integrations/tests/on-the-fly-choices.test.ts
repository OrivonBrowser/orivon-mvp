import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

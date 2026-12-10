// The page's half of the one-time move of the names sites kept put again: the browser offers one file, each name already under the id of its site, and the page keeps them in its own book all together or not at all.
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { describe, expect, it } from 'vitest'
import { MAX_SITE_KEPT } from '../../../../protocols/verifier-host/keep-protocol.js'
import { KEPT_NAMES_CARRY_VERSION } from '../../kept-names-file.js'
import { toBase64, createSiteNames } from '../site-names.js'
import { memoryList } from './memory-list.test-helpers.js'

const SITE_A = 'c'.repeat(43)
const SITE_B = 'd'.repeat(43)
const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'

async function signed (sequence: number, lifetimeMs = 48 * 60 * 60 * 1000): Promise<{ readonly name: string, readonly record: string }> {
  const key = await generateKeyPair('Ed25519')
  return { name: CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36), record: toBase64(marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${ROOT}`, BigInt(sequence), lifetimeMs))) }
}
const file = (held: readonly unknown[], v: number = KEPT_NAMES_CARRY_VERSION): string => JSON.stringify({ v, held })
const rig = (initial: readonly string[] = []) => {
  const store = memoryList(initial)
  // The node is never asked: a book only holds names here.
  const names = createSiteNames({ node: { endpoint: 'http://127.0.0.1:1', send: async () => { throw new Error('the node is not asked') }, readBack: { mount: async () => { throw new Error('no') } }, pinTurns: undefined as never }, store, on: () => false })
  return { store, names }
}
/** What the page wrote down: the site, the name and the seconds between puts of each. */
const written = (store: { readonly stored: readonly string[] }): Array<readonly [string, string, number]> => store.stored.map((line) => { const { site, name, every } = JSON.parse(line) as { site: string, name: string, every: number }; return [site, name, every] as const }).sort((a, b) => a[1] < b[1] ? -1 : 1)

describe('the names an earlier version kept put again, taken into the page\'s book', () => {
  it('keeps each name under the id of its site, in the durable list and in the book, and lists it for that site alone', async () => {
    const one = await signed(3)
    const two = await signed(4)
    const { names, store } = rig()
    expect(await names.take(file([{ site: SITE_A, name: one.name, record: one.record, every: 3600 }, { site: SITE_B, name: two.name, record: two.record, every: 7200 }]))).toBe('carried')
    expect(written(store)).toEqual([[SITE_A, one.name, 3600], [SITE_B, two.name, 7200]].sort((a, b) => (a[1] as string) < (b[1] as string) ? -1 : 1))
    expect(names.count()).toBe(2)
  })

  it('keeps nothing, and says so, when the durable list cannot take them: the browser keeps the file', async () => {
    const one = await signed(3)
    const { names, store } = rig()
    store.breakWrites = true
    expect(await names.take(file([{ site: SITE_A, name: one.name, record: one.record, every: 3600 }]))).toBe('failed')
    expect(names.count()).toBe(0)
    store.breakWrites = false
    expect(await names.take(file([{ site: SITE_A, name: one.name, record: one.record, every: 3600 }]))).toBe('carried')
    expect(names.count()).toBe(1)
  })

  it('takes none of a file that holds one entry it cannot read, and none of a file of another version', async () => {
    const one = await signed(3)
    const { names, store } = rig()
    expect(await names.take(file([{ site: SITE_A, name: one.name, record: one.record, every: 3600 }, { site: SITE_A, name: 'k51x', record: 'not a record', every: 3600 }]))).toBe('failed')
    expect(await names.take(file([{ site: SITE_A, name: one.name, record: one.record, every: 3600 }], 2))).toBe('failed')
    expect(await names.take(file([{ site: 'not a site id', name: one.name, record: one.record, every: 3600 }]))).toBe('failed')
    expect(await names.take('{')).toBe('failed')
    expect(names.count()).toBe(0)
    expect(store.writes).toBe(0)
  })

  it('lets go of a name whose record has ended with the file, and leaves a name the page holds already as it is', async () => {
    const live = await signed(5)
    const ended = await signed(2, 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const { names, store } = rig()
    expect(await names.take(file([{ site: SITE_A, name: live.name, record: live.record, every: 3600 }]))).toBe('carried')
    // The same name carried again with another wish is not taken over the one the page holds: the page's is its own.
    expect(await names.take(file([{ site: SITE_A, name: live.name, record: live.record, every: 7200 }, { site: SITE_A, name: ended.name, record: ended.record, every: 3600 }]))).toBe('carried')
    expect(written(store)).toEqual([[SITE_A, live.name, 3600]])
    expect(names.count()).toBe(1)
  })

  it('answers failed, and keeps none of the file, when the book has no room for one of the names: the browser keeps them all', async () => {
    const { names, store } = rig()
    const entries = await Promise.all(Array.from({ length: MAX_SITE_KEPT + 1 }, async (_, index) => ({ site: SITE_A, ...(await signed(index + 1)), every: 3600 })))
    // One name over what a site may keep: the whole file waits, none of its names is taken, and none is lost with the file.
    expect(await names.take(file(entries))).toBe('failed')
    expect(names.count()).toBe(0)
    expect(store.writes).toBe(0)
    // The names that fit are taken once the file holds only those: the book is not left half-filled by the refusal.
    expect(await names.take(file(entries.slice(0, MAX_SITE_KEPT)))).toBe('carried')
    expect(names.count()).toBe(MAX_SITE_KEPT)
  })
})

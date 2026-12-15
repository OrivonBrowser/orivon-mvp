import { describe, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../../integration/page-store.js'
import { createFeedKeys, feedIdOf } from '../../publisher/feed-keys.js'
import { createPageVault } from '../../publisher/page-vault.js'
import { createFeedCarry } from '../feed-carry.js'
import type { SecretsApi } from '../secret.js'

const SITE = 'a1'.repeat(16)
const OTHER = 'b2'.repeat(16)
const RECORD = JSON.stringify({ v: 1, key: '11'.repeat(32), topic: '22'.repeat(32), next: 3, manifest: '33'.repeat(32) })
const COUNT = '{"v":1,"day":1,"writes":4}'

const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
const secrets: SecretsApi = { available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }
const sealed = (text: string): string => Buffer.from(xor(new TextEncoder().encode(text))).toString('base64')
const fileOf = (entries: Record<string, string>, over: Record<string, unknown> = {}): string => JSON.stringify({ v: 1, entries: Object.fromEntries(Object.entries(entries).map(([id, text]) => [id, sealed(text)])), ...over })

const vaultOf = (over: { secrets?: SecretsApi | undefined, session?: boolean } = {}): ReturnType<typeof createPageVault> => createPageVault({ store: createMemoryStore(), secrets: 'secrets' in over ? over.secrets : secrets, ...(over.session === undefined ? {} : { session: over.session }) })

describe('keeping the feeds an earlier version made, in the page', () => {
  it('keeps every record under the id it was named by, so the page finds each as the feed of that site and label', async () => {
    const vault = vaultOf()
    const carry = createFeedCarry({ vault, secrets })
    expect(await carry.keep(fileOf({ [feedIdOf(SITE, 'main')]: RECORD, [feedIdOf(SITE, 'blog')]: RECORD, [`fb-${feedIdOf(SITE, 'x').slice(3, 27)}`]: COUNT }))).toBe('carried')
    await vault.ready()
    expect(vault.ids()).toHaveLength(3)
    expect(await vault.get(feedIdOf(SITE, 'main'))).toBe(RECORD)
    const found = await createFeedKeys(vault).find(SITE, 'main')
    expect(found.state === 'ok' && [found.record.next, found.record.manifest]).toEqual([3n, '33'.repeat(32)])
    expect((await createFeedKeys(vault).find(OTHER, 'main')).state).toBe('none')
    expect(await vault.persistent()).toBe(true)
  })

  it('keeps nothing without a keyring that seals, because a record kept for this run only is lost at the next start while the browser forgot its own', async () => {
    const file = fileOf({ [feedIdOf(SITE, 'main')]: RECORD })
    for (const over of [{ secrets: undefined }, { secrets: { ...secrets, available: async () => false } }, { session: true }]) {
      const vault = vaultOf(over)
      const carry = createFeedCarry({ vault, secrets: 'secrets' in over ? over.secrets : secrets })
      expect(await carry.keep(file)).toBe('failed')
      await vault.ready()
      expect(vault.ids()).toEqual([])
    }
  })

  it('keeps nothing of a file it cannot read as the browser writes it', async () => {
    const id = feedIdOf(SITE, 'main')
    const many = Object.fromEntries(Array.from({ length: 4097 }, (_, index) => [`fb-${index.toString(16).padStart(24, '0')}`, sealed('x')]))
    for (const text of [
      'not json',
      fileOf({ [id]: RECORD }, { v: 2 }),
      JSON.stringify({ v: 1, entries: [sealed(RECORD)] }),
      JSON.stringify({ v: 1, entries: null }),
      JSON.stringify({ v: 1, entries: { [id]: 7 } }),
      JSON.stringify({ v: 1, entries: { 'fk-not-an-id': sealed(RECORD) } }),
      JSON.stringify({ v: 1, entries: { [`fu-${id.slice(3, 27)}`]: sealed(RECORD) } }),
      JSON.stringify({ v: 1, entries: many })
    ]) {
      const vault = vaultOf()
      expect(await createFeedCarry({ vault, secrets }).keep(text), text.slice(0, 40)).toBe('failed')
      await vault.ready()
      expect(vault.ids()).toEqual([])
    }
  })

  it('keeps nothing when one record cannot be opened by this page, not even the ones before it', async () => {
    const vault = vaultOf()
    const file = fileOf({ [feedIdOf(SITE, 'main')]: RECORD, [feedIdOf(SITE, 'blog')]: RECORD })
    let opened = 0
    const failing: SecretsApi = { ...secrets, decrypt: async (bytes) => { opened += 1; if (opened === 2) throw new Error('not sealed for this page'); return xor(bytes) } }
    expect(await createFeedCarry({ vault, secrets: failing }).keep(file)).toBe('failed')
    await vault.ready()
    expect(vault.ids()).toEqual([])
  })

  it('takes back the records it wrote when a later one cannot be kept', async () => {
    const vault = vaultOf()
    const stuck = feedIdOf(SITE, 'third')
    const refusing = { ...vault, put: async (id: string, secret: string) => id === stuck ? false : await vault.put(id, secret) }
    const carry = createFeedCarry({ vault: refusing, secrets })
    expect(await carry.keep(fileOf({ [feedIdOf(SITE, 'main')]: RECORD, [feedIdOf(SITE, 'blog')]: RECORD, [stuck]: RECORD }))).toBe('failed')
    await vault.ready()
    expect(vault.ids()).toEqual([])
  })

  it('leaves a feed the page already holds under that id and label with another key as it is, says the file is not to be confirmed, and counts it left: the earlier key stays the site\'s earlier address in the browser\'s file', async () => {
    const vault = vaultOf()
    await vault.ready()
    const held = feedIdOf(SITE, 'main')
    await vault.put(held, '{"v":1,"key":"44","later":true}')
    const left = vi.fn()
    const carry = createFeedCarry({ vault, secrets, left })
    expect(await carry.keep(fileOf({ [held]: RECORD, [feedIdOf(SITE, 'blog')]: RECORD }))).toBe('collided')
    expect(left).toHaveBeenCalledExactlyOnceWith(1)
    expect(await vault.get(held)).toBe('{"v":1,"key":"44","later":true}')
    expect(await vault.get(feedIdOf(SITE, 'blog'))).toBe(RECORD)
    await carry.undo()
    expect(await vault.get(held)).toBe('{"v":1,"key":"44","later":true}')
    expect(vault.has(feedIdOf(SITE, 'blog'))).toBe(false)
  })

  it('does not count a feed it could not read as one left, and does not confirm the file: the browser keeps its record and offers it again', async () => {
    const vault = vaultOf()
    await vault.ready()
    const held = feedIdOf(SITE, 'main')
    const other = feedIdOf(SITE, 'blog')
    await vault.put(held, RECORD)
    await vault.put(other, '{"v":1,"key":"44","later":true}')
    let refusing = true
    const reading = { ...vault, read: async (id: string) => refusing && id === held ? { state: 'refused' as const } : await vault.read(id) }
    const left = vi.fn()
    const carry = createFeedCarry({ vault: reading, secrets, left })
    expect(await carry.keep(fileOf({ [held]: RECORD }))).toBe('collided')
    expect(left).not.toHaveBeenCalled()
    expect(await vault.get(held)).toBe(RECORD)
    // A feed the page does hold with another key is still counted left, beside one that could not be read.
    expect(await carry.keep(fileOf({ [held]: RECORD, [other]: RECORD }))).toBe('collided')
    expect(left).toHaveBeenCalledExactlyOnceWith(1)
    // Once the read answers, the same file with the same contents is held already and is confirmed.
    refusing = false
    left.mockClear()
    expect(await carry.keep(fileOf({ [held]: RECORD }))).toBe('carried')
    expect(left).not.toHaveBeenCalled()
  })

  it('counts a feed the page holds and cannot open as left, since its record is the browser\'s only copy of that key', async () => {
    const vault = vaultOf()
    await vault.ready()
    const held = feedIdOf(SITE, 'main')
    await vault.put(held, RECORD)
    const left = vi.fn()
    const carry = createFeedCarry({ vault: { ...vault, read: async () => ({ state: 'unreadable' }) }, secrets, left })
    expect(await carry.keep(fileOf({ [held]: RECORD }))).toBe('collided')
    expect(left).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('holds a record the page already has with the same contents as carried, and a site\'s count of writes the page already has as its own, with nothing left', async () => {
    const vault = vaultOf()
    await vault.ready()
    const feed = feedIdOf(SITE, 'main')
    const count = `fb-${feed.slice(3, 27)}`
    await vault.put(feed, RECORD)
    await vault.put(count, '{"v":1,"day":2,"writes":1}')
    const left = vi.fn()
    expect(await createFeedCarry({ vault, secrets, left }).keep(fileOf({ [feed]: RECORD, [count]: COUNT }))).toBe('carried')
    expect(left).not.toHaveBeenCalled()
    expect(await vault.get(count)).toBe('{"v":1,"day":2,"writes":1}')
  })

  it('takes back the records the last keep wrote, and none of another', async () => {
    const vault = vaultOf()
    const carry = createFeedCarry({ vault, secrets })
    expect(await carry.keep(fileOf({ [feedIdOf(SITE, 'main')]: RECORD }))).toBe('carried')
    expect(await carry.keep(fileOf({ [feedIdOf(OTHER, 'main')]: RECORD }))).toBe('carried')
    await carry.undo()
    expect(vault.has(feedIdOf(OTHER, 'main'))).toBe(false)
    expect(vault.has(feedIdOf(SITE, 'main'))).toBe(true)
    await carry.undo()
    expect(vault.has(feedIdOf(SITE, 'main'))).toBe(true)
  })
})

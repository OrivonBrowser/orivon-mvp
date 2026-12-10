import { describe, expect, it } from 'vitest'
import { createFeedKeys, feedIdOf } from '../../publisher/feed-keys.js'
import { createPageVault } from '../../publisher/page-vault.js'
import type { SecretsApi } from '../../node/secret.js'
import { forgetFeeds } from '../forget-feeds.js'
import { createMemoryStore } from '../page-store.js'

const SITES = ['a1'.repeat(16), 'b2'.repeat(16), 'c3'.repeat(16)] as const
const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
const keyring: SecretsApi = { available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }

/** A vault with two feeds under each site id, made as the page makes them. */
async function held (): Promise<{ vault: ReturnType<typeof createPageVault>, feeds: ReturnType<typeof createFeedKeys> }> {
  const vault = createPageVault({ store: createMemoryStore(), secrets: keyring })
  await vault.ready()
  const feeds = createFeedKeys(vault)
  for (const id of SITES) for (const label of ['main', 'blog']) expect((await feeds.create(id, label)).state).toBe('ok')
  return { vault, feeds }
}

describe('what a Delete of a site does to the feeds kept for it', () => {
  it('drops every feed of each id it ended and keeps the feeds of the others', async () => {
    const { feeds } = await held()
    await forgetFeeds(feeds, [SITES[0], SITES[1]])
    expect(await feeds.count(SITES[0])).toBe(0)
    expect(await feeds.count(SITES[1])).toBe(0)
    expect(await feeds.count(SITES[2])).toBe(2)
  })

  it('drops nothing on a Clear, which ends no id', async () => {
    const { feeds, vault } = await held()
    const before = [...vault.ids()].sort()
    await forgetFeeds(feeds, [])
    expect([...vault.ids()].sort()).toEqual(before)
    for (const id of SITES) expect(await feeds.count(id)).toBe(2)
  })

  it('leaves a site that is not told again as none, so a new id after a Delete starts with no feed', async () => {
    const { feeds } = await held()
    await forgetFeeds(feeds, [SITES[0]])
    expect((await feeds.find(SITES[0], 'main')).state).toBe('none')
    expect((await feeds.create(SITES[0], 'main')).state === 'ok').toBe(true)
    expect(await feeds.count(SITES[0])).toBe(1)
  })

  it('tries every id when one cannot be removed, then says the first failure', async () => {
    const { vault } = await held()
    const stuck = feedIdOf(SITES[0], 'main').slice(0, 'fk-'.length + 24)
    const failing = createFeedKeys({
      ...vault,
      remove: async (id: string) => {
        if (id.startsWith(stuck)) throw new Error('the page\'s storage could not be written')
        await vault.remove(id)
      }
    })
    await expect(forgetFeeds(failing, [SITES[0], SITES[1], SITES[2]])).rejects.toThrow('the page\'s storage could not be written')
    // The records of the ids after the one that failed are gone; the failing id's stay.
    expect(vault.ids().filter((id) => id.startsWith(stuck))).toHaveLength(2)
    expect(vault.ids().filter((id) => id.startsWith('fk-') && !id.startsWith(stuck))).toEqual([])
  })
})

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_FILE, OFFER_INDEX, OFFER_NOT_READY } from '../../../../integrations/host-offer-wire.js'
import type { HostOffer } from '../../../../main/integration-host/host-offer.js'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../main/keyring/credential-vault.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { SiteIds } from '../../../../main/verifier/site-ids.js'
import { FEED_CARRY_PATH, FEED_CARRY_STATE, FEED_RECORDS_FILE } from '../../integration/declaration.js'
import { forgetFeeds } from '../../integration/forget-feeds.js'
import { createMemoryStore } from '../../integration/page-store.js'
import { importOffered } from '../../node/import-offered.js'
import type { ImportDeps } from '../../node/import-offered.js'
import { createFeedCarry } from '../../node/feed-carry.js'
import type { SecretsApi } from '../../node/secret.js'
import { callerHash } from '../../publisher/feed-limits.js'
import { createFeedKeys, feedIdOf } from '../../publisher/feed-keys.js'
import { createPageVault } from '../../publisher/page-vault.js'
import { feedCarryOffer } from '../feed-carry.js'
import type { FeedCarryDeps } from '../feed-carry.js'

const SALT = 'ab'.repeat(32)
const GARDEN = 'https://garden.example'
const SHOP = 'https://shop.example'
const STRANGER = 'https://stranger.example'
const BATCH = 'ee'.repeat(32)
/** The host the node's page is, and another integration's: an id is the same whichever host a call for the site is made to. */
const NODE = integrationPrincipal('https://swarm.example', 'swarm-node') ?? ''
const ELSEWHERE = integrationPrincipal('https://elsewhere.example', 'page') ?? ''

/** The browser's function that hands every call its id, over the file the profile keeps them in: the carry names a record with what it hands, never with a construction of its own. */
let ids: SiteIds
const idOf = (principal: string): string => ids.hand(NODE, { owner: principal })

const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
const pageSecrets: SecretsApi = { available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }

class Waiting extends Error {}

const folders: string[] = []
beforeEach(() => {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-feed-ids-'))
  folders.push(folder)
  ids = new SiteIds(folder, () => SALT, () => {})
})
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

interface Profile {
  readonly folder: string
  readonly feeds: ReturnType<typeof createFeedKeys>
  readonly vault: ReturnType<typeof createCredentialVault>
}

/** A profile as an earlier version left it: the feeds of the sites it served, one credential file, one record per site and label, and the count of each site's writes. */
async function earlierProfile (): Promise<Profile> {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-feeds-'))
  folders.push(folder)
  const vault = createCredentialVault({ path: join(folder, FEED_RECORDS_FILE), storage: createFakeKeyring() })
  const feeds = createFeedKeys(vault)
  for (const principal of [GARDEN, SHOP, STRANGER]) {
    for (const label of ['main', 'blog']) expect((await feeds.create(principal, label)).state).toBe('ok')
    expect(await feeds.setManifest(principal, 'main', 'aa'.repeat(32))).toBe(true)
    expect(await feeds.advance(principal, 'main', 4n)).toBe(true)
    expect(await feeds.stamp(principal, BATCH, 1_700_000_000_000)).toBe('ok')
  }
  return { folder, feeds, vault }
}

interface Browser {
  readonly deps: FeedCarryDeps
  readonly said: string[]
  readonly refused: string[]
  readonly noted: string[]
  state: { sealing: 'ready' | 'waiting' | 'failing' }
}

/** The browser's end: its known principals, the id each has, what seals for the page and what it says to the report. */
function browserOf (folder: string, known: readonly string[] = [GARDEN, SHOP], over: Partial<FeedCarryDeps> = {}): Browser {
  const said: string[] = []
  const refused: string[] = []
  const noted: string[] = []
  const state: Browser['state'] = { sealing: 'ready' }
  const deps: FeedCarryDeps = {
    folder,
    principals: async () => known,
    siteIdOf: (principal) => known.includes(principal) ? idOf(principal) : undefined,
    vault: (file) => createCredentialVault({ path: join(folder, file), storage: createFakeKeyring() }),
    seal: async (plain) => {
      if (state.sealing === 'waiting') throw new Waiting('not ready')
      if (state.sealing === 'failing') throw new Error('the secret store refused')
      return xor(plain)
    },
    open: async (sealed) => xor(sealed),
    notReady: (error) => error instanceof Waiting,
    note: (secret) => { noted.push(secret) },
    say: (line) => { said.push(line) },
    refuse: (why) => { refused.push(why) },
    ...over
  }
  return { deps, said, refused, noted, state }
}

/** The browser's door to the page, as the page's fetch sees it. */
function doorOf (offer: HostOffer, word: { ok: boolean } = { ok: true }): ImportDeps['fetch'] {
  return async (input, init) => {
    if (input === OFFER_INDEX) return new Response(JSON.stringify(offer.offered))
    if (input.startsWith(OFFER_FILE)) {
      const body = await offer.read(decodeURIComponent(input.slice(input.indexOf('=') + 1)))
      return body === undefined ? new Response(null, { status: 404 }) : new Response(body)
    }
    if (input === OFFER_DONE && init?.method === 'POST') {
      try {
        await offer.imported(JSON.parse(init.body ?? '{}'))
      } catch {
        return new Response(null, { status: 500 })
      }
      return new Response(null, { status: word.ok ? 204 : 500 })
    }
    return new Response(null, { status: 404 })
  }
}

interface Page {
  readonly vault: ReturnType<typeof createPageVault>
  readonly feeds: ReturnType<typeof createFeedKeys>
  readonly deps: (offer: HostOffer) => ImportDeps
}

/** The node's page, with its own storage and vault; `sealing` is what seals its vault, null for a page that cannot. */
function page (sealing: SecretsApi | null = pageSecrets): Page {
  const secrets = sealing ?? undefined
  const vault = createPageVault({ store: createMemoryStore(), secrets })
  return { vault, feeds: createFeedKeys(vault), deps: (offer) => ({ fetch: doorOf(offer), store: createMemoryStore(), secrets, keep: () => {}, forget: () => {}, feeds: createFeedCarry({ vault, secrets }) }) }
}

async function offerOf (browser: Browser): Promise<HostOffer> {
  const offer = await feedCarryOffer(browser.deps)()
  if (offer === undefined || offer === OFFER_NOT_READY || 'failed' in offer) throw new Error('no offer was made')
  return offer
}

const stateOf = (folder: string): unknown => existsSync(join(folder, FEED_CARRY_STATE)) ? JSON.parse(readFileSync(join(folder, FEED_CARRY_STATE), 'utf8')) : undefined
/** The records of `principal` the earlier file holds now, read afresh: the profile's own vault was opened before the browser removed any. */
const recordsOf = (profile: Profile, principal: string): string[] => createCredentialVault({ path: join(profile.folder, FEED_RECORDS_FILE), storage: createFakeKeyring() }).ids().filter((id) => id.includes(callerHash(principal)))

describe('the feeds an earlier version made, carried from the profile into the node\'s page', () => {
  it('offers one file that holds the records of the sites the browser knows, and names no site, label or key in the clear', async () => {
    const profile = await earlierProfile()
    const browser = browserOf(profile.folder)
    const offer = await offerOf(browser)
    expect(offer.offered.files.map((file) => file.path)).toEqual([FEED_CARRY_PATH])
    expect(offer.offered.values).toEqual({})
    const body = await new Response(await offer.read(FEED_CARRY_PATH)).text()
    const { v, entries } = JSON.parse(body) as { v: number, entries: Record<string, string> }
    expect(v).toBe(1)
    // Two sites, each with two feeds and the count of its writes.
    expect(Object.keys(entries).sort()).toEqual([GARDEN, SHOP].flatMap((principal) => ['main', 'blog'].map((label) => feedIdOf(idOf(principal), label)).concat(`fb-${callerHash(idOf(principal))}`)).sort())
    expect(offer.offered.files[0]?.size).toBe(new TextEncoder().encode(body).length)
    const secrets = await Promise.all([GARDEN, SHOP].flatMap((principal) => ['main', 'blog'].map(async (label) => {
      const found = await profile.feeds.find(principal, label)
      return found.state === 'ok' ? [Buffer.from(found.record.key).toString('hex'), found.record.topic] : []
    })))
    for (const secret of secrets.flat()) expect(body).not.toContain(secret)
    for (const named of [GARDEN, SHOP, STRANGER, idOf(GARDEN), idOf(SHOP)]) expect(`${body}${JSON.stringify(offer.offered)}`).not.toContain(named)
    expect(browser.noted.length).toBeGreaterThan(0)
  })

  it('names each record by exactly what the page asks for: the id of the site and the label, and moves nothing else', async () => {
    const profile = await earlierProfile()
    const taking = page()
    expect(await importOffered(taking.deps(await offerOf(browserOf(profile.folder))))).toBe('imported')
    await taking.vault.ready()
    expect([...taking.vault.ids()].sort()).toEqual([GARDEN, SHOP].flatMap((principal) => ['main', 'blog'].map((label) => feedIdOf(idOf(principal), label)).concat(`fb-${callerHash(idOf(principal))}`)).sort())
    for (const principal of [GARDEN, SHOP]) {
      const before = await profile.feeds.find(principal, 'main')
      const after = await taking.feeds.find(idOf(principal), 'main')
      expect(before.state === 'ok' && after.state === 'ok' && after.record).toMatchObject({ topic: before.state === 'ok' ? before.record.topic : '', manifest: 'aa'.repeat(32), next: 5n })
      expect(before.state === 'ok' && after.state === 'ok' && Buffer.from(after.record.key).equals(Buffer.from(before.record.key))).toBe(true)
      // A feed made before the move is the page's to keep making updates for, and the count of writes is carried with it.
      expect(await taking.feeds.count(idOf(principal))).toBe(2)
    }
    // The page asks for a feed by the id it is handed, so no other id reaches a feed of the sites: two sites with the same label hold two feeds.
    const first = await taking.feeds.find(idOf(GARDEN), 'main')
    const second = await taking.feeds.find(idOf(SHOP), 'main')
    expect(first.state === 'ok' && second.state === 'ok' && first.record.owner !== second.record.owner).toBe(true)
    expect((await taking.feeds.find(idOf(STRANGER), 'main')).state).toBe('none')
    expect((await taking.feeds.find(GARDEN, 'main')).state).toBe('none')
  })

  it('leaves the feeds no known principal owns where they are, and keeps the file while any is left', async () => {
    const profile = await earlierProfile()
    const taking = page()
    expect(await importOffered(taking.deps(await offerOf(browserOf(profile.folder))))).toBe('imported')
    expect(recordsOf(profile, GARDEN)).toEqual([])
    expect(recordsOf(profile, SHOP)).toEqual([])
    const left = createCredentialVault({ path: join(profile.folder, FEED_RECORDS_FILE), storage: createFakeKeyring() })
    expect(left.ids().filter((id) => id.includes(callerHash(STRANGER))).length).toBe(3)
    expect(existsSync(join(profile.folder, FEED_RECORDS_FILE))).toBe(true)
    expect(stateOf(profile.folder)).toEqual({ state: 'done' })
    // Nothing is offered again.
    expect(await feedCarryOffer(browserOf(profile.folder).deps)()).toBeUndefined()
  })

  it('removes the file with the last record, when every principal that had feeds is known', async () => {
    const profile = await earlierProfile()
    const taking = page()
    const browser = browserOf(profile.folder, [GARDEN, SHOP, STRANGER])
    expect(await importOffered(taking.deps(await offerOf(browser)))).toBe('imported')
    expect(existsSync(join(profile.folder, FEED_RECORDS_FILE))).toBe(false)
    expect(browser.said.join('\n')).toContain('9 feed records were moved')
    expect(browser.said.join('\n')).not.toContain('example')
    expect(browser.refused).toEqual([])
  })

  it('keeps every record when the page says it kept none, and offers them again at the next start', async () => {
    const profile = await earlierProfile()
    const browser = browserOf(profile.folder)
    const offer = await offerOf(browser)
    await offer.imported({ ok: false })
    expect(browser.refused).toEqual(['feeds-not-kept'])
    expect(existsSync(join(profile.folder, FEED_RECORDS_FILE))).toBe(true)
    expect(recordsOf(profile, GARDEN)).toHaveLength(3)
    expect(stateOf(profile.folder)).toBeUndefined()
    expect((await offerOf(browserOf(profile.folder))).offered.files.map((file) => file.path)).toEqual([FEED_CARRY_PATH])
  })

  it('keeps every record when the page names a file of another size or another path, and when it lists nothing', async () => {
    for (const said of [
      { ok: true as const, files: [{ path: FEED_CARRY_PATH, size: 1 }] },
      { ok: true as const, files: [{ path: 'other.json', size: 1 }] },
      { ok: true as const, files: [] }
    ]) {
      const profile = await earlierProfile()
      const browser = browserOf(profile.folder)
      await (await offerOf(browser)).imported(said)
      expect(browser.refused).toEqual(['feeds-not-kept'])
      expect(recordsOf(profile, GARDEN)).toHaveLength(3)
      expect(recordsOf(profile, SHOP)).toHaveLength(3)
      expect(stateOf(profile.folder)).toBeUndefined()
    }
  })

  it('keeps every record when the page has no keyring to keep them sealed, and the page keeps none of them', async () => {
    const profile = await earlierProfile()
    const browser = browserOf(profile.folder)
    const taking = page(null)
    expect(await importOffered(taking.deps(await offerOf(browser)))).toBe('none')
    await taking.vault.ready()
    expect(taking.vault.ids()).toEqual([])
    expect(browser.refused).toEqual(['feeds-not-kept'])
    expect(recordsOf(profile, GARDEN)).toHaveLength(3)
  })

  it('finishes the removal at the next ask when the browser was stopped after the page kept them', async () => {
    const profile = await earlierProfile()
    writeFileSync(join(profile.folder, FEED_CARRY_STATE), JSON.stringify({ state: 'imported' }))
    const browser = browserOf(profile.folder)
    expect(await feedCarryOffer(browser.deps)()).toBeUndefined()
    expect(recordsOf(profile, GARDEN)).toEqual([])
    expect(recordsOf(profile, SHOP)).toEqual([])
    expect(recordsOf(profile, STRANGER)).toHaveLength(3)
    expect(stateOf(profile.folder)).toEqual({ state: 'done' })
  })

  it('writes the ids it moved before it forgets them, and a start after a stop between the two forgets those and no other, whoever the browser can name by then', async () => {
    const profile = await earlierProfile()
    const real = createCredentialVault({ path: join(profile.folder, FEED_RECORDS_FILE), storage: createFakeKeyring() })
    const moved = [...recordsOf(profile, GARDEN), ...recordsOf(profile, SHOP)].sort()
    expect(moved).toHaveLength(6)
    // The browser stops after it wrote that the page kept them, and before the records went.
    const stopping = browserOf(profile.folder, [GARDEN, SHOP], { vault: () => ({ ids: real.ids, has: real.has, get: real.get, read: real.read, remove: async () => { throw new Error('the browser stopped') } }) })
    const offer = await offerOf(stopping)
    // The word is answered all the same: the state says the page holds them, so the next start finishes.
    await offer.imported({ ok: true, files: [{ path: FEED_CARRY_PATH, size: offer.offered.files[0]?.size ?? 0 }] })
    const written = stateOf(profile.folder) as { state: string, moved: string[] }
    expect(written.state).toBe('imported')
    expect([...written.moved].sort()).toEqual(moved)
    expect(JSON.stringify(written)).not.toContain('example')
    // The next start names no principal at all: what was moved goes all the same, and the stranger's records, which the move never carried, stay.
    const next = browserOf(profile.folder, [])
    expect(await feedCarryOffer(next.deps)()).toBeUndefined()
    expect(next.refused).toEqual([])
    expect(recordsOf(profile, GARDEN)).toEqual([])
    expect(recordsOf(profile, SHOP)).toEqual([])
    expect(recordsOf(profile, STRANGER)).toHaveLength(3)
    expect(stateOf(profile.folder)).toEqual({ state: 'done' })
  })

  it('forgets only the ids the state lists, never a record the first offer did not carry, even one whose principal and id can be named now', async () => {
    const profile = await earlierProfile()
    const carried = recordsOf(profile, GARDEN)
    writeFileSync(join(profile.folder, FEED_CARRY_STATE), JSON.stringify({ state: 'imported', moved: carried }))
    const browser = browserOf(profile.folder, [GARDEN, SHOP])
    expect(await feedCarryOffer(browser.deps)()).toBeUndefined()
    expect(recordsOf(profile, GARDEN)).toEqual([])
    expect(recordsOf(profile, SHOP)).toHaveLength(3)
    expect(recordsOf(profile, STRANGER)).toHaveLength(3)
    expect(stateOf(profile.folder)).toEqual({ state: 'done' })
  })

  it('forgets nothing the state lists that is no feed record, and leaves a state whose list is not a list of ids exactly as it is', async () => {
    const profile = await earlierProfile()
    const vault = createCredentialVault({ path: join(profile.folder, FEED_RECORDS_FILE), storage: createFakeKeyring() })
    await vault.put('fu-0123456789ab', 'the earlier list of uploads')
    writeFileSync(join(profile.folder, FEED_CARRY_STATE), JSON.stringify({ state: 'imported', moved: ['fu-0123456789ab', ...recordsOf(profile, GARDEN)] }))
    expect(await feedCarryOffer(browserOf(profile.folder).deps)()).toBeUndefined()
    expect(createCredentialVault({ path: join(profile.folder, FEED_RECORDS_FILE), storage: createFakeKeyring() }).has('fu-0123456789ab')).toBe(true)
    expect(recordsOf(profile, GARDEN)).toEqual([])
    for (const moved of ['everything', [1, 2], { all: true }]) {
      const text = JSON.stringify({ state: 'imported', moved })
      writeFileSync(join(profile.folder, FEED_CARRY_STATE), text)
      expect(await feedCarryOffer(browserOf(profile.folder).deps)()).toBeUndefined()
      expect(readFileSync(join(profile.folder, FEED_CARRY_STATE), 'utf8')).toBe(text)
      expect(recordsOf(profile, SHOP)).toHaveLength(3)
    }
  })

  /** The earlier file as a later version leaves it: text this version does not read. Answers what it holds now and what it held. */
  const laterVersion = (folder: string): { readonly before: string, readonly now: string } => {
    const path = join(folder, FEED_RECORDS_FILE)
    const before = readFileSync(path, 'utf8')
    const now = JSON.stringify({ ...(JSON.parse(before) as object), version: 2 })
    writeFileSync(path, now)
    return { before, now }
  }

  it('forgets nothing and leaves the state as it is when the earlier file cannot be read after the page kept the records, and finishes once it can', async () => {
    for (const listed of [true, false]) {
      const profile = await earlierProfile()
      const moved = [...recordsOf(profile, GARDEN), ...recordsOf(profile, SHOP)]
      const written = JSON.stringify(listed ? { state: 'imported', moved } : { state: 'imported' })
      writeFileSync(join(profile.folder, FEED_CARRY_STATE), written)
      const { before, now } = laterVersion(profile.folder)
      const browser = browserOf(profile.folder)
      expect(await feedCarryOffer(browser.deps)()).toBeUndefined()
      // Every other site's feed keys are in that file: it is not taken for an empty one and removed, and the move is not recorded as done.
      expect(browser.refused).toEqual(['feeds-locked'])
      expect(readFileSync(join(profile.folder, FEED_RECORDS_FILE), 'utf8')).toBe(now)
      expect(readFileSync(join(profile.folder, FEED_CARRY_STATE), 'utf8')).toBe(written)
      // The next start reads the file again and finishes what the stop left.
      writeFileSync(join(profile.folder, FEED_RECORDS_FILE), before)
      const next = browserOf(profile.folder)
      expect(await feedCarryOffer(next.deps)()).toBeUndefined()
      expect(next.refused).toEqual([])
      expect(recordsOf(profile, GARDEN)).toEqual([])
      expect(recordsOf(profile, SHOP)).toEqual([])
      expect(recordsOf(profile, STRANGER)).toHaveLength(3)
      expect(stateOf(profile.folder)).toEqual({ state: 'done' })
    }
  })

  it('offers nothing and names the reason when the earlier file cannot be read at the first start, and keeps it', async () => {
    const profile = await earlierProfile()
    const { now } = laterVersion(profile.folder)
    const browser = browserOf(profile.folder)
    expect(await feedCarryOffer(browser.deps)()).toBeUndefined()
    expect(browser.refused).toEqual(['feeds-locked'])
    expect(readFileSync(join(profile.folder, FEED_RECORDS_FILE), 'utf8')).toBe(now)
    expect(stateOf(profile.folder)).toBeUndefined()
  })

  it('offers nothing once the move is done, and when the state it left cannot be read', async () => {
    for (const text of [JSON.stringify({ state: 'done' }), 'not json', JSON.stringify({ state: 'other' })]) {
      const profile = await earlierProfile()
      writeFileSync(join(profile.folder, FEED_CARRY_STATE), text)
      expect(await feedCarryOffer(browserOf(profile.folder).deps)()).toBeUndefined()
      expect(recordsOf(profile, GARDEN)).toHaveLength(3)
    }
  })

  it('offers nothing when no earlier file is there, or when no known principal has a record in it', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'orivon-swarm-feeds-'))
    folders.push(empty)
    expect(await feedCarryOffer(browserOf(empty).deps)()).toBeUndefined()
    const profile = await earlierProfile()
    const browser = browserOf(profile.folder, [])
    expect(await feedCarryOffer(browser.deps)()).toBeUndefined()
    expect(browser.refused).toEqual([])
    expect(recordsOf(profile, GARDEN)).toHaveLength(3)
  })

  it('gives no offer and keeps the node up when the secret store cannot open a record, and names the reason as a closed code', async () => {
    const profile = await earlierProfile()
    const browser = browserOf(profile.folder, [GARDEN, SHOP], { vault: () => ({ ids: () => [feedIdOf(GARDEN, 'main')], has: () => true, get: async () => undefined, read: async () => ({ state: 'none' }), remove: async () => {} }) })
    expect(await feedCarryOffer(browser.deps)()).toBeUndefined()
    expect(browser.refused).toEqual(['feeds-locked'])
    expect(existsSync(join(profile.folder, FEED_CARRY_STATE))).toBe(false)
  })

  it('gives no offer and no failure when the file cannot be read or the records cannot be sealed', async () => {
    const profile = await earlierProfile()
    const unreadable = browserOf(profile.folder, [GARDEN, SHOP], { vault: () => ({ ids: () => { throw new Error('the file is not readable') }, has: () => false, get: async () => undefined, read: async () => ({ state: 'none' }), remove: async () => {} }) })
    expect(await feedCarryOffer(unreadable.deps)()).toBeUndefined()
    expect(unreadable.refused).toEqual(['feeds-not-sealed'])
    const refusing = browserOf(profile.folder)
    refusing.state.sealing = 'failing'
    expect(await feedCarryOffer(refusing.deps)()).toBeUndefined()
    expect(refusing.refused).toEqual(['feeds-not-sealed'])
    expect(recordsOf(profile, GARDEN)).toHaveLength(3)
  })

  it('says not ready while the browser cannot seal yet, writes nothing, and offers when it can', async () => {
    const profile = await earlierProfile()
    const browser = browserOf(profile.folder)
    browser.state.sealing = 'waiting'
    expect(await feedCarryOffer(browser.deps)()).toBe(OFFER_NOT_READY)
    expect(browser.refused).toEqual([])
    expect(existsSync(join(profile.folder, FEED_CARRY_STATE))).toBe(false)
    browser.state.sealing = 'ready'
    expect((await offerOf(browser)).offered.files).toHaveLength(1)
  })

  it('refuses a sealing that does not open to what was sealed, and offers nothing', async () => {
    const profile = await earlierProfile()
    const browser = browserOf(profile.folder, [GARDEN, SHOP], { open: async () => new Uint8Array(3) })
    expect(await feedCarryOffer(browser.deps)()).toBeUndefined()
    expect(browser.refused).toEqual(['feeds-not-sealed'])
  })

  it('never hands one site the records of another: each lands under the id of its own principal', async () => {
    const profile = await earlierProfile()
    const taking = page()
    expect(await importOffered(taking.deps(await offerOf(browserOf(profile.folder, [GARDEN]))))).toBe('imported')
    await taking.vault.ready()
    expect(await taking.feeds.count(idOf(GARDEN))).toBe(2)
    expect(await taking.feeds.count(idOf(SHOP))).toBe(0)
    expect(recordsOf(profile, SHOP)).toHaveLength(3)
    expect(recordsOf(profile, GARDEN)).toEqual([])
    const gardenOnPage = await taking.feeds.find(idOf(GARDEN), 'main')
    const shop = await profile.feeds.find(SHOP, 'main')
    expect(gardenOnPage.state === 'ok' && shop.state === 'ok' && gardenOnPage.record.owner !== shop.record.owner).toBe(true)
  })

  it('names each record by the id a call for its principal is handed, whichever host the call is made to, and by the vectors the ids were always made with', async () => {
    // Vectors made once from the construction an earlier version scoped a site's names by: every feed that version kept is carried under these ids, so a change to the function that hands them would strand the feeds.
    expect(idOf(GARDEN)).toBe('F1BAsHDh5X94gCz07FF21lHbxqZ4Ja70iMBTjlCRi5g')
    expect(idOf(SHOP)).toBe('C56XvqkLALvU8fjNxRok7m8bjsJzEFPjEseOdgNQL7Y')
    const other = mkdtempSync(join(tmpdir(), 'orivon-swarm-feed-ids-'))
    folders.push(other)
    expect(new SiteIds(other, () => 'cd'.repeat(32), () => {}).hand(NODE, { owner: GARDEN })).toBe('4uKAC9q-BIxogrpmsOwZOrsVC0TpWEQtc1jXwiRg3kg')
    expect(idOf(GARDEN)).not.toBe(idOf(SHOP))
    expect(idOf(GARDEN)).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(idOf(GARDEN)).not.toContain('garden')
    expect(idOf(GARDEN)).not.toContain(SALT)

    const profile = await earlierProfile()
    const taking = page()
    expect(await importOffered(taking.deps(await offerOf(browserOf(profile.folder))))).toBe('imported')
    await taking.vault.ready()
    for (const principal of [GARDEN, SHOP]) {
      // The page is handed one id for the site on every call it makes for it, from any host, and finds the feed the carry left there.
      const handed = ids.hand(ELSEWHERE, { owner: principal })
      expect(handed).toBe(idOf(principal))
      expect(await taking.feeds.count(handed)).toBe(2)
      const found = await taking.feeds.find(handed, 'main')
      const before = await profile.feeds.find(principal, 'main')
      expect(found.state === 'ok' && before.state === 'ok' && found.record.owner === before.record.owner && found.record.topic === before.record.topic).toBe(true)
    }
  })

  it('is told to the page by a Delete of the site: the id each carried feed landed under is owed to the node\'s page, which drops those feeds and no other site\'s', async () => {
    const profile = await earlierProfile()
    const taking = page()
    expect(await importOffered(taking.deps(await offerOf(browserOf(profile.folder))))).toBe('imported')
    await taking.vault.ready()
    const [garden, shop] = [idOf(GARDEN), idOf(SHOP)]
    // The carry named the ids for the node's page, so a site deleted before it made another call is still told to it.
    expect(ids.owedTo(NODE)).toEqual([])
    ids.end(GARDEN)
    expect(ids.owedTo(NODE)).toEqual([garden])
    expect(ids.owedTo(ELSEWHERE)).toEqual([])
    await forgetFeeds(taking.feeds, ids.owedTo(NODE))
    expect(await taking.feeds.count(garden)).toBe(0)
    expect((await taking.feeds.find(garden, 'main')).state).toBe('none')
    expect(await taking.feeds.count(shop)).toBe(2)
    // The same site opened again is handed another id, which holds no feed of the earlier one.
    expect(idOf(GARDEN)).not.toBe(garden)
    expect(await taking.feeds.count(idOf(GARDEN))).toBe(0)
  })

  it('carries the records of the principals whose id can be named and leaves the others where they are, for the next start', async () => {
    const profile = await earlierProfile()
    const taking = page()
    const browser = browserOf(profile.folder, [GARDEN, SHOP], { siteIdOf: (principal) => principal === GARDEN ? undefined : idOf(principal) })
    expect(await importOffered(taking.deps(await offerOf(browser)))).toBe('imported')
    await taking.vault.ready()
    expect(await taking.feeds.count(idOf(SHOP))).toBe(2)
    expect(await taking.feeds.count(idOf(GARDEN))).toBe(0)
    expect(recordsOf(profile, GARDEN)).toHaveLength(3)
    expect(recordsOf(profile, SHOP)).toEqual([])
    expect(browser.refused).toEqual([])
  })
})

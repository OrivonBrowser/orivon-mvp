// A Delete of a site made before the feeds an earlier version made were carried into the node's page (the page was off since the update, or the move failed) leaves that site's records in the earlier file, and the
// site, added again, must not be handed them. The browser tells the package's main side which principals the Delete ended, through the door the package registers: `forgetEarlierFeeds` drops their records,
// and the file once no feed is left in it. The move itself is `feed-carry.test.ts`; here it is only run beside a Delete.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { OFFER_NOT_READY } from '../../../../integrations/host-offer-wire.js'
import { clearHostOffers, hostOfferOf } from '../../../../main/integration-host/host-offer-hook.js'
import type { HostOffer } from '../../../../main/integration-host/host-offer.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { clearReportSections } from '../../../../main/diagnostics/package-sections.js'
import { lendSiteDeleted, tellSiteDeleted } from '../../../../main/web3site-data/site-deleted-hook.js'
import { FEED_CARRY_PATH, FEED_CARRY_STATE, FEED_OWED_FILE, FEED_RECORDS_FILE, SWARM_NODE_ID } from '../../integration/declaration.js'
import { SWARM_PACKET } from '../../listing.js'
import { callerHash } from '../../publisher/feed-limits.js'
import { createFeedKeys, feedIdOf } from '../../publisher/feed-keys.js'
import { feedCarryOffer, forgetEarlierFeeds, forgetFeedsOfHashes } from '../feed-carry.js'
import type { FeedCarryDeps } from '../feed-carry.js'
import { registerSwarmPackage } from '../index.js'
import { lendFeedCarry, lendFeedForget } from '../lend-feed-carry.js'
import { createSwarmSection } from '../report-section.js'

vi.mock('electron', async () => ({ safeStorage: (await import('../../../../main/passwords/dev-password-storage.js')).createFakeKeyring() }))
const notes = vi.hoisted(() => [] as Array<{ area: string, code?: string, summary: string }>)
vi.mock('../../../../main/diagnostics/problem-hook.js', () => ({ noteProblem: (problem: { area: string, code?: string, summary: string }) => { notes.push(problem); return undefined } }))

// The real drop, until a test makes it fail.
vi.mock('../feed-carry.js', async (original) => {
  const actual = await original<typeof import('../feed-carry.js')>()
  return { ...actual, forgetEarlierFeeds: vi.fn(actual.forgetEarlierFeeds), forgetFeedsOfHashes: vi.fn(actual.forgetFeedsOfHashes) }
})

const GARDEN = 'https://garden.example'
const SHOP = 'https://shop.example'
const GARDEN_WIDGET = 'integration:https://garden.example#widget'
const BATCH = 'ee'.repeat(32)

const folders: string[] = []
beforeEach(() => { notes.length = 0; vi.spyOn(console, 'log').mockImplementation(() => {}) })
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const openVault = (folder: string): ReturnType<typeof createCredentialVault> => createCredentialVault({ path: join(folder, FEED_RECORDS_FILE), storage: createFakeKeyring() })

/** A profile as an earlier version left it: two feeds and the count of its writes for each principal. */
async function earlierProfile (principals: readonly string[] = [GARDEN, GARDEN_WIDGET, SHOP]): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-forget-'))
  folders.push(folder)
  const feeds = createFeedKeys(openVault(folder))
  for (const principal of principals) {
    for (const label of ['main', 'blog']) expect((await feeds.create(principal, label)).state).toBe('ok')
    expect(await feeds.stamp(principal, BATCH, 1_700_000_000_000)).toBe('ok')
  }
  return folder
}

/** The earlier file as a later version leaves it: text this version does not read. Answers what it holds now. */
function laterVersion (folder: string): string {
  const path = join(folder, FEED_RECORDS_FILE)
  const now = JSON.stringify({ ...(JSON.parse(readFileSync(path, 'utf8')) as object), version: 2 })
  writeFileSync(path, now)
  return now
}

/** The records the earlier file holds now for `principal`, read afresh. */
const recordsOf = (folder: string, principal: string): string[] => openVault(folder).ids().filter((id) => id.includes(callerHash(principal)))

describe('the records an earlier version kept, dropped by the Delete of the site that made them', () => {
  it('drops every record of the principals the Delete ended and no other principal\'s, while the move has not run', async () => {
    const folder = await earlierProfile()
    expect(recordsOf(folder, GARDEN)).toHaveLength(3)
    expect(await forgetEarlierFeeds(openVault(folder), folder, [GARDEN, GARDEN_WIDGET])).toBe(6)
    expect(recordsOf(folder, GARDEN)).toEqual([])
    expect(recordsOf(folder, GARDEN_WIDGET)).toEqual([])
    expect(recordsOf(folder, SHOP)).toHaveLength(3)
    expect(existsSync(join(folder, FEED_RECORDS_FILE))).toBe(true)
  })

  it('drops a record this version cannot read as well as the ones it can, and a count of writes alone', async () => {
    const folder = await earlierProfile([SHOP])
    const vault = openVault(folder)
    await vault.put(feedIdOf(GARDEN, 'future'), 'a record from a later version')
    await vault.put(`fb-${callerHash(GARDEN)}`, '{"v":9}')
    expect(await forgetEarlierFeeds(vault, folder, [GARDEN])).toBe(2)
    expect(recordsOf(folder, GARDEN)).toEqual([])
    expect(recordsOf(folder, SHOP)).toHaveLength(3)
  })

  it('removes the file when no feed is left in it, and leaves it while another site\'s feeds are', async () => {
    const folder = await earlierProfile([GARDEN, SHOP])
    const vault = openVault(folder)
    await forgetEarlierFeeds(vault, folder, [GARDEN])
    expect(existsSync(join(folder, FEED_RECORDS_FILE))).toBe(true)
    await forgetEarlierFeeds(vault, folder, [SHOP])
    expect(existsSync(join(folder, FEED_RECORDS_FILE))).toBe(false)
  })

  it('drops nothing of a principal that kept no record', async () => {
    const folder = await earlierProfile([SHOP])
    expect(await forgetEarlierFeeds(openVault(folder), folder, [GARDEN])).toBe(0)
    expect(recordsOf(folder, SHOP)).toHaveLength(3)
  })

  it('fails, and leaves the file exactly as it is, when the vault could not read it: a file that lists nothing is not an empty one', async () => {
    const broken = mkdtempSync(join(tmpdir(), 'orivon-swarm-forget-'))
    folders.push(broken)
    writeFileSync(join(broken, FEED_RECORDS_FILE), 'not json')
    await expect(forgetEarlierFeeds(openVault(broken), broken, [GARDEN])).rejects.toThrow('not read')
    await expect(forgetFeedsOfHashes(openVault(broken), broken, [callerHash(GARDEN)])).rejects.toThrow('not read')
    expect(readFileSync(join(broken, FEED_RECORDS_FILE), 'utf8')).toBe('not json')
    // Another site's feed keys are in a later version's file: a drop that finds no record of the principal still never removes it.
    const folder = await earlierProfile([SHOP])
    const later = laterVersion(folder)
    await expect(forgetEarlierFeeds(openVault(folder), folder, [GARDEN])).rejects.toThrow('not read')
    expect(readFileSync(join(folder, FEED_RECORDS_FILE), 'utf8')).toBe(later)
  })

  it('tries every record when one cannot be removed, throws that failure after the last, and keeps the file', async () => {
    const folder = await earlierProfile([GARDEN, SHOP])
    const vault = openVault(folder)
    const stuck = feedIdOf(GARDEN, 'main')
    const failing = { has: vault.has, ids: vault.ids, read: vault.read, remove: async (id: string) => { if (id === stuck) throw new Error('disk'); await vault.remove(id) } }
    await expect(forgetEarlierFeeds(failing, folder, [GARDEN])).rejects.toThrow('disk')
    expect(recordsOf(folder, GARDEN)).toEqual([stuck])
    expect(recordsOf(folder, SHOP)).toHaveLength(3)
  })
})

describe('a site deleted before the move ran is never handed its earlier feeds when it is added again', () => {
  const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
  const idOf = (principal: string): string => `id:${principal}`

  interface CarryOptions {
    /** The copy of the earlier file the move opens, where a test stands in for it. */
    readonly vault?: (folder: string) => ReturnType<FeedCarryDeps['vault']>
    /** Where the move's refusals are written. */
    readonly refused?: string[]
  }

  function carryOf (folder: string, known: readonly string[], sealing: { failing: boolean }, options: CarryOptions = {}): ReturnType<typeof feedCarryOffer> {
    const deps: FeedCarryDeps = {
      folder,
      principals: async () => known,
      siteIdOf: (principal) => known.includes(principal) ? idOf(principal) : undefined,
      vault: () => options.vault?.(folder) ?? openVault(folder),
      seal: async (plain) => { if (sealing.failing) throw new Error('the secret store refused'); return xor(plain) },
      open: async (sealed) => xor(sealed),
      notReady: () => false,
      note: () => {},
      say: () => {},
      refuse: (why) => { options.refused?.push(why) }
    }
    return feedCarryOffer(deps)
  }

  const offeredIds = async (offer: Awaited<ReturnType<ReturnType<typeof feedCarryOffer>>>): Promise<string[]> => {
    if (offer === undefined || offer === OFFER_NOT_READY || 'failed' in offer) return []
    const body = await new Response(await offer.read(offer.offered.files[0]?.path ?? '')).text()
    return Object.keys((JSON.parse(body) as { entries: Record<string, string> }).entries).sort()
  }

  it('when the move failed: the Delete drops the site\'s records, and the move that runs later offers only the sites that kept theirs', async () => {
    const folder = await earlierProfile([GARDEN, SHOP])
    // The move cannot seal the records: nothing is offered and nothing is removed.
    expect(await carryOf(folder, [GARDEN, SHOP], { failing: true })()).toBeUndefined()
    expect(recordsOf(folder, GARDEN)).toHaveLength(3)
    await forgetEarlierFeeds(openVault(folder), folder, [GARDEN])
    // The site is added again: the browser knows its principal once more, and the earlier file holds nothing of it.
    const offered = await offeredIds(await carryOf(folder, [GARDEN, SHOP], { failing: false })())
    expect(offered).toEqual(['main', 'blog'].map((label) => feedIdOf(idOf(SHOP), label)).concat(`fb-${callerHash(idOf(SHOP))}`).sort())
  })

  it('when the move never ran: a site that kept nothing is offered nothing', async () => {
    const folder = await earlierProfile([GARDEN])
    await forgetEarlierFeeds(openVault(folder), folder, [GARDEN])
    expect(await carryOf(folder, [GARDEN], { failing: false })()).toBeUndefined()
  })

  const taken = (offer: Awaited<ReturnType<ReturnType<typeof feedCarryOffer>>>): HostOffer => {
    if (offer === undefined || offer === OFFER_NOT_READY || 'failed' in offer) throw new Error('an offer was expected')
    return offer
  }

  it('a record dropped after the offer was made is not handed to the page: it reads nothing, and the next start offers the others again', async () => {
    const folder = await earlierProfile([GARDEN, SHOP])
    // The move and the Delete share the one opened copy, as the package lends them.
    const shared = openVault(folder)
    const offer = taken(await carryOf(folder, [GARDEN, SHOP], { failing: false }, { vault: () => shared })())
    expect(await offer.read(FEED_CARRY_PATH)).toBeDefined()
    await forgetEarlierFeeds(shared, folder, [GARDEN])
    expect(await offer.read(FEED_CARRY_PATH)).toBeUndefined()
    // The page kept nothing, said so, and the move did not happen: the records of the site that stays are still there, and offered again.
    await offer.imported({ ok: false })
    expect(recordsOf(folder, SHOP)).toHaveLength(3)
    expect(await offeredIds(await carryOf(folder, [GARDEN, SHOP], { failing: false })())).toEqual(['main', 'blog'].map((label) => feedIdOf(idOf(SHOP), label)).concat(`fb-${callerHash(idOf(SHOP))}`).sort())
  })

  it('a record dropped while the move reads them is left out of it, and the move is not refused as a locked secret store', async () => {
    const folder = await earlierProfile([GARDEN, SHOP])
    const dropped = feedIdOf(GARDEN, 'main')
    const refused: string[] = []
    // The Delete's drop happens after the move listed what it owns and before it opens the record: the record is gone then, and the vault answers nothing for it.
    const vault = (path: string): ReturnType<FeedCarryDeps['vault']> => {
      const real = openVault(path)
      return { ids: real.ids, has: (id) => id !== dropped && real.has(id), get: async (id) => id === dropped ? undefined : await real.get(id), read: real.read, remove: real.remove }
    }
    const offered = await offeredIds(await carryOf(folder, [GARDEN, SHOP], { failing: false }, { vault, refused })())
    expect(refused).toEqual([])
    expect(offered).toEqual(['main', 'blog'].map((label) => feedIdOf(idOf(SHOP), label)).concat(`fb-${callerHash(idOf(SHOP))}`, feedIdOf(idOf(GARDEN), 'blog'), `fb-${callerHash(idOf(GARDEN))}`).sort())
  })
})

// The move and a Delete's drop through the wiring the package lends the browser: one opened copy of the earlier file.
describe('the move and a Delete\'s drop share one copy of the earlier file', () => {
  const NODE = integrationPrincipal('https://swarm.example', 'swarm-node') ?? ''
  const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
  const broker = { secrets: { encrypt: async (_principal: string, plain: Uint8Array) => xor(plain), decrypt: async (_principal: string, sealed: Uint8Array) => xor(sealed) } }

  afterEach(() => {
    clearHostOffers()
    lendSiteDeleted(NODE, () => {})()
  })

  it('a Delete of a site the move does not carry, made after the offer and before the page confirms, is not written back by the move, and the file goes once the rest is moved', async () => {
    const folder = await earlierProfile([GARDEN, SHOP])
    // The browser can name the id of the shop only: the garden's records are not the move's, and only a Delete reaches them.
    lendFeedCarry({ folder, principal: NODE, broker: () => broker as never, principals: async () => [GARDEN, SHOP], siteIdOf: (principal) => principal === SHOP ? `id:${principal}` : undefined })
    lendFeedForget({ folder, principal: NODE, counted: () => {} })
    const offer = await hostOfferOf(NODE)?.()
    if (offer === undefined || offer === OFFER_NOT_READY || 'failed' in offer) throw new Error('an offer was expected')
    tellSiteDeleted([GARDEN])
    await vi.waitFor(() => { expect(recordsOf(folder, GARDEN)).toEqual([]) })
    await offer.imported({ ok: true, files: [{ path: FEED_CARRY_PATH, size: offer.offered.files[0]?.size ?? 0 }] })
    expect(recordsOf(folder, GARDEN)).toEqual([])
    expect(recordsOf(folder, SHOP)).toEqual([])
    expect(existsSync(join(folder, FEED_RECORDS_FILE))).toBe(false)
  })
})

describe('the package\'s door for a Delete', () => {
  const NODE = integrationPrincipal('https://swarm.example', 'swarm-node') ?? ''
  const counted = (): { counts: { dropped: number, failed: number }, count: (what: 'dropped' | 'failed', by: number) => void, section: () => Record<string, unknown> } => {
    const counts = { dropped: 0, failed: 0 }
    const section = createSwarmSection({ plainLeft: () => false, batch: () => 'none', earlierFeeds: () => counts })
    return { counts, count: (what, by) => { counts[what] += by }, section: () => section.read() as unknown as Record<string, unknown> }
  }
  const lent = (folder: string): ReturnType<typeof counted> => {
    const door = counted()
    lendFeedForget({ folder, principal: NODE, counted: door.count })
    return door
  }
  afterEach(() => {
    lendSiteDeleted(NODE, () => {})()
    clearHostOffers()
    clearReportSections()
    vi.mocked(forgetEarlierFeeds).mockClear()
    vi.mocked(forgetFeedsOfHashes).mockClear()
  })

  it('drops the records of the principals a Delete tells it ended, and counts them in the report', async () => {
    const folder = await earlierProfile()
    const { section } = lent(folder)
    expect(section()['earlierFeeds']).toBeUndefined()
    tellSiteDeleted([GARDEN, GARDEN_WIDGET])
    await vi.waitFor(() => { expect(recordsOf(folder, GARDEN)).toEqual([]) })
    expect(recordsOf(folder, GARDEN_WIDGET)).toEqual([])
    expect(recordsOf(folder, SHOP)).toHaveLength(3)
    expect(section()['earlierFeeds']).toEqual({ dropped: 6 })
    expect(JSON.stringify(section())).not.toContain('garden')
  })

  it('opens nothing when the earlier file is not there', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-forget-'))
    folders.push(folder)
    const { section } = lent(folder)
    tellSiteDeleted([GARDEN])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(existsSync(join(folder, FEED_RECORDS_FILE))).toBe(false)
    expect(vi.mocked(forgetEarlierFeeds)).not.toHaveBeenCalled()
    expect(section()['earlierFeeds']).toBeUndefined()
  })

  it('counts a Delete that could not drop every record, and the report names no principal', async () => {
    const folder = await earlierProfile([GARDEN])
    vi.mocked(forgetEarlierFeeds).mockRejectedValueOnce(new Error(`disk, for ${GARDEN}`))
    const { section } = lent(folder)
    tellSiteDeleted([GARDEN])
    await vi.waitFor(() => { expect(section()['earlierFeeds']).toEqual({ failed: 1 }) })
    expect(JSON.stringify(section())).not.toContain('garden')
    expect(notes.map((note) => note.code)).toEqual(['feeds-not-forgotten'])
    expect(JSON.stringify(notes)).not.toContain('garden')
    expect(recordsOf(folder, GARDEN)).toHaveLength(3)
  })

  describe('a drop that failed', () => {
    const owedOf = (folder: string): unknown => existsSync(join(folder, FEED_OWED_FILE)) ? JSON.parse(readFileSync(join(folder, FEED_OWED_FILE), 'utf8')) : undefined
    const moveOf = (folder: string, known: readonly string[]): ReturnType<typeof feedCarryOffer> => feedCarryOffer({
      folder, principals: async () => known, siteIdOf: (principal) => `id:${principal}`, vault: () => openVault(folder),
      seal: async (plain) => plain, open: async (sealed) => sealed, notReady: () => false, note: () => {}, say: () => {}, refuse: () => {}
    })
    const offeredIds = async (offer: Awaited<ReturnType<ReturnType<typeof feedCarryOffer>>>): Promise<string[]> => {
      if (offer === undefined || offer === OFFER_NOT_READY || 'failed' in offer) return []
      const body = await new Response(await offer.read(offer.offered.files[0]?.path ?? '')).text()
      return Object.keys((JSON.parse(body) as { entries: Record<string, string> }).entries).sort()
    }
    const shopsRecords = (): string[] => ['main', 'blog'].map((label) => feedIdOf('id:' + SHOP, label)).concat(`fb-${callerHash('id:' + SHOP)}`).sort()

    it('is written down by the hash of the principal and by nothing else, and the move offers no record of it while it is owed', async () => {
      const folder = await earlierProfile([GARDEN, SHOP])
      vi.mocked(forgetEarlierFeeds).mockRejectedValueOnce(new Error(`disk, for ${GARDEN}`))
      const { section } = lent(folder)
      tellSiteDeleted([GARDEN])
      await vi.waitFor(() => { expect(section()['earlierFeeds']).toEqual({ failed: 1 }) })
      await vi.waitFor(() => { expect(owedOf(folder)).toEqual({ owed: [callerHash(GARDEN)] }) })
      expect(readFileSync(join(folder, FEED_OWED_FILE), 'utf8')).not.toContain('garden')
      // The site is added again: the browser knows its principal once more, and its leftover record is not handed to the id the new one is given.
      expect(recordsOf(folder, GARDEN)).toHaveLength(3)
      expect(await offeredIds(await moveOf(folder, [GARDEN, SHOP])())).toEqual(shopsRecords())
    })

    it('keeps the move from offering any record of a principal the owed list names, and offers every other', async () => {
      const folder = await earlierProfile([GARDEN, SHOP])
      writeFileSync(join(folder, FEED_OWED_FILE), JSON.stringify({ owed: [callerHash(GARDEN)] }))
      expect(await offeredIds(await moveOf(folder, [GARDEN, SHOP])())).toEqual(shopsRecords())
      expect(await moveOf(folder, [GARDEN])()).toBeUndefined()
      rmSync(join(folder, FEED_OWED_FILE))
      expect(await offeredIds(await moveOf(folder, [GARDEN, SHOP])())).toHaveLength(6)
    })

    it('is tried again when the package registers, and the entry goes once the records do', async () => {
      const folder = await earlierProfile([GARDEN, SHOP])
      vi.mocked(forgetEarlierFeeds).mockRejectedValueOnce(new Error('disk'))
      const first = lent(folder)
      tellSiteDeleted([GARDEN])
      await vi.waitFor(() => { expect(owedOf(folder)).toEqual({ owed: [callerHash(GARDEN)] }) })
      expect(first.section()['earlierFeeds']).toEqual({ failed: 1 })
      // The next start.
      lendSiteDeleted(NODE, () => {})()
      const second = lent(folder)
      await vi.waitFor(() => { expect(recordsOf(folder, GARDEN)).toEqual([]) })
      await vi.waitFor(() => { expect(owedOf(folder)).toBeUndefined() })
      expect(recordsOf(folder, SHOP)).toHaveLength(3)
      expect(second.section()['earlierFeeds']).toEqual({ dropped: 3 })
      expect(vi.mocked(forgetFeedsOfHashes)).toHaveBeenCalledWith(expect.anything(), folder, [callerHash(GARDEN)])
    })

    it('is written down before anything is dropped, and the entry goes only once the drop succeeded', async () => {
      const folder = await earlierProfile([GARDEN, SHOP])
      let during: unknown = 'the drop did not run'
      vi.mocked(forgetEarlierFeeds).mockImplementationOnce(async () => { during = owedOf(folder); return 0 })
      const { section } = lent(folder)
      tellSiteDeleted([GARDEN])
      await vi.waitFor(() => { expect(during).toEqual({ owed: [callerHash(GARDEN)] }) })
      await vi.waitFor(() => { expect(owedOf(folder)).toBeUndefined() })
      expect(section()['earlierFeeds']).toBeUndefined()
    })

    it('is counted and owed, and the earlier file is left as it is, when a Delete finds the file unreadable: a drop against it never counts as one that removed everything', async () => {
      const folder = await earlierProfile([GARDEN, SHOP])
      const later = laterVersion(folder)
      const { section } = lent(folder)
      tellSiteDeleted([GARDEN])
      await vi.waitFor(() => { expect(section()['earlierFeeds']).toEqual({ failed: 1 }) })
      await vi.waitFor(() => { expect(owedOf(folder)).toEqual({ owed: [callerHash(GARDEN)] }) })
      expect(readFileSync(join(folder, FEED_RECORDS_FILE), 'utf8')).toBe(later)
      expect(notes.map((note) => note.code)).toEqual(['feeds-not-forgotten'])
      expect(JSON.stringify([section(), notes])).not.toContain('garden')
    })

    it('stays owed, and is counted and noted, when the retry finds the earlier file unreadable: nothing is dropped and no entry goes', async () => {
      const folder = await earlierProfile([GARDEN])
      const later = laterVersion(folder)
      writeFileSync(join(folder, FEED_OWED_FILE), JSON.stringify({ owed: [callerHash(GARDEN)] }))
      const { section } = lent(folder)
      await vi.waitFor(() => { expect(section()['earlierFeeds']).toEqual({ failed: 1 }) })
      expect(owedOf(folder)).toEqual({ owed: [callerHash(GARDEN)] })
      expect(readFileSync(join(folder, FEED_RECORDS_FILE), 'utf8')).toBe(later)
      expect(notes.map((note) => note.code)).toEqual(['feeds-not-forgotten'])
    })

    it('is not read by the page nor confirmed once a Delete owes the drop of a principal the offer carries, and every record stays', async () => {
      const folder = await earlierProfile([GARDEN, SHOP])
      const refused: string[] = []
      const move = feedCarryOffer({
        folder, principals: async () => [GARDEN, SHOP], siteIdOf: (principal) => `id:${principal}`, vault: () => openVault(folder),
        seal: async (plain) => plain, open: async (sealed) => sealed, notReady: () => false, note: () => {}, say: () => {}, refuse: (why) => { refused.push(why) }
      })
      const offer = await move()
      if (offer === undefined || offer === OFFER_NOT_READY || 'failed' in offer) throw new Error('an offer was expected')
      expect(await offer.read(FEED_CARRY_PATH)).toBeDefined()
      // A Delete of the garden has written its hash down since the offer was made, and has not dropped its records.
      writeFileSync(join(folder, FEED_OWED_FILE), JSON.stringify({ owed: [callerHash(GARDEN)] }))
      expect(await offer.read(FEED_CARRY_PATH)).toBeUndefined()
      await offer.imported({ ok: true, files: [{ path: FEED_CARRY_PATH, size: offer.offered.files[0]?.size ?? 0 }] })
      expect(refused).toEqual(['feeds-not-kept'])
      expect(recordsOf(folder, GARDEN)).toHaveLength(3)
      expect(recordsOf(folder, SHOP)).toHaveLength(3)
      expect(existsSync(join(folder, FEED_CARRY_STATE))).toBe(false)
    })

    it('stays owed when the retry fails too, and is counted and noted again, with no principal in either', async () => {
      const folder = await earlierProfile([GARDEN])
      writeFileSync(join(folder, FEED_OWED_FILE), JSON.stringify({ owed: [callerHash(GARDEN)] }))
      vi.mocked(forgetFeedsOfHashes).mockRejectedValueOnce(new Error(`disk, for ${GARDEN}`))
      const { section } = lent(folder)
      await vi.waitFor(() => { expect(section()['earlierFeeds']).toEqual({ failed: 1 }) })
      expect(owedOf(folder)).toEqual({ owed: [callerHash(GARDEN)] })
      expect(recordsOf(folder, GARDEN)).toHaveLength(3)
      expect(notes.map((note) => note.code)).toEqual(['feeds-not-forgotten'])
      expect(JSON.stringify([section(), notes])).not.toContain('garden')
    })

    it('is cleared by a later drop that succeeds for the same principal, and no other entry goes with it', async () => {
      const folder = await earlierProfile([GARDEN, SHOP])
      lent(folder)
      // The retry at registration finds nothing owed; the entries are written after it.
      await new Promise((resolve) => setTimeout(resolve, 20))
      writeFileSync(join(folder, FEED_OWED_FILE), JSON.stringify({ owed: [callerHash(GARDEN), callerHash(SHOP)] }))
      tellSiteDeleted([GARDEN])
      await vi.waitFor(() => { expect(recordsOf(folder, GARDEN)).toEqual([]) })
      await vi.waitFor(() => { expect(owedOf(folder)).toEqual({ owed: [callerHash(SHOP)] }) })
      expect(recordsOf(folder, SHOP)).toHaveLength(3)
    })

    it('is cleared at registration when the earlier file is no longer there, without opening anything', async () => {
      const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-forget-'))
      folders.push(folder)
      writeFileSync(join(folder, FEED_OWED_FILE), JSON.stringify({ owed: [callerHash(GARDEN)] }))
      lent(folder)
      await vi.waitFor(() => { expect(owedOf(folder)).toBeUndefined() })
      expect(vi.mocked(forgetFeedsOfHashes)).not.toHaveBeenCalled()
    })

    it('stops the move when the owed list cannot be read, is counted at registration, and is never replaced by a Delete that fails', async () => {
      const folder = await earlierProfile([GARDEN, SHOP])
      writeFileSync(join(folder, FEED_OWED_FILE), 'not json')
      const { section } = lent(folder)
      await vi.waitFor(() => { expect(section()['earlierFeeds']).toEqual({ failed: 1 }) })
      expect(await moveOf(folder, [GARDEN, SHOP])()).toBeUndefined()
      vi.mocked(forgetEarlierFeeds).mockRejectedValueOnce(new Error('disk'))
      tellSiteDeleted([SHOP])
      await vi.waitFor(() => { expect(section()['earlierFeeds']).toEqual({ failed: 2 }) })
      expect(readFileSync(join(folder, FEED_OWED_FILE), 'utf8')).toBe('not json')
      expect(recordsOf(folder, SHOP)).toHaveLength(3)
    })
  })

  describe('once the package is registered', () => {
    const registered = (folder: string | undefined, isPrivate: boolean): void => {
      registerSwarmPackage({ isPrivate, folder, broker: () => undefined, integrations: { entries: () => [], change: () => ({ ok: true, entries: [] }) as never, onChange: () => () => {}, revocationOf: () => undefined } })
    }
    const registeredNode = integrationPrincipal(originOf(SWARM_PACKET), SWARM_NODE_ID) ?? ''
    afterEach(() => { lendSiteDeleted(registeredNode, () => {})() })

    it('drops the records of the principals a Delete tells it ended', async () => {
      const folder = await earlierProfile()
      registered(folder, false)
      tellSiteDeleted([GARDEN, GARDEN_WIDGET])
      await vi.waitFor(() => { expect(recordsOf(folder, GARDEN)).toEqual([]) })
      expect(recordsOf(folder, GARDEN_WIDGET)).toEqual([])
      expect(recordsOf(folder, SHOP)).toHaveLength(3)
    })

    it('hears nothing in a private session: the earlier file is left as it is', async () => {
      const folder = await earlierProfile()
      registered(folder, true)
      tellSiteDeleted([GARDEN])
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(recordsOf(folder, GARDEN)).toHaveLength(3)
    })

    it('is told of a Delete in a profile with no folder without failing', () => {
      registered(undefined, false)
      expect(() => { tellSiteDeleted([GARDEN]) }).not.toThrow()
    })
  })
})

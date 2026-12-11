// A Delete of a site made before the feeds an earlier version made were carried into the node's page (the page was off since the update, or the move failed) leaves that site's records in the earlier file, and the
// site, added again, must not be handed them. The browser tells the package's main side which principals the Delete ended, through the door the package registers: `forgetEarlierFeeds` drops their records,
// and the file once no feed is left in it. The move itself is `feed-carry.test.ts`.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OFFER_NOT_READY } from '../../../../integrations/host-offer-wire.js'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { FEED_RECORDS_FILE } from '../../integration/declaration.js'
import { callerHash } from '../../publisher/feed-limits.js'
import { createFeedKeys, feedIdOf } from '../../publisher/feed-keys.js'
import { feedCarryOffer, forgetEarlierFeeds } from '../feed-carry.js'
import type { FeedCarryDeps } from '../feed-carry.js'

vi.mock('electron', async () => ({ safeStorage: (await import('../../../../main/passwords/dev-password-storage.js')).createFakeKeyring() }))
const notes = vi.hoisted(() => [] as Array<{ area: string, code?: string, summary: string }>)
vi.mock('../../../../main/diagnostics/problem-hook.js', () => ({ noteProblem: (problem: { area: string, code?: string, summary: string }) => { notes.push(problem); return undefined } }))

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

  it('drops nothing of a principal that kept no record, and leaves a file it cannot read exactly as it is', async () => {
    const folder = await earlierProfile([SHOP])
    expect(await forgetEarlierFeeds(openVault(folder), folder, [GARDEN])).toBe(0)
    expect(recordsOf(folder, SHOP)).toHaveLength(3)
    const broken = mkdtempSync(join(tmpdir(), 'orivon-swarm-forget-'))
    folders.push(broken)
    writeFileSync(join(broken, FEED_RECORDS_FILE), 'not json')
    expect(await forgetEarlierFeeds(openVault(broken), broken, [GARDEN])).toBe(0)
    expect(readFileSync(join(broken, FEED_RECORDS_FILE), 'utf8')).toBe('not json')
  })

  it('tries every record when one cannot be removed, throws that failure after the last, and keeps the file', async () => {
    const folder = await earlierProfile([GARDEN, SHOP])
    const vault = openVault(folder)
    const stuck = feedIdOf(GARDEN, 'main')
    const failing = { has: vault.has, ids: vault.ids, remove: async (id: string) => { if (id === stuck) throw new Error('disk'); await vault.remove(id) } }
    await expect(forgetEarlierFeeds(failing, folder, [GARDEN])).rejects.toThrow('disk')
    expect(recordsOf(folder, GARDEN)).toEqual([stuck])
    expect(recordsOf(folder, SHOP)).toHaveLength(3)
  })
})

describe('a site deleted before the move ran is never handed its earlier feeds when it is added again', () => {
  const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
  const idOf = (principal: string): string => `id:${principal}`

  function carryOf (folder: string, known: readonly string[], sealing: { failing: boolean }): ReturnType<typeof feedCarryOffer> {
    const deps: FeedCarryDeps = {
      folder,
      principals: async () => known,
      siteIdOf: (principal) => known.includes(principal) ? idOf(principal) : undefined,
      vault: () => openVault(folder),
      seal: async (plain) => { if (sealing.failing) throw new Error('the secret store refused'); return xor(plain) },
      open: async (sealed) => xor(sealed),
      notReady: () => false,
      note: () => {},
      say: () => {},
      refuse: () => {}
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
})

// Each test loads the package's modules afresh, which takes seconds on a loaded machine.
describe('the package\'s door for a Delete', { timeout: 30_000 }, () => {
  const NOT_PRIVATE = false

  async function registered (folder: string | undefined, isPrivate = NOT_PRIVATE) {
    vi.resetModules()
    const sections = await import('../../../../main/diagnostics/package-sections.js')
    const hooks = await import('../../../../main/integration-host/host-offer-hook.js')
    const deleted = await import('../../../../main/web3site-data/site-deleted-hook.js')
    const { registerSwarmPackage } = await import('../index.js')
    const { SWARM_PACKET } = await import('../../listing.js')
    registerSwarmPackage({ isPrivate, folder, broker: () => undefined, integrations: { entries: () => [], change: () => ({ ok: true, entries: [] }) as never, onChange: () => () => {}, revocationOf: () => undefined } })
    cleanup = () => { sections.clearReportSections(); hooks.clearHostOffers() }
    return { tell: deleted.tellSiteDeleted, section: () => sections.packageSections()[SWARM_PACKET.name] as Record<string, unknown> | undefined }
  }
  let cleanup: () => void = () => {}
  afterEach(() => { cleanup(); cleanup = () => {}; vi.doUnmock('../feed-carry.js') })

  it('drops the records of the principals a Delete tells it ended, once the package is registered, and counts them in the report', async () => {
    const folder = await earlierProfile()
    const { tell, section } = await registered(folder)
    expect(section()?.['earlierFeeds']).toBeUndefined()
    tell([GARDEN, GARDEN_WIDGET])
    await vi.waitFor(() => { expect(recordsOf(folder, GARDEN)).toEqual([]) })
    expect(recordsOf(folder, GARDEN_WIDGET)).toEqual([])
    expect(recordsOf(folder, SHOP)).toHaveLength(3)
    expect(section()?.['earlierFeeds']).toEqual({ dropped: 6 })
    expect(JSON.stringify(section())).not.toContain('garden')
  })

  it('opens nothing when the earlier file is not there, and is told of a Delete in a profile with no folder without failing', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-forget-'))
    folders.push(folder)
    const { tell, section } = await registered(folder)
    tell([GARDEN])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(existsSync(join(folder, FEED_RECORDS_FILE))).toBe(false)
    expect(section()?.['earlierFeeds']).toBeUndefined()
    const { tell: none } = await registered(undefined)
    expect(() => { none([GARDEN]) }).not.toThrow()
  })

  it('hears nothing in a private session: the earlier file is left as it is', async () => {
    const folder = await earlierProfile()
    const { tell } = await registered(folder, true)
    tell([GARDEN])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(recordsOf(folder, GARDEN)).toHaveLength(3)
  })

  it('counts a Delete that could not drop every record, and the report names no principal', async () => {
    const folder = await earlierProfile([GARDEN])
    vi.doMock('../feed-carry.js', async (original) => ({ ...await original<typeof import('../feed-carry.js')>(), forgetEarlierFeeds: async () => { throw new Error(`disk, for ${GARDEN}`) } }))
    const { tell, section } = await registered(folder)
    tell([GARDEN])
    await vi.waitFor(() => { expect(section()?.['earlierFeeds']).toEqual({ failed: 1 }) })
    expect(JSON.stringify(section())).not.toContain('garden')
    expect(notes.map((note) => note.code)).toEqual(['feeds-not-forgotten'])
    expect(JSON.stringify(notes)).not.toContain('garden')
    expect(recordsOf(folder, GARDEN)).toHaveLength(3)
  })
})

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { keyScopeOf } from '../../../protocols/verifier-host/partition-key.js'
import { PROFILES } from '../../route/site-partition.js'
import { codePartition } from '../code-partitions.js'
import { SITE_IDS_FILE, SiteIds, siteIdOf } from '../site-ids.js'
import { VerifierStore } from '../verifier-store.js'

const SALT = 'ab'.repeat(32)
const SITE = 'https://app.example'
const OTHER_SITE = 'https://other.example'
const MIDDLE = integrationPrincipal('https://middle.example', 'middle') ?? ''
const OTHER_MIDDLE = integrationPrincipal('https://other-middle.example', 'other') ?? ''
const HOST = integrationPrincipal('https://node.example', 'node') ?? ''
const OTHER_HOST = integrationPrincipal('https://page.example', 'page') ?? ''

/** What each profile's id of `SITE` has always been, computed once with the construction the IPFS node's store was already holding a site's lasting data under: the text of a partition at generation 0, hashed with the profile's salt. */
const GOLDEN: ReadonlyArray<readonly [(typeof PROFILES)[number] | undefined, string]> = [
  [undefined, '-gJ4DPcQZPfkb3MF_PD9gQHzSV2j5u833XV4EG2SAKs'],
  ['nym', 'cSNaMUju4ZntjX96seMHRh_qTF93LS3e-R_Z4kjg0SU'],
  ['socks5', 'S3M2MSi1IpgUZeByd5p5Z6WLkBZh3CVfVCPvDnx184s'],
  ['integration', '8vt7vmx1LMbAMqhlmQynWck6QqN8u63MXwqPq2XV7sw'],
  ['direct', 'RYTgglb5jubOO_RGwEOSlC05otLzFm_ijko1zfotPdU']
]

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-site-ids-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const idsOf = (): SiteIds => new SiteIds(dir, () => SALT, () => {})

describe('the id of a site', () => {
  it('is, for a site in each profile, the value the construction it was always made with gives', () => {
    const ids = idsOf()
    for (const [profile, golden] of GOLDEN) {
      expect(ids.hand(HOST, { owner: SITE, profile })).toBe(golden)
      expect(siteIdOf(SALT, SITE, 0, profile)).toBe(golden)
      expect(keyScopeOf(SALT, codePartition(SITE, 0, profile))).toBe(golden)
    }
  })

  it('is the same on every call, for every host, and another for another site', () => {
    const ids = idsOf()
    const first = ids.hand(HOST, { owner: SITE })
    expect(ids.hand(HOST, { owner: SITE })).toBe(first)
    expect(ids.hand(OTHER_HOST, { owner: SITE })).toBe(first)
    expect(ids.hand(HOST, { owner: OTHER_SITE })).not.toBe(first)
    expect(first).not.toContain('app.example')
  })

  it('is the pair\'s of the site and the integration for a call made inside the site\'s chain, never the site\'s own and never another integration\'s', () => {
    const ids = idsOf()
    const own = ids.hand(HOST, { owner: SITE })
    const pair = ids.hand(HOST, { owner: SITE, through: MIDDLE })
    const other = ids.hand(HOST, { owner: SITE, through: OTHER_MIDDLE })
    const elsewhere = ids.hand(HOST, { owner: OTHER_SITE, through: MIDDLE })
    expect(new Set([own, pair, other, elsewhere]).size).toBe(4)
    expect(ids.hand(OTHER_HOST, { owner: SITE, through: MIDDLE })).toBe(pair)
    expect(ids.hand(HOST, { owner: SITE, through: MIDDLE, profile: 'nym' })).not.toBe(pair)
  })

  it('is the same after the browser restarts', () => {
    const first = idsOf().hand(HOST, { owner: SITE, through: MIDDLE })
    expect(idsOf().hand(HOST, { owner: SITE, through: MIDDLE })).toBe(first)
  })
})

describe('a Delete of a site', () => {
  it('names the site\'s id anew, the same construction at the next generation, in the profile it retired only', () => {
    const ids = idsOf()
    const before = ids.hand(HOST, { owner: SITE })
    const inProfile = ids.hand(HOST, { owner: SITE, profile: 'nym' })
    const other = ids.hand(HOST, { owner: OTHER_SITE })
    ids.end(SITE, undefined)
    expect(ids.hand(HOST, { owner: SITE })).toBe(keyScopeOf(SALT, codePartition(SITE, 1, undefined)))
    expect(ids.hand(HOST, { owner: SITE })).not.toBe(before)
    expect(ids.hand(HOST, { owner: SITE, profile: 'nym' })).toBe(inProfile)
    expect(ids.hand(HOST, { owner: OTHER_SITE })).toBe(other)
    ids.end(SITE, 'nym')
    expect(ids.hand(HOST, { owner: SITE, profile: 'nym' })).toBe('6_i8MiJnH38JpkMlHlOcsNBDtcdWQmMYFipjjraPWuY')
  })

  it('ends the ids of the site\'s pairs with it, and no other site\'s', () => {
    const ids = idsOf()
    const pair = ids.hand(HOST, { owner: SITE, through: MIDDLE })
    const elsewhere = ids.hand(HOST, { owner: OTHER_SITE, through: MIDDLE })
    ids.end(SITE, undefined)
    expect(ids.hand(HOST, { owner: SITE, through: MIDDLE })).not.toBe(pair)
    expect(ids.hand(HOST, { owner: OTHER_SITE, through: MIDDLE })).toBe(elsewhere)
  })

  it('keeps the new id across a restart, and across the retirement of an integration, which is no one\'s site', () => {
    const ids = idsOf()
    ids.end(SITE, undefined)
    const after = ids.hand(HOST, { owner: SITE })
    ids.end(MIDDLE, undefined)
    expect(idsOf().hand(HOST, { owner: SITE })).toBe(after)
  })

  it('tells each host the ids it was handed, of the site and of its pairs, and no host an id it was not handed', () => {
    const ids = idsOf()
    const told: Array<[string, string[]]> = []
    for (const host of [HOST, OTHER_HOST]) ids.attach(host, (sent) => { told.push([host, [...sent]]); return true })
    const own = ids.hand(HOST, { owner: SITE })
    const pair = ids.hand(HOST, { owner: SITE, through: MIDDLE })
    const elsewhere = ids.hand(OTHER_HOST, { owner: OTHER_SITE })
    ids.end(SITE, undefined)
    expect(told).toHaveLength(1)
    expect(told[0]?.[0]).toBe(HOST)
    expect(told[0]?.[1].sort()).toEqual([own, pair].sort())
    ids.end(SITE, undefined)
    expect(told).toHaveLength(1)
    ids.end(OTHER_SITE, undefined)
    expect(told[1]).toEqual([OTHER_HOST, [elsewhere]])
  })

  it('ends a site\'s id with the retirement of its partition, and tells the host that was handed it', () => {
    const store = new VerifierStore(dir)
    const told: string[][] = []
    store.siteIds.attach(HOST, (sent) => { told.push([...sent]); return true })
    const own = store.siteIds.hand(HOST, { owner: SITE })
    store.codePartitions.retire(SITE)
    expect(told).toEqual([[own]])
  })

  it('tells no one when the principal retired is no site', () => {
    const ids = idsOf()
    const told: string[][] = []
    ids.attach(HOST, (sent) => { told.push([...sent]); return true })
    ids.hand(HOST, { owner: SITE, through: MIDDLE })
    ids.end(MIDDLE, undefined)
    ids.end('internal:verifier', undefined)
    expect(told).toEqual([])
  })

  it('tells a host that was not running when it next runs, and again at the next start while no page has received it', async () => {
    const ids = idsOf()
    const own = ids.hand(HOST, { owner: SITE })
    ids.end(SITE, undefined)
    const refused: string[][] = []
    ids.attach(HOST, (sent) => { refused.push([...sent]); return false })
    expect(refused).toEqual([[own]])
    const again = idsOf()
    const heard: string[][] = []
    again.attach(HOST, (sent) => { heard.push([...sent]); return Promise.resolve(true) })
    expect(heard).toEqual([[own]])
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    const last: string[][] = []
    idsOf().attach(HOST, (sent) => { last.push([...sent]); return true })
    expect(last).toEqual([])
  })

  it('tells at most 64 ids at a time', () => {
    const ids = idsOf()
    const sites = Array.from({ length: 70 }, (_, at) => `https://site${String(at)}.example`)
    for (const site of sites) ids.hand(HOST, { owner: site })
    const sizes: number[] = []
    ids.attach(HOST, (sent) => { sizes.push(sent.length); return true })
    for (const site of sites) ids.end(site, undefined)
    expect(sizes).toEqual(Array.from({ length: 70 }, () => 1))
    const late = idsOf()
    for (const site of sites) late.hand(OTHER_HOST, { owner: site })
    for (const site of sites) late.end(site, undefined)
    const batches: number[] = []
    late.attach(OTHER_HOST, (sent) => { batches.push(sent.length); return true })
    expect(batches).toEqual([64, 6])
  })

  it('owes an integration that was removed nothing, and hands it ids of its own on a reinstall', () => {
    const ids = idsOf()
    ids.hand(HOST, { owner: SITE })
    ids.end(SITE, undefined)
    ids.released([HOST])
    const told: string[][] = []
    ids.attach(HOST, (sent) => { told.push([...sent]); return true })
    expect(told).toEqual([])
  })
})

describe('a Clear of cached data', () => {
  it('keeps every id and tells no host, while it retires the stamps and the generations of the partitions', () => {
    const store = new VerifierStore(dir)
    const told: string[][] = []
    store.siteIds.attach(HOST, (sent) => { told.push([...sent]); return true })
    const own = store.siteIds.hand(HOST, { owner: SITE })
    const pair = store.siteIds.hand(HOST, { owner: SITE, through: MIDDLE })
    store.rotatePartitionSalt()
    store.codePartitions.clear()
    expect(store.siteIds.hand(HOST, { owner: SITE })).toBe(own)
    expect(store.siteIds.hand(HOST, { owner: SITE, through: MIDDLE })).toBe(pair)
    expect(new VerifierStore(dir).siteIds.hand(HOST, { owner: SITE })).toBe(own)
    expect(told).toEqual([])
  })

  it('leaves a site\'s id the one a Delete had named before it, and a Delete after it still ends it', () => {
    const store = new VerifierStore(dir)
    const told: string[][] = []
    store.siteIds.attach(HOST, (sent) => { told.push([...sent]); return true })
    store.codePartitions.retire(SITE)
    const renamed = store.siteIds.hand(HOST, { owner: SITE })
    store.rotatePartitionSalt()
    store.codePartitions.clear()
    expect(store.siteIds.hand(HOST, { owner: SITE })).toBe(renamed)
    store.codePartitions.retire(SITE)
    expect(told).toEqual([[renamed]])
    expect(store.siteIds.hand(HOST, { owner: SITE })).not.toBe(renamed)
  })
})

describe('a file of ids that cannot be read', () => {
  it('names no id, refuses the call `unavailable`, and is left as it is', () => {
    writeFileSync(join(dir, SITE_IDS_FILE), 'not json')
    const ids = idsOf()
    expect(() => ids.hand(HOST, { owner: SITE })).toThrow(expect.objectContaining({ code: 'unavailable' }))
    ids.end(SITE, undefined)
    expect(readFileSync(join(dir, SITE_IDS_FILE), 'utf8')).toBe('not json')
  })

  it('holds no origin in what it keeps', () => {
    const ids = idsOf()
    ids.hand(HOST, { owner: SITE, through: MIDDLE })
    ids.end(OTHER_SITE, undefined)
    const text = readFileSync(join(dir, SITE_IDS_FILE), 'utf8')
    expect(text).not.toContain('app.example')
    expect(text).not.toContain('other.example')
  })
})

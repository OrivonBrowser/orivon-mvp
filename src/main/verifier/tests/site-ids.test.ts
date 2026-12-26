import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { keyScopeOf } from '../../../protocols/verifier-host/partition-key.js'
import { allProfiles } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { codePartition } from '../code-partitions.js'
import { MAX_IDS, MAX_IDS_PER_HOST, MAX_ID_HOSTS, MAX_OWED_IDS, SAVE_AFTER_MS, SITE_IDS_FILE, SiteIds, siteIdOf } from '../site-ids.js'
import { VerifierStore } from '../verifier-store.js'

const SALT = 'ab'.repeat(32)
const SITE = 'https://app.example'
const OTHER_SITE = 'https://other.example'
const MIDDLE = integrationPrincipal('https://middle.example', 'middle') ?? ''
const OTHER_MIDDLE = integrationPrincipal('https://other-middle.example', 'other') ?? ''
const HOST = integrationPrincipal('https://node.example', 'node') ?? ''
const OTHER_HOST = integrationPrincipal('https://page.example', 'page') ?? ''

/** What each profile's id of `SITE` is at generation 0, computed once: the text of the site's partition at generation 0, hashed with the profile's salt as `keyScopeOf` does. */
const GOLDEN: ReadonlyArray<readonly [Profile | undefined, string]> = [
  [undefined, '-gJ4DPcQZPfkb3MF_PD9gQHzSV2j5u833XV4EG2SAKs'],
  ['nym', 'cSNaMUju4ZntjX96seMHRh_qTF93LS3e-R_Z4kjg0SU'],
  ['socks5', 'S3M2MSi1IpgUZeByd5p5Z6WLkBZh3CVfVCPvDnx184s'],
  ['integration', '8vt7vmx1LMbAMqhlmQynWck6QqN8u63MXwqPq2XV7sw'],
  ['direct', 'RYTgglb5jubOO_RGwEOSlC05otLzFm_ijko1zfotPdU']
]

/** What each profile's id of the integration `MIDDLE`'s own call is, computed once: the text of its partition at generation 0, hashed with the profile's salt as `keyScopeOf` does. */
const GOLDEN_OWN: Record<string, string> = { shared: 'GqwceO8FAxZg2HH7wwBa3N0h6pFQ6OfxmDrl5qqnwHQ', nym: 'M_uKIeiEYtJMNnXM0BEKW1Jamf2mXTRlY97owvlh-7Y', socks5: '18-ztIzynNNrwjnzZJJaheu7kC-pd29fQIUp0sJQe-0', integration: 'rnxqmlcvaVOpro-MNddzMSfBzCf--L_nOmv4GO8IW4Q', direct: 'wqwRHGcea--4vAjKVyxxA2g5uSf3oT47Ericzm6H-0U' }

/** What each profile's id of the pair of `SITE` and `MIDDLE` is while neither has been ended, computed before the pair was made over the integration's generation: the value an integration that was never removed is still handed. */
const GOLDEN_PAIR: ReadonlyArray<readonly [Profile | undefined, string]> = [
  [undefined, 'dqjcudtiRoUFC6XWO7tW0N8zDPleh2G-KqM1tlGXwRs'],
  ['nym', 'c1mNJC9G-jj5bnsBq9CShpwguOgJn_2Q0liZy0wO8h0'],
  ['socks5', 'bPYG2ruPu3-jxHCwXJBD3-FcmfT0Yk0OlDAauc3bO5g'],
  ['integration', 'HfIYxnGBbfdItVro_Ph3f_C_uuwrDyJgvj9IgH6NL88'],
  ['direct', '1YPY2NSH2UUHLwej9mOMbWx-j482Phz1HgZflYyXNRU']
]

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-site-ids-')) })
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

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

  it('is, for an integration that was never removed, in each profile, the value it always was, so nothing kept under it is cut off', () => {
    const ids = idsOf()
    for (const [profile, golden] of GOLDEN_PAIR) expect(ids.hand(HOST, { owner: SITE, through: MIDDLE, profile }), profile ?? 'shared').toBe(golden)
  })

  it('is the same after the browser restarts', () => {
    const first = idsOf().hand(HOST, { owner: SITE, through: MIDDLE })
    expect(idsOf().hand(HOST, { owner: SITE, through: MIDDLE })).toBe(first)
  })
})

describe('the id of an integration\'s own call', () => {
  it('is, in each profile, the scope its names were always kept under, so what it published keeps its place', () => {
    const ids = idsOf()
    for (const [profile] of GOLDEN) {
      expect(ids.hand(HOST, { owner: MIDDLE, profile })).toBe(keyScopeOf(SALT, codePartition(MIDDLE, 0, profile)))
      expect(siteIdOf(SALT, MIDDLE, 0, profile)).toBe(GOLDEN_OWN[profile ?? 'shared'])
    }
  })

  it('is its own: another integration\'s differs, a site\'s differs, and no Delete of a site ends it', () => {
    const ids = idsOf()
    const own = ids.hand(HOST, { owner: MIDDLE })
    expect(ids.hand(HOST, { owner: OTHER_MIDDLE })).not.toBe(own)
    expect(ids.hand(HOST, { owner: SITE })).not.toBe(own)
    expect(ids.hand(OTHER_HOST, { owner: MIDDLE })).toBe(own)
    ids.end(SITE, undefined)
    ids.end(MIDDLE, undefined)
    expect(ids.hand(HOST, { owner: MIDDLE })).toBe(own)
  })

  it('is recorded for the host it was handed to, as a site\'s is, and a Delete of a site owes no host it', async () => {
    const ids = idsOf()
    ids.onEnded = () => { throw new Error('nobody was owed') }
    const own = ids.hand(HOST, { owner: MIDDLE })
    ids.flush()
    expect(Object.values((JSON.parse(readFileSync(join(dir, SITE_IDS_FILE), 'utf8')) as { handed: Record<string, Record<string, string>> }).handed[HOST] ?? {})).toHaveLength(1)
    ids.end(SITE, undefined)
    ids.end(MIDDLE, undefined)
    await Promise.resolve()
    expect(ids.owedTo(HOST)).toEqual([])
    expect(ids.hand(HOST, { owner: MIDDLE })).toBe(own)
  })

  it('is never the id of the pair a site and the same integration make', () => {
    const ids = idsOf()
    expect(ids.hand(HOST, { owner: SITE, through: MIDDLE })).not.toBe(ids.hand(HOST, { owner: MIDDLE }))
  })
})

describe('the removal of an integration', () => {
  it('ends its own id in every profile, owes each host that was handed one, and tells in the turn after', async () => {
    const ids = idsOf()
    const ended: string[][] = []
    ids.onEnded = (hosts) => { ended.push([...hosts]) }
    const shared = ids.hand(HOST, { owner: MIDDLE })
    const nym = ids.hand(HOST, { owner: MIDDLE, profile: 'nym' })
    const elsewhere = ids.hand(OTHER_HOST, { owner: MIDDLE })
    const other = ids.hand(HOST, { owner: OTHER_MIDDLE })
    const site = ids.hand(HOST, { owner: SITE })
    ids.endOwn(MIDDLE)
    expect(ids.owedTo(HOST).slice().sort()).toEqual([shared, nym].sort())
    expect(ids.owedTo(OTHER_HOST)).toEqual([elsewhere])
    expect(ended).toEqual([])
    await Promise.resolve()
    expect(ended.map((hosts) => hosts.slice().sort())).toEqual([[HOST, OTHER_HOST].sort()])
    expect(ids.hand(HOST, { owner: OTHER_MIDDLE })).toBe(other)
    expect(ids.hand(HOST, { owner: SITE })).toBe(site)
  })

  it('lists the hosts owed an id, once each, and none once their page received every one', () => {
    const ids = idsOf()
    expect(ids.hostsOwed()).toEqual([])
    const own = ids.hand(HOST, { owner: MIDDLE })
    const nym = ids.hand(HOST, { owner: MIDDLE, profile: 'nym' })
    const elsewhere = ids.hand(OTHER_HOST, { owner: MIDDLE })
    ids.endOwn(MIDDLE)
    expect(ids.hostsOwed().slice().sort()).toEqual([HOST, OTHER_HOST].sort())
    ids.settled(HOST, [own])
    expect(ids.hostsOwed().slice().sort()).toEqual([HOST, OTHER_HOST].sort())
    ids.settled(HOST, [nym])
    expect(ids.hostsOwed()).toEqual([OTHER_HOST])
    ids.settled(OTHER_HOST, [elsewhere])
    expect(ids.hostsOwed()).toEqual([])
  })

  it('hands a reinstall the id of the next generation, in every profile, never the one that ended', () => {
    const ids = idsOf()
    const before = ids.hand(HOST, { owner: MIDDLE })
    const beforeNym = ids.hand(HOST, { owner: MIDDLE, profile: 'nym' })
    ids.endOwn(MIDDLE)
    expect(ids.hand(HOST, { owner: MIDDLE })).toBe(keyScopeOf(SALT, codePartition(MIDDLE, 1, undefined)))
    expect(ids.hand(HOST, { owner: MIDDLE, profile: 'nym' })).toBe(keyScopeOf(SALT, codePartition(MIDDLE, 1, 'nym')))
    expect(ids.hand(HOST, { owner: MIDDLE })).not.toBe(before)
    expect(ids.hand(HOST, { owner: MIDDLE, profile: 'nym' })).not.toBe(beforeNym)
    expect(ids.generationOf(MIDDLE)).toBe(1)
  })

  it('keeps what a host is owed across a restart, and the new id, until its page has received it', () => {
    const ids = idsOf()
    const own = ids.hand(HOST, { owner: MIDDLE })
    ids.endOwn(MIDDLE)
    const restarted = idsOf()
    expect(restarted.owedTo(HOST)).toEqual([own])
    expect(restarted.hand(HOST, { owner: MIDDLE })).not.toBe(own)
    restarted.settled(HOST, [own])
    restarted.flush()
    expect(idsOf().owedTo(HOST)).toEqual([])
  })

  it('finds an id that was handed before a quit and written by `flush`, and owes nothing for an integration that was handed none', async () => {
    const ids = idsOf()
    const own = ids.hand(HOST, { owner: MIDDLE })
    ids.flush()
    ids.onEnded = () => { throw new Error('nobody was owed') }
    const restarted = idsOf()
    restarted.endOwn(OTHER_MIDDLE)
    await Promise.resolve()
    expect(restarted.owedTo(HOST)).toEqual([])
    restarted.onEnded = undefined
    restarted.endOwn(MIDDLE)
    expect(restarted.owedTo(HOST)).toEqual([own])
  })

  it('is no end of a site: a site\'s id and the pairs of the integrations that stay are the same, and `endOwn` of a site names nothing anew', () => {
    const ids = idsOf()
    const site = ids.hand(HOST, { owner: SITE })
    const pair = ids.hand(HOST, { owner: SITE, through: OTHER_MIDDLE })
    ids.endOwn(MIDDLE)
    ids.endOwn(SITE)
    expect(ids.hand(HOST, { owner: SITE })).toBe(site)
    expect(ids.hand(HOST, { owner: SITE, through: OTHER_MIDDLE })).toBe(pair)
    expect(ids.owedTo(HOST)).toEqual([])
  })

  it('ends the id of every pair the integration is in, for every site it served, in every profile, and owes the host that was handed each', async () => {
    const ids = idsOf()
    const ended: string[][] = []
    ids.onEnded = (hosts) => { ended.push([...hosts]) }
    const pairs = [
      ids.hand(HOST, { owner: SITE, through: MIDDLE }),
      ids.hand(HOST, { owner: SITE, through: MIDDLE, profile: 'nym' }),
      ids.hand(OTHER_HOST, { owner: OTHER_SITE, through: MIDDLE })
    ]
    const kept = [
      ids.hand(HOST, { owner: SITE }),
      ids.hand(HOST, { owner: SITE, through: OTHER_MIDDLE }),
      ids.hand(OTHER_HOST, { owner: OTHER_SITE, through: OTHER_MIDDLE }),
      ids.hand(HOST, { owner: MIDDLE })
    ]
    ids.endOwn(MIDDLE)
    expect(ids.owedTo(HOST).slice().sort()).toEqual([pairs[0], pairs[1], kept[3]].sort())
    expect(ids.owedTo(OTHER_HOST)).toEqual([pairs[2]])
    await Promise.resolve()
    expect(ended.map((hosts) => hosts.slice().sort())).toEqual([[HOST, OTHER_HOST].sort()])
    expect(ids.hand(HOST, { owner: SITE })).toBe(kept[0])
    expect(ids.hand(HOST, { owner: SITE, through: OTHER_MIDDLE })).toBe(kept[1])
    expect(ids.hand(OTHER_HOST, { owner: OTHER_SITE, through: OTHER_MIDDLE })).toBe(kept[2])
    expect(ids.hand(HOST, { owner: SITE, through: MIDDLE })).not.toBe(pairs[0])
    expect(ids.hand(HOST, { owner: SITE, through: MIDDLE, profile: 'nym' })).not.toBe(pairs[1])
    expect(ids.hand(OTHER_HOST, { owner: OTHER_SITE, through: MIDDLE })).not.toBe(pairs[2])
  })

  it('hands a reinstall new pair ids, the same on every call and across a restart, and never an id any earlier one had', () => {
    const ids = idsOf()
    const first = ids.hand(HOST, { owner: SITE, through: MIDDLE })
    ids.endOwn(MIDDLE)
    const second = ids.hand(HOST, { owner: SITE, through: MIDDLE })
    expect(second).not.toBe(first)
    expect(ids.hand(OTHER_HOST, { owner: SITE, through: MIDDLE })).toBe(second)
    expect(idsOf().hand(HOST, { owner: SITE, through: MIDDLE })).toBe(second)
    ids.endOwn(MIDDLE)
    const third = ids.hand(HOST, { owner: SITE, through: MIDDLE })
    expect(new Set([first, second, third]).size).toBe(3)
    expect(ids.generationOf(MIDDLE)).toBe(2)
  })

  it('leaves the pair\'s own end to the site\'s Delete after a removal: the new pair id ends with the site, as the first did', () => {
    const ids = idsOf()
    ids.endOwn(MIDDLE)
    const pair = ids.hand(HOST, { owner: SITE, through: MIDDLE })
    ids.end(SITE, undefined)
    expect(ids.owedTo(HOST)).toEqual([pair])
    expect(ids.hand(HOST, { owner: SITE, through: MIDDLE })).not.toBe(pair)
  })

  it('still ends with the site\'s Delete a pair id a file written before pairs were recorded for the integration holds under the site\'s tag alone', () => {
    const before = idsOf()
    const pair = before.hand(HOST, { owner: SITE, through: MIDDLE })
    before.flush()
    const written = JSON.parse(readFileSync(join(dir, SITE_IDS_FILE), 'utf8')) as { handed: Record<string, Record<string, string>> }
    const held = written.handed[HOST]
    if (held === undefined) throw new Error('the pair was not recorded')
    expect(held[pair]?.split(',')).toHaveLength(2)
    held[pair] = (held[pair] ?? '').split(',')[0] ?? ''
    writeFileSync(join(dir, SITE_IDS_FILE), JSON.stringify(written))
    const restarted = idsOf()
    expect(restarted.handedFor(SITE)).toBe(true)
    restarted.end(SITE, undefined)
    expect(restarted.owedTo(HOST)).toEqual([pair])
  })

  it('owes the host a pair id a file written before pairs were recorded for the integration holds under the site\'s tag alone, once it is handed again, and never for an integration it was not made through', () => {
    const before = idsOf()
    const pair = before.hand(HOST, { owner: SITE, through: MIDDLE })
    const kept = before.hand(HOST, { owner: SITE, through: OTHER_MIDDLE })
    before.flush()
    const written = JSON.parse(readFileSync(join(dir, SITE_IDS_FILE), 'utf8')) as { handed: Record<string, Record<string, string>> }
    const held = written.handed[HOST]
    if (held === undefined) throw new Error('the pair was not recorded')
    for (const id of [pair, kept]) held[id] = (held[id] ?? '').split(',')[0] ?? ''
    writeFileSync(join(dir, SITE_IDS_FILE), JSON.stringify(written))
    const restarted = idsOf()
    expect(restarted.handedFor(MIDDLE)).toBe(false)
    expect(restarted.hand(HOST, { owner: SITE, through: MIDDLE })).toBe(pair)
    expect(restarted.handedFor(MIDDLE)).toBe(true)
    expect(restarted.handedFor(OTHER_MIDDLE)).toBe(false)
    restarted.endOwn(MIDDLE)
    expect(restarted.owedTo(HOST)).toEqual([pair])
    expect(restarted.hand(HOST, { owner: SITE, through: MIDDLE })).not.toBe(pair)
  })

  it('names no id anew from a file that cannot be read, and leaves it as it is', () => {
    writeFileSync(join(dir, SITE_IDS_FILE), 'not json')
    idsOf().endOwn(MIDDLE)
    expect(readFileSync(join(dir, SITE_IDS_FILE), 'utf8')).toBe('not json')
  })
})

describe('the ids handed to a host for a move of what an earlier build kept', () => {
  it('lists, for each principal, every id it has had in every profile from generation 0 to the one it is at, recorded for the host', () => {
    const ids = idsOf()
    ids.end(SITE, undefined)
    const [site, middle] = ids.handEvery(HOST, [SITE, MIDDLE])
    expect(site).toHaveLength(5 + 1)
    expect(site).toContain(keyScopeOf(SALT, codePartition(SITE, 0, undefined)))
    expect(site).toContain(keyScopeOf(SALT, codePartition(SITE, 1, undefined)))
    expect(site).toContain(keyScopeOf(SALT, codePartition(SITE, 0, 'nym')))
    expect(middle).toHaveLength(5)
    expect(middle).toContain(keyScopeOf(SALT, codePartition(MIDDLE, 0, 'direct')))
    // A Delete of the site in the shared profile afterwards owes the host both ids it was handed there, the one before the first Delete too, and none of the other profiles'.
    ids.end(SITE, undefined)
    expect(ids.owedTo(HOST).slice().sort()).toEqual([keyScopeOf(SALT, codePartition(SITE, 0, undefined)), keyScopeOf(SALT, codePartition(SITE, 1, undefined))].sort())
  })

  it('writes the file before it answers, so a quit loses none, and gives the same ids for the same principals', () => {
    const ids = idsOf()
    const first = ids.handEvery(HOST, [SITE])
    expect(Object.keys((JSON.parse(readFileSync(join(dir, SITE_IDS_FILE), 'utf8')) as { handed: Record<string, Record<string, string>> }).handed[HOST] ?? {}).sort()).toEqual([...(first[0] ?? [])].sort())
    expect(idsOf().handEvery(HOST, [SITE])).toEqual(first)
  })

  it('refuses `unavailable` when the file cannot be read', () => {
    writeFileSync(join(dir, SITE_IDS_FILE), 'not json')
    expect(() => idsOf().handEvery(HOST, [SITE])).toThrow(expect.objectContaining({ code: 'unavailable' }))
  })
})

describe('the generation of a site\'s id', () => {
  it('is 0 until a Delete of the site ends the id in that profile, and 0 for a principal that is no site', () => {
    const ids = idsOf()
    expect(ids.generationOf(SITE)).toBe(0)
    ids.end(SITE, 'nym')
    expect(ids.generationOf(SITE, 'nym')).toBe(1)
    expect(ids.generationOf(SITE)).toBe(0)
    expect(ids.generationOf(OTHER_SITE, 'nym')).toBe(0)
    ids.end(MIDDLE, undefined)
    expect(ids.generationOf(MIDDLE)).toBe(0)
  })

  it('makes the construction the node\'s scope is made with: the id handed is the scope at the generation, so a Delete moves both together', () => {
    const ids = idsOf()
    expect(keyScopeOf(SALT, codePartition(SITE, ids.generationOf(SITE), undefined))).toBe(ids.hand(HOST, { owner: SITE }))
    ids.end(SITE, undefined)
    expect(keyScopeOf(SALT, codePartition(SITE, ids.generationOf(SITE), undefined))).toBe(ids.hand(HOST, { owner: SITE }))
    expect(ids.generationOf(SITE)).toBe(1)
  })

  it('is refused when the file cannot be read, as no id is named then', () => {
    writeFileSync(join(dir, SITE_IDS_FILE), 'not json')
    expect(() => idsOf().generationOf(SITE)).toThrow()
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

  it('owes each host the ids it was handed, of the site and of its pairs, and no host an id it was not handed', async () => {
    const ids = idsOf()
    const ended: string[][] = []
    ids.onEnded = (hosts) => { ended.push([...hosts]) }
    const own = ids.hand(HOST, { owner: SITE })
    const pair = ids.hand(HOST, { owner: SITE, through: MIDDLE })
    const elsewhere = ids.hand(OTHER_HOST, { owner: OTHER_SITE })
    ids.end(SITE, undefined)
    expect(ids.owedTo(HOST).slice().sort()).toEqual([own, pair].sort())
    expect(ids.owedTo(OTHER_HOST)).toEqual([])
    ids.end(SITE, undefined)
    expect(ids.owedTo(HOST)).toHaveLength(2)
    ids.end(OTHER_SITE, undefined)
    expect(ids.owedTo(OTHER_HOST)).toEqual([elsewhere])
    await Promise.resolve()
    expect(ended).toEqual([[HOST], [OTHER_HOST]])
  })

  it('asks for the telling in the turn after the Delete, so the stamps it retired are told first and carry the ids', async () => {
    const ids = idsOf()
    const order: string[] = []
    ids.onEnded = () => { order.push('ended') }
    ids.hand(HOST, { owner: SITE })
    ids.end(SITE, undefined)
    order.push('after the Delete')
    expect(order).toEqual(['after the Delete'])
    await Promise.resolve()
    expect(order).toEqual(['after the Delete', 'ended'])
  })

  it('ends a site\'s id with the retirement of its partition, before the stamps are told, and owes the host that was handed it', () => {
    const store = new VerifierStore(dir)
    const own = store.siteIds.hand(HOST, { owner: SITE })
    const owedWhenToldOf: string[][] = []
    store.codePartitions.onRetired = () => { owedWhenToldOf.push([...store.siteIds.owedTo(HOST)]) }
    store.codePartitions.retire(SITE)
    expect(store.siteIds.owedTo(HOST)).toEqual([own])
    expect(owedWhenToldOf.length).toBeGreaterThan(0)
    expect(owedWhenToldOf.every((owed) => owed.length === 1 && owed[0] === own)).toBe(true)
  })

  it('owes no one when the principal retired is no site', async () => {
    const ids = idsOf()
    ids.onEnded = () => { throw new Error('nobody was owed') }
    ids.hand(HOST, { owner: SITE, through: MIDDLE })
    ids.end(MIDDLE, undefined)
    ids.end('internal:verifier', undefined)
    await Promise.resolve()
    expect(ids.owedTo(HOST)).toEqual([])
  })

  it('keeps what a host is owed across a restart until its page has received it, and then owes it nothing', () => {
    const ids = idsOf()
    const own = ids.hand(HOST, { owner: SITE })
    ids.end(SITE, undefined)
    expect(idsOf().owedTo(HOST)).toEqual([own])
    const again = idsOf()
    again.settled(HOST, [own])
    again.flush()
    expect(idsOf().owedTo(HOST)).toEqual([])
  })

  it('owes an integration that was removed nothing, and hands it the ids every integration is on a reinstall', () => {
    const ids = idsOf()
    const own = ids.hand(HOST, { owner: SITE })
    ids.end(SITE, undefined)
    ids.released([HOST])
    expect(ids.owedTo(HOST)).toEqual([])
    expect(ids.hand(HOST, { owner: OTHER_SITE })).toBe(idsOf().hand(OTHER_HOST, { owner: OTHER_SITE }))
    expect(ids.hand(HOST, { owner: SITE })).not.toBe(own)
  })
})

describe('what is recorded and owed is bounded', () => {
  it('lets go of the oldest ids of a host past its room and still hands the new one, never refusing a site', () => {
    const ids = idsOf()
    const sites = Array.from({ length: MAX_IDS_PER_HOST + 3 }, (_, at) => `https://site${String(at)}.example`)
    for (const site of sites) expect(() => ids.hand(HOST, { owner: site })).not.toThrow()
    ids.end(sites[0] ?? '', undefined)
    expect(ids.owedTo(HOST)).toEqual([])
    ids.end(sites[3] ?? '', undefined)
    expect(ids.owedTo(HOST)).toHaveLength(1)
    ids.end(sites.at(-1) ?? '', undefined)
    expect(ids.owedTo(HOST)).toHaveLength(2)
  })

  it('lets go of the host recorded for longest ago past the most hosts, and keeps handing every site its id', () => {
    const ids = idsOf()
    const hosts = Array.from({ length: MAX_ID_HOSTS + 2 }, (_, at) => integrationPrincipal(`https://host${String(at)}.example`, 'h') ?? '')
    for (const host of hosts) ids.hand(host, { owner: SITE })
    ids.end(SITE, undefined)
    expect(ids.owedTo(hosts[0] ?? '')).toEqual([])
    expect(ids.owedTo(hosts[1] ?? '')).toEqual([])
    expect(ids.owedTo(hosts[2] ?? '')).toHaveLength(1)
    expect(ids.owedTo(hosts.at(-1) ?? '')).toHaveLength(1)
  })

  it('lets go of the oldest ids of every host together past the most ids, and says so once', () => {
    const lines: string[] = []
    const ids = new SiteIds(dir, () => SALT, (line) => { lines.push(line) })
    const hosts = Array.from({ length: 10 }, (_, at) => integrationPrincipal(`https://host${String(at)}.example`, 'h') ?? '')
    const perHost = MAX_IDS_PER_HOST
    const sites = Array.from({ length: perHost }, (_, at) => `https://site${String(at)}.example`)
    for (const host of hosts) for (const site of sites) ids.hand(host, { owner: site })
    expect(hosts.length * perHost).toBeGreaterThan(MAX_IDS)
    ids.end(sites[0] ?? '', undefined)
    expect(hosts.map((host) => ids.owedTo(host).length).reduce((sum, each) => sum + each, 0)).toBeLessThan(hosts.length)
    expect(lines.filter((line) => line.includes('ids in all'))).toHaveLength(1)
    expect(lines.join('\n')).not.toContain('example')
  })

  it('lets go of the oldest ids a host is owed past the most, so a page that never receives them leaves the file as it was', () => {
    const owed = Array.from({ length: MAX_OWED_IDS }, (_, at) => `old${String(at)}`)
    writeFileSync(join(dir, SITE_IDS_FILE), JSON.stringify({ version: 1, generations: {}, handed: {}, owed: { [HOST]: owed } }))
    const lines: string[] = []
    const ids = new SiteIds(dir, () => SALT, (line) => { lines.push(line) })
    const fresh = ids.hand(HOST, { owner: SITE })
    ids.end(SITE, undefined)
    const now = ids.owedTo(HOST)
    expect(now).toHaveLength(MAX_OWED_IDS)
    expect(now.at(-1)).toBe(fresh)
    expect(now).not.toContain('old0')
    expect(now).toContain('old1')
    expect(lines).toHaveLength(1)
  })
})

describe('the file of ids is written in batches', () => {
  it('writes once, shortly after the records of many sites, and never on the call that makes one', () => {
    vi.useFakeTimers()
    const ids = idsOf()
    for (let at = 0; at < 50; at++) ids.hand(HOST, { owner: `https://site${String(at)}.example` })
    expect(() => readFileSync(join(dir, SITE_IDS_FILE), 'utf8')).toThrow()
    vi.advanceTimersByTime(SAVE_AFTER_MS)
    const written = JSON.parse(readFileSync(join(dir, SITE_IDS_FILE), 'utf8')) as { handed: Record<string, Record<string, string>> }
    expect(Object.keys(written.handed[HOST] ?? {})).toHaveLength(50)
  })

  it('is written at once for a Delete, which a quit must not lose', () => {
    vi.useFakeTimers()
    const ids = idsOf()
    const own = ids.hand(HOST, { owner: SITE })
    ids.end(SITE, undefined)
    expect(idsOf().owedTo(HOST)).toEqual([own])
  })

  it('is written by `flush`, and what was handed is then found by a Delete after a restart', () => {
    const ids = idsOf()
    const own = ids.hand(HOST, { owner: SITE })
    ids.flush()
    const restarted = idsOf()
    restarted.end(SITE, undefined)
    expect(restarted.owedTo(HOST)).toEqual([own])
  })
})

describe('a Clear of cached data', () => {
  it('keeps every id and owes no host, while it retires the stamps and the generations of the partitions', () => {
    const store = new VerifierStore(dir)
    const own = store.siteIds.hand(HOST, { owner: SITE })
    const pair = store.siteIds.hand(HOST, { owner: SITE, through: MIDDLE })
    store.rotatePartitionSalt()
    store.codePartitions.clear()
    expect(store.siteIds.hand(HOST, { owner: SITE })).toBe(own)
    expect(store.siteIds.hand(HOST, { owner: SITE, through: MIDDLE })).toBe(pair)
    expect(new VerifierStore(dir).siteIds.hand(HOST, { owner: SITE })).toBe(own)
    expect(store.siteIds.owedTo(HOST)).toEqual([])
  })

  it('leaves a site\'s id the one a Delete had named before it, and a Delete after it still ends it', () => {
    const store = new VerifierStore(dir)
    store.codePartitions.retire(SITE)
    const renamed = store.siteIds.hand(HOST, { owner: SITE })
    store.rotatePartitionSalt()
    store.codePartitions.clear()
    expect(store.siteIds.hand(HOST, { owner: SITE })).toBe(renamed)
    store.codePartitions.retire(SITE)
    expect(store.siteIds.owedTo(HOST)).toEqual([renamed])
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

describe('whether an integration was handed the site\'s id', () => {
  it('is no until a host was handed an id of the site, in any profile, its pairs\' included, and never for another site', () => {
    const ids = idsOf()
    expect(ids.handedFor(SITE)).toBe(false)
    ids.hand(HOST, { owner: OTHER_SITE })
    expect(ids.handedFor(SITE)).toBe(false)
    ids.hand(HOST, { owner: SITE, profile: 'nym' })
    expect(ids.handedFor(SITE)).toBe(true)
    expect(ids.handedFor(OTHER_SITE)).toBe(true)
    const pairOnly = idsOf()
    pairOnly.hand(HOST, { owner: OTHER_SITE, through: MIDDLE })
    expect(pairOnly.handedFor(OTHER_SITE)).toBe(true)
  })

  it('is no again once a Delete ended the ids handed, and yes when the site is handed the next', () => {
    const ids = idsOf()
    ids.hand(HOST, { owner: SITE })
    ids.end(SITE, undefined)
    expect(ids.handedFor(SITE)).toBe(false)
    ids.hand(HOST, { owner: SITE })
    expect(ids.handedFor(SITE)).toBe(true)
  })

  it('is no when the file cannot be read, since no id is named then', () => {
    writeFileSync(join(dir, SITE_IDS_FILE), 'not json')
    expect(idsOf().handedFor(SITE)).toBe(false)
  })

  it('is no, and throws nothing, when the salt the ids are made with cannot be read, so the Delete question still answers', () => {
    let broken = false
    const ids = new SiteIds(dir, () => { if (broken) throw new Error('the salt cannot be read'); return SALT }, () => {})
    ids.hand(HOST, { owner: SITE })
    expect(ids.handedFor(SITE)).toBe(true)
    broken = true
    expect(() => ids.handedFor(SITE)).not.toThrow()
    expect(ids.handedFor(SITE)).toBe(false)
  })
})

describe('the salt the ids are made with, unreadable', () => {
  const broken = (): SiteIds => new SiteIds(dir, () => { throw new Error('the salt cannot be read') }, () => {})

  it('stops no Delete and no removal, since no id can be named, and refuses a call for one', () => {
    const ids = broken()
    expect(() => { ids.end(SITE) }).not.toThrow()
    expect(() => { ids.endOwn(MIDDLE) }).not.toThrow()
    expect(() => ids.hand(HOST, { owner: SITE })).toThrow(expect.objectContaining({ code: 'unavailable' }))
  })

  it('leaves a Delete of a site retiring its partition, telling the stamps and writing it down', () => {
    writeFileSync(join(dir, 'key-scope-salt'), 'not a salt')
    const store = new VerifierStore(dir)
    const told: string[] = []
    store.codePartitions.onRetired = (stamp) => { told.push(stamp) }
    store.codePartitions.retire(SITE)
    expect(told.length).toBeGreaterThan(0)
    expect(new VerifierStore(dir).codePartitions.generationOf(SITE)).toBe(1)
  })
})

describe('a Delete on which the person unticked the id box', () => {
  const retiredKeeping = (store: VerifierStore): void => { store.codePartitions.retire(SITE, undefined, { keepId: true }) }

  it('names the partition anew and tells the stamps, and ends no id: the host is owed nothing and the site is handed the id it had', () => {
    const store = new VerifierStore(dir)
    const own = store.siteIds.hand(HOST, { owner: SITE })
    const pair = store.siteIds.hand(HOST, { owner: SITE, through: MIDDLE })
    const told: string[] = []
    store.codePartitions.onRetired = (stamp) => { told.push(stamp) }
    retiredKeeping(store)
    expect(store.codePartitions.generationOf(SITE)).toBe(1)
    expect(told.length).toBeGreaterThan(0)
    expect(store.siteIds.generationOf(SITE)).toBe(0)
    expect(store.siteIds.owedTo(HOST)).toEqual([])
    expect(store.siteIds.hand(HOST, { owner: SITE })).toBe(own)
    expect(store.siteIds.hand(HOST, { owner: SITE, through: MIDDLE })).toBe(pair)
    expect(store.siteIds.handedFor(SITE)).toBe(true)
  })

  it('tells no host to let go of an id: the call to the sender of what the browser retired carries none', async () => {
    const store = new VerifierStore(dir)
    store.siteIds.hand(HOST, { owner: SITE })
    const ended: string[][] = []
    store.siteIds.onEnded = (hosts) => { ended.push([...hosts]) }
    retiredKeeping(store)
    await Promise.resolve()
    expect(ended).toEqual([])
  })

  it('keeps the id across a restart, and the person\'s next Delete, left ticked, ends it and owes the host as every Delete does', () => {
    const store = new VerifierStore(dir)
    const own = store.siteIds.hand(HOST, { owner: SITE })
    store.siteIds.flush()
    retiredKeeping(store)
    const restarted = new VerifierStore(dir)
    expect(restarted.siteIds.hand(HOST, { owner: SITE })).toBe(own)
    restarted.codePartitions.retire(SITE)
    expect(restarted.siteIds.owedTo(HOST)).toEqual([own])
    expect(restarted.siteIds.hand(HOST, { owner: SITE })).not.toBe(own)
  })

  it('ends the id when the Delete was not told to keep it, as before', () => {
    const store = new VerifierStore(dir)
    const own = store.siteIds.hand(HOST, { owner: SITE })
    store.codePartitions.retire(SITE, undefined, {})
    expect(store.siteIds.owedTo(HOST)).toEqual([own])
    expect(store.siteIds.generationOf(SITE)).toBe(1)
  })
})

// The space a call an integration makes inside a site's call keeps in: a space of its own for the pair of the site and the integration, which the site's Delete retires with the site's own and
// no other integration can reach. The requests and the record of generations are the real ones; the IPFS node is a store keyed by the stamp each space is handed out as.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { integrationPrincipal, parsePrincipal } from '../../../broker/policy/principal.js'
import { checkId } from '../../../loader/manifest/integration-values.js'
import { readIntegrations } from '../../../loader/manifest/integrations.js'
import { SAMPLES } from '../../../loader/manifest/tests/integration-samples.js'
import { partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createCodeFilesForgetter } from '../code-files-forget.js'
import { CodePartitions, originOfKeeper } from '../code-partitions.js'
import { nestedSpacePrincipal } from '../nested-space.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { ListeningGate } from '../listening-gate.js'
import { createVerifierRequests } from '../verifier-requests.js'
import type { CodeSpace } from '../verifier-requests.js'

const SALT = 'a'.repeat(64)
const SITE = 'https://app.example'
const OTHER_SITE = 'https://other.example'
const X = integrationPrincipal('https://x.example', 'store') ?? ''
const Y = integrationPrincipal('https://y.example', 'store') ?? ''
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

function setup () {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-nested-space-')), 'verifier')
  dirs.push(dir)
  const partitions = new CodePartitions(dir, () => SALT)
  /** What the node holds, by the stamp of each space. */
  const held = new Map<string, Set<string>>()
  const under = (stamp: string): Set<string> => held.get(stamp) ?? new Set()
  const keep = (stamp: string, ...cids: string[]): void => { held.set(stamp, new Set([...under(stamp), ...cids])) }
  const retired: string[] = []
  partitions.onRetired = (stamp) => { retired.push(stamp) }
  const request = vi.fn(async (message: { kind: string, partition: string, cid?: string }) => {
    const stamp = partitionStoreKey(SALT, message.partition)
    if (message.kind === 'ipfs-pins') return { ok: true, pins: [...under(stamp)].map((cid) => ({ cid })) } satisfies HostReplies['ipfs-pins']
    under(stamp).delete(message.cid ?? '')
    return { ok: true, pin: { cid: message.cid ?? '' } } satisfies HostReplies['ipfs-pin']
  })
  const gate = new ListeningGate(10_000)
  gate.starting()
  gate.listening()
  const requests = createVerifierRequests({
    startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}),
    profileOf: () => undefined, throughTunnel: () => false, partitionSalt: () => SALT,
    generationOf: (principal, profile) => partitions.generationOf(principal, profile),
    noteKept: (principal) => { partitions.noteKept(principal) },
    noteRead: (principal) => { partitions.noteRead(principal) }
  })
  const space = (space: Omit<CodeSpace, 'keeping' | 'origin'> & { keeping?: boolean, origin?: string }): string => requests.verifierCodePartition({ origin: space.principal, keeping: false, ...space })
  const forget = createCodeFilesForgetter({ partitions: () => partitions, pins: requests.verifierIpfsPinsIn, unpin: requests.verifierIpfsUnpinIn })
  /** What Delete of the site at `origin` does: every principal of it, the site first. */
  const remove = async (origin: string): Promise<void> => { for (const principal of partitions.principalsOf(origin)) await forget(principal) }
  return { partitions, held, under, keep, retired, space, remove, forget, requests, request }
}

describe('the space of a call an integration makes inside a site\'s call', () => {
  it('is a space of its own for the site and that integration: not the site\'s own, not another integration\'s, not the integration\'s own', () => {
    const { space } = setup()
    const own = space({ principal: SITE })
    const pairX = space({ principal: SITE, through: X })
    const pairY = space({ principal: SITE, through: Y })
    const xAlone = space({ principal: X })
    const elsewhere = space({ principal: OTHER_SITE, through: X })
    expect(new Set([own, pairX, pairY, xAlone, elsewhere]).size).toBe(5)
    expect(space({ principal: SITE, through: X })).toBe(pairX)
    expect(space({ principal: SITE })).toBe(own)
    expect(pairX).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('holds what the integration kept for the site apart from the site\'s own pins: neither lists, lets go of or fills the other\'s', async () => {
    const { space, keep, requests, partitions } = setup()
    keep(space({ principal: SITE, keeping: true }), 'site-pin')
    keep(space({ principal: SITE, through: X, keeping: true }), 'x-pin')
    expect((await requests.verifierIpfsPinsIn(SITE, undefined, 1000))).toEqual({ ok: true, pins: [{ cid: 'site-pin' }] })
    expect(partitions.principalsOf(SITE)).toHaveLength(2)
    const pair = partitions.principalsOf(SITE).find((principal) => principal !== SITE) ?? ''
    expect(await requests.verifierIpfsPinsIn(pair, undefined, 1000)).toEqual({ ok: true, pins: [{ cid: 'x-pin' }] })
  })

  it('is recorded against the site: its origin finds the pair, and two integrations of one site are two pairs', () => {
    const { space, partitions } = setup()
    space({ principal: SITE, through: X, keeping: true })
    space({ principal: SITE, through: Y, keeping: true })
    space({ principal: SITE, through: X, keeping: true })
    const pairs = partitions.principalsOf(SITE).filter((principal) => principal !== SITE)
    expect(pairs).toHaveLength(2)
    expect(pairs.every((pair) => originOfKeeper(pair) === SITE)).toBe(true)
    expect(partitions.principalsOf('https://x.example')).toEqual(['https://x.example'])
  })

  it('is recorded the first time it is named, whether the call keeps or only reads, and nothing is recorded as kept for a call that only reads or against the site itself', () => {
    const { space, partitions } = setup()
    space({ principal: SITE, through: X })
    const [, pair] = partitions.principalsOf(SITE)
    expect(partitions.principalsOf(SITE)).toEqual([SITE, pair])
    expect(partitions.hasKept(pair ?? '')).toBe(false)
    space({ principal: SITE, through: X, keeping: true })
    expect(partitions.principalsOf(SITE)).toEqual([SITE, pair])
    expect(partitions.hasKept(pair ?? '')).toBe(true)
    expect(partitions.hasKept(SITE)).toBe(false)
  })

  it('is retired by the site\'s Delete with the site\'s own space, whatever the integration kept there', async () => {
    const { space, keep, under, remove, retired } = setup()
    const own = space({ principal: SITE, keeping: true })
    const pairX = space({ principal: SITE, through: X, keeping: true })
    const pairY = space({ principal: SITE, through: Y, keeping: true })
    keep(own, 'site-pin')
    keep(pairX, 'x-1', 'x-2')
    keep(pairY, 'y-1')
    await remove(SITE)
    expect([own, pairX, pairY].map((stamp) => [...under(stamp)])).toEqual([[], [], []])
    // Told to every host that was handed the stamps, besides the stamps of the other profiles' spaces that Delete retires as well.
    expect(retired).toEqual(expect.arrayContaining([own, pairX, pairY]))
    const after = [space({ principal: SITE }), space({ principal: SITE, through: X }), space({ principal: SITE, through: Y })]
    expect(after.some((stamp) => [own, pairX, pairY].includes(stamp))).toBe(false)
  })

  it('names a pair that only read anew when the site is deleted and tells every host its old stamp, so what the hosts kept under it goes and the site\'s next visit finds nothing read before', async () => {
    const { space, remove, retired } = setup()
    const before = space({ principal: SITE, through: X })
    await remove(SITE)
    expect(retired).toContain(before)
    expect(space({ principal: SITE, through: X })).not.toBe(before)
  })

  it('does not start the node for a pair that only read: Delete lists no pin for it', async () => {
    const { space, remove, request } = setup()
    space({ principal: SITE, through: X })
    await remove(SITE)
    expect(request).not.toHaveBeenCalled()
  })

  it('is renamed when the integration is removed, so a reinstalled one finds nothing it kept before, as in its own space; the pins stay recorded against the site until its Delete', async () => {
    const { space, keep, under, forget, remove, partitions, requests } = setup()
    const before = space({ principal: SITE, through: X, keeping: true })
    const own = space({ principal: X, keeping: true })
    keep(before, 'x-pin')
    keep(own, 'x-own')
    await forget(X)
    expect([...under(own)]).toEqual([])
    const after = space({ principal: SITE, through: X, keeping: true })
    expect(after).not.toBe(before)
    const pairs = partitions.principalsOf(SITE).filter((principal) => principal !== SITE)
    expect(pairs).toHaveLength(2)
    expect(await requests.verifierIpfsPinsIn(pairs[1] ?? '', undefined, 1000)).toEqual({ ok: true, pins: [] })
    expect([...under(before)]).toEqual(['x-pin'])
    expect(space({ principal: SITE, through: Y, keeping: true })).not.toBe(after)
    await remove(SITE)
    expect([...under(before)]).toEqual([])
  })

  it('stays the same while nothing is removed: a call again, and the removal of another integration, find the same pair', async () => {
    const { space, forget } = setup()
    const pair = space({ principal: SITE, through: X })
    expect(space({ principal: SITE, through: X })).toBe(pair)
    await forget(Y)
    expect(space({ principal: SITE, through: X })).toBe(pair)
  })

  it('leaves another site\'s pair alone when a site is deleted', async () => {
    const { space, keep, under, remove } = setup()
    const mine = space({ principal: SITE, through: X, keeping: true })
    const theirs = space({ principal: OTHER_SITE, through: X, keeping: true })
    keep(mine, 'mine')
    keep(theirs, 'theirs')
    await remove(SITE)
    expect([...under(mine)]).toEqual([])
    expect([...under(theirs)]).toEqual(['theirs'])
    expect(space({ principal: OTHER_SITE, through: X })).toBe(theirs)
  })
})

describe('the space of an integration that acts on its own behalf', () => {
  it('is its own, kept against the integration, and not another integration\'s', async () => {
    const { space, keep, under, partitions } = setup()
    const x = space({ principal: X, keeping: true })
    const y = space({ principal: Y, keeping: true })
    keep(x, 'x-pin')
    expect(x).not.toBe(y)
    expect(partitions.hasKept(X)).toBe(true)
    expect(partitions.hasKept(Y)).toBe(true)
    expect([...under(y)]).toEqual([])
  })
})

describe('a call a site makes itself', () => {
  it('still keeps in the site\'s own space, and a Delete of the site lets go of it', async () => {
    const { space, keep, under, remove, partitions } = setup()
    const own = space({ principal: SITE, keeping: true })
    keep(own, 'site-pin')
    expect(partitions.hasKept(SITE)).toBe(true)
    await remove(SITE)
    expect([...under(own)]).toEqual([])
  })
})

describe('the pair of a site with a long origin', () => {
  const originOf = (length: number): string => `https://${'a'.repeat(length - 'https://'.length - '.com'.length)}.com`

  it('is named for an origin of 150 characters, and for the longest the host\'s bound of 200 characters leaves room for, and no longer', () => {
    const { space, partitions } = setup()
    expect(originOf(150)).toHaveLength(150)
    expect(space({ principal: originOf(150), through: X })).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(space({ principal: originOf(159), through: X })).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(() => space({ principal: originOf(160), through: X })).toThrow()
    expect(partitions.principalsOf(originOf(150))).toHaveLength(2)
  })

  it('has a declaration id of 28 characters: the prefix and 128 bits in base32', () => {
    const parsed = parsePrincipal(nestedSpacePrincipal(SITE, X, 0, 0))
    expect(parsed?.kind === 'integration' ? parsed.declarationId : '').toMatch(/^p_[a-z2-7]{26}$/)
  })
})

describe('a pair the browser cannot name', () => {
  it('throws, so the call it serves is refused, for a root that runs for no origin and for one whose name is past what the host admits', () => {
    const { space } = setup()
    expect(() => space({ principal: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', through: X })).toThrow()
    expect(() => space({ principal: `https://${'a'.repeat(190)}.example`, through: X })).toThrow()
  })
})

describe('the declaration id of a pair', () => {
  const pairIds = (): string[] => [[SITE, X, 0], [SITE, Y, 0], [SITE, X, 7], [OTHER_SITE, X, 0], [X, Y, 3]].map(([owner, through, generation]) => {
    const parsed = parsePrincipal(nestedSpacePrincipal(owner as string, through as string, generation as number, 0))
    return parsed?.kind === 'integration' ? parsed.declarationId : ''
  })

  it('is one the principal grammar admits and no manifest can declare, so no integration ever acts under a pair\'s principal', () => {
    for (const id of pairIds()) {
      expect(id).not.toBe('')
      expect(integrationPrincipal('https://app.example', id)).not.toBeNull()
      // Whatever the id length limit is: every prefix that still holds the underscore is refused by the character alone.
      for (let length = 2; length <= id.length; length++) expect(() => { checkId(id.slice(0, length), 'integrations[0].id') }).toThrow()
      // An install refuses the manifest that declares it; a manifest an earlier build pinned is read again leniently, and the entry is skipped.
      expect(() => readIntegrations({ integrations: [{ ...SAMPLES.crypto, id }] })).toThrow(/lower-case letters, digits and hyphens/)
      const pinned = readIntegrations({ integrations: [{ ...SAMPLES.crypto, id }] }, true)
      expect(pinned.integrations ?? []).toEqual([])
      expect(pinned.ignored).toHaveLength(1)
    }
  })
})

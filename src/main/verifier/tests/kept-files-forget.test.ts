import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { partitionOnRoute, partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { TUNNEL_KINDS } from '../../route/route-state.js'
import { createCodeFilesForgetter, createOriginProfileForgetter } from '../code-files-forget.js'
import { CodePartitions, codePartition } from '../code-partitions.js'

// What Delete and the removal of a profile's separate storage do about a principal's files, read off the partition names the store retires and the stamps it tells of: the forgetters are built here as
// `verifier-subsystem.ts` builds them, over the real record of generations. What the node's page holds in a retired space is the page's to let go of when it is told; the forgetters take the record
// and nothing else, so they ask neither the host nor any pinning service.

const SITE = 'https://tracker.example'
const SALT = 'a'.repeat(64)
const dirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true })
})

/** The stamps of one partition's space, on the direct route and on each tunnel's: what every host and every integration is told when the partition is retired. */
const stampsOf = (name: string): string[] => ['direct', ...TUNNEL_KINDS].map((route) => partitionStoreKey(SALT, partitionOnRoute(route as 'direct', name)))

/** The record of generations, and the stamps the store tells of. */
function setup () {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-kept-files-')), 'verifier')
  dirs.push(dir)
  const partitions = new CodePartitions(dir, () => SALT)
  const keep = (principal: string): void => { partitions.noteKept(principal) }
  const told: string[] = []
  partitions.onRetired = (stamp) => { told.push(stamp) }
  return { partitions, keep, told, kept: { partitions: () => partitions } }
}

describe('what Delete forgets of a principal\'s files', () => {
  it('is the partition of every profile and the shared one, named anew as the principal\'s code names them, and every old name is told', async () => {
    const { keep, told, kept, partitions } = setup()
    keep(SITE)
    const named = [undefined, ...PROFILES].map((profile) => codePartition(SITE, 0, profile))
    expect(named).toEqual([`code:${SITE}`, `code:nym:${SITE}`, `code:socks5:${SITE}`, `code:integration:${SITE}`, `code:direct:${SITE}`])

    await createCodeFilesForgetter(kept)(SITE)

    for (const profile of [undefined, ...PROFILES] as Array<Profile | undefined>) expect(partitions.generationOf(SITE, profile), String(profile)).toBe(1)
    expect(new Set(told)).toEqual(new Set(named.flatMap(stampsOf)))
  })

  it('names the partition a site kept in a profile it no longer runs in anew too', async () => {
    const { keep, told, kept, partitions } = setup()
    keep(SITE)
    await createCodeFilesForgetter(kept)(SITE)
    expect(partitions.generationOf(SITE, 'socks5')).toBe(1)
    expect(told).toEqual(expect.arrayContaining(stampsOf(`code:socks5:${SITE}`)))
  })
})

describe('what removing a profile\'s separate storage forgets of a site\'s files', () => {
  it('is that profile\'s partition alone, named anew, and no other\'s', async () => {
    const { keep, told, kept, partitions } = setup()
    keep(SITE)

    await createOriginProfileForgetter(kept)(SITE, 'nym')

    expect(new Set(told)).toEqual(new Set(stampsOf(`code:nym:${SITE}`)))
    expect(partitions.generationOf(SITE, 'nym')).toBe(1)
    expect(partitions.generationOf(SITE)).toBe(0)
    for (const profile of PROFILES.filter((each) => each !== 'nym')) expect(partitions.generationOf(SITE, profile), profile).toBe(0)
  })
})

describe('what a forget asks of anything outside the browser', () => {
  it('is nothing: no network call is made, and no pinning service is asked, whatever the site kept', async () => {
    const { keep, kept } = setup()
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('a forget makes no network call'))
    keep(SITE)
    keep(`integration:${SITE}#feed`)
    await createCodeFilesForgetter(kept)(SITE)
    await createCodeFilesForgetter(kept)(`integration:${SITE}#feed`, { keepId: true })
    await createOriginProfileForgetter(kept)(SITE, 'nym')
    expect(fetched).not.toHaveBeenCalled()
  })
})

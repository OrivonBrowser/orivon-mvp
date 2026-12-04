import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { createCodeFilesForgetter } from '../../verifier/code-files-forget.js'
import { CodePartitions } from '../../verifier/code-partitions.js'
import { codePartition } from '../../verifier/verifier-requests.js'
import { removeIntegration } from '../remove-integration.js'
import type { RemoveDeps } from '../remove-integration.js'
import { ORIGIN, createRig, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'

// An integration with the store group keeps identifiers in the IPFS node under its own principal. Removing it lets go of them and
// names its partitions anew, so the same integration added again finds none of them and cannot recognise the person.

const dirs: string[] = []
const rigs: Rig[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  for (const made of rigs.splice(0)) made.dispose()
})

const SEARCH = `${ORIGIN}#search`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'search') ?? ''

/** The node as the host reaches it: what is pinned and what is cached, per partition name. */
function node () {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-remove-ipfs-'))
  dirs.push(dir)
  const parts = new CodePartitions(dir, () => 'a'.repeat(64))
  const pinned = new Map<string, Set<string>>()
  const cached = new Map<string, Set<string>>()
  const at = (map: Map<string, Set<string>>, principal: string, profile?: Profile): Set<string> => {
    const name = codePartition(principal, parts.generationOf(principal, profile), profile)
    const set = map.get(name) ?? new Set<string>()
    map.set(name, set)
    return set
  }
  const pins = vi.fn(async (principal: string, profile?: Profile): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [...at(pinned, principal, profile)].map((cid) => ({ cid })) }))
  const unpin = vi.fn(async (principal: string, profile: Profile | undefined, cid: string): Promise<HostReplies['ipfs-pin']> => at(pinned, principal, profile).delete(cid) ? { ok: true, pin: { cid } } : { ok: false, failure: 'not-found', reason: 'no such pin' })
  return {
    keep: (principal: string, cid: string, profile?: Profile) => { parts.noteKept(principal); at(pinned, principal, profile).add(cid); at(cached, principal, profile).add(cid) },
    listed: (principal: string, profile?: Profile) => [...at(pinned, principal, profile)],
    readable: (principal: string, cid: string, profile?: Profile) => at(cached, principal, profile).has(cid),
    forget: createCodeFilesForgetter({ partitions: () => parts, profiles: [undefined, ...PROFILES], pins, unpin })
  }
}

async function installedSearch (): Promise<Rig> {
  const made = createRig({ site: { integrations: [searchDeclaration({ uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }] })] } })
  rigs.push(made)
  expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
  return made
}

const depsOf = (made: Rig, forgetKept: RemoveDeps['forgetKept']): RemoveDeps =>
  ({ integrations: made.integrations, bundles: made.bundles, registry: made.registry, use: made.use, broker: made.broker, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const })

describe('an integration that kept files in the IPFS node, removed and added again', () => {
  it('finds none of its pins, and none of the blocks cached for it, in the shared partition or a profile\'s', async () => {
    const made = await installedSearch()
    const world = node()
    world.keep(PRINCIPAL, 'bafy-shared')
    world.keep(PRINCIPAL, 'bafy-nym', 'nym')
    expect(world.listed(PRINCIPAL)).toEqual(['bafy-shared'])

    expect(await removeIntegration(depsOf(made, world.forget), SEARCH)).toEqual({ ok: true, bundleReleased: true })
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')

    expect(world.listed(PRINCIPAL)).toEqual([])
    expect(world.listed(PRINCIPAL, 'nym')).toEqual([])
    expect(world.readable(PRINCIPAL, 'bafy-shared')).toBe(false)
    expect(world.readable(PRINCIPAL, 'bafy-nym', 'nym')).toBe(false)
  })

  it('leaves what the site itself kept, and what another integration kept', async () => {
    const made = await installedSearch()
    const world = node()
    const other = integrationPrincipal(ORIGIN, 'other') ?? ''
    world.keep(ORIGIN, 'bafy-site')
    world.keep(other, 'bafy-other')
    world.keep(PRINCIPAL, 'bafy-mine')
    await removeIntegration(depsOf(made, world.forget), SEARCH)
    expect(world.listed(ORIGIN)).toEqual(['bafy-site'])
    expect(world.listed(other)).toEqual(['bafy-other'])
    expect(world.listed(PRINCIPAL)).toEqual([])
  })
})

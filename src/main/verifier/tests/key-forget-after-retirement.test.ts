// What Delete does to the lasting addresses of a site once the Delete has retired the site's partitions, which ends the site's id and the scope the node
// keeps its addresses under with it: over the real requests, the real record of who made one and the real ids, against a node that keeps its addresses per scope.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { ForgetStats } from '../forgotten-stats.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { createKeyForget } from '../key-forget.js'
import { KeyedPrincipals } from '../keyed-principals.js'
import { ListeningGate } from '../listening-gate.js'
import { SITE_IDS_FILE, SiteIds } from '../site-ids.js'
import { codePartition, createVerifierRequests } from '../verifier-requests.js'

const SITE = 'https://garden.example'
const INTEGRATION = 'integration:https://garden.example#feed'
const EVERY_PROFILE: readonly (Profile | undefined)[] = [undefined, ...PROFILES]
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

type Reply = HostReplies['ipfs-publish']

function setup () {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-key-forget-retired-'))
  dirs.push(dir)
  const keyed = new KeyedPrincipals(join(dir, 'keyed'), () => {})
  const ids = new SiteIds(join(dir, 'ids'), () => 'salt', () => {})
  /** The labels of the keys the node holds, by the scope header of the request that made them. */
  const held = new Map<string, Set<string>>()
  const request = vi.fn(async (message: { keys: string, publish: { op: string, label?: string } }): Promise<Reply> => {
    const mine = held.get(message.keys) ?? new Set<string>()
    if (message.publish.op === 'name-forget') return { ok: true, published: { op: 'name-forget', count: 0 } }
    if (message.publish.op === 'keys') return { ok: true, published: { op: 'keys', keys: [...mine].map((label) => ({ label, name: `k51name-of-${label}`, cid: null, sequence: null, published: null })) } }
    if (message.publish.op === 'key-delete') {
      const label = message.publish.label ?? ''
      return mine.delete(label) ? { ok: true, published: { op: 'key-delete', label } } : { ok: false, failure: 'not-found', reason: 'no such key' }
    }
    throw new Error(`unexpected ${message.publish.op}`)
  })
  const gate = new ListeningGate(10_000)
  gate.starting()
  gate.listening()
  const siteIdGenerationOf = (principal: string, profile?: Profile): number => ids.generationOf(principal, profile)
  const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, siteIdGenerationOf, noteKept: () => {}, noteKeyed: (principal) => { keyed.note(principal) } })
  const stats = new ForgetStats(() => {})
  const keys = createKeyForget({ keyed: () => keyed, publish: requests.verifierIpfsPublishIn, generationOf: siteIdGenerationOf, stats, ready: () => true })
  /** The principal makes a key the way a page does: under the scope its id names now. */
  const make = (principal: string, label: string, profile?: Profile): void => {
    keyed.note(principal)
    const scope = codePartition(principal, siteIdGenerationOf(principal, profile), profile)
    held.set(scope, (held.get(scope) ?? new Set<string>()).add(label))
  }
  /** What a Delete's retirement does to the ids: the site's id ends in every profile. */
  const retire = (principal: string): void => { for (const profile of EVERY_PROFILE) ids.end(principal, profile) }
  const remaining = (): string[] => [...held.values()].flatMap((labels) => [...labels])
  return { keys, keyed, dir, make, retire, remaining, request }
}

describe('the lasting addresses of a site whose Delete has retired it', () => {
  it('deletes the ones the site made, made under the id the retirement ended: none is left in the node, in the shared scope or in a profile\'s', async () => {
    const { keys, make, retire, remaining } = setup()
    make(SITE, 'site')
    make(SITE, 'second')
    make(SITE, 'in-profile', PROFILES[0])
    make(SITE, 'in-another', PROFILES.at(-1))
    retire(SITE)
    await expect(keys.forget(SITE)).resolves.toBe('gone')
    expect(remaining()).toEqual([])
  })

  it('counts them as it deletes them, before the retirement and after it', async () => {
    const { keys, make, retire } = setup()
    make(SITE, 'site')
    make(SITE, 'in-profile', PROFILES[1])
    await expect(keys.count([SITE])).resolves.toBe(2)
    retire(SITE)
    await expect(keys.count([SITE])).resolves.toBe(2)
  })

  it('deletes the ones made under every id the site has had, a Delete that left them included', async () => {
    const { keys, make, retire, remaining } = setup()
    make(SITE, 'first')
    retire(SITE)
    make(SITE, 'second')
    make(SITE, 'second-in-profile', PROFILES[0])
    retire(SITE)
    make(SITE, 'third')
    await expect(keys.count([SITE])).resolves.toBe(4)
    await expect(keys.forget(SITE)).resolves.toBe('gone')
    expect(remaining()).toEqual([])
  })

  it('leaves the ones of an integration where they are, since no Delete ends the id of an integration, and deletes them when it is told to', async () => {
    const { keys, make, retire, remaining, request } = setup()
    make(SITE, 'site')
    make(INTEGRATION, 'feed')
    retire(SITE)
    await keys.forget(SITE)
    expect(remaining()).toEqual(['feed'])
    request.mockClear()
    await keys.forget(INTEGRATION)
    expect(remaining()).toEqual([])
    // One generation for each profile: the id of an integration is never ended.
    expect(request.mock.calls.filter(([message]) => message.publish.op === 'keys')).toHaveLength(EVERY_PROFILE.length)
  })

  it('is owed, and asks the node nothing, when the ids cannot be named: the file that holds them is not one it can use', async () => {
    const { keys, keyed, dir, request } = setup()
    mkdirSync(join(dir, 'ids'), { recursive: true })
    writeFileSync(join(dir, 'ids', SITE_IDS_FILE), '{not json')
    keyed.note(SITE)
    await expect(keys.forget(SITE)).resolves.toBe('not-reachable')
    expect(keyed.owes(SITE)).toBe(true)
    expect(request).not.toHaveBeenCalled()
  })
})

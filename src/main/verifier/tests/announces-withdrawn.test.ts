import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { CodePartitions } from '../code-partitions.js'
import { createCodeFilesForgetter } from '../code-files-forget.js'
import { ForgetStats } from '../forgotten-stats.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { ListeningGate } from '../listening-gate.js'
import { codePartition, createVerifierRequests } from '../verifier-requests.js'
import { createWithdrawal } from '../withdraw-announces.js'

// What Delete asks the node about a principal's announces: read off the partition names and operations the host receives, over the real requests and the
// real record of generations, as `verifier-subsystem.ts` builds them.

const SITE = 'https://garden.example'
const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SECRET_ROOT = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

interface Asked { readonly kind: string, readonly partition: string, readonly op?: string }

function setup (options: { announcing?: boolean, provided?: HostReplies['ipfs-publish'] | ((partition: string) => HostReplies['ipfs-publish']), unprovide?: (cid: string, partition: string) => HostReplies['ipfs-publish'] } = {}) {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-announces-')), 'verifier')
  dirs.push(dir)
  const partitions = new CodePartitions(dir, () => 'a'.repeat(64))
  const announced = new Map<string, Set<string>>()
  const pins = new Map<string, Set<string>>()
  const asked: Asked[] = []
  const log: string[] = []
  const request = vi.fn(async (message: { kind: string, partition: string, cid?: string, publish?: { op: string, cid?: string } }): Promise<unknown> => {
    asked.push({ kind: message.kind, partition: message.partition, ...(message.publish === undefined ? {} : { op: message.publish.op }) })
    if (message.kind === 'ipfs-pins') return { ok: true, pins: [...pins.get(message.partition) ?? []].map((cid) => ({ cid })) } satisfies HostReplies['ipfs-pins']
    if (message.kind === 'ipfs-pin') { pins.get(message.partition)?.delete(message.cid ?? ''); return { ok: true, pin: { cid: message.cid ?? '' } } satisfies HostReplies['ipfs-pin'] }
    if (message.publish?.op === 'provided') {
      const given = options.provided
      if (typeof given === 'function') return given(message.partition)
      return given ?? { ok: true, published: { op: 'provided', reachable: true, provided: [...announced.get(message.partition) ?? []].map((cid) => ({ cid, announced: 1 })) } }
    }
    if (message.publish?.op === 'unprovide') {
      const cid = message.publish.cid ?? ''
      if (options.unprovide !== undefined) return options.unprovide(cid, message.partition)
      const had = announced.get(message.partition)?.delete(cid) === true
      return had ? { ok: true, published: { op: 'unprovide', cid } } : { ok: false, failure: 'not-found', reason: 'not announced' }
    }
    throw new Error(`unexpected ${message.kind}`)
  })
  const gate = new ListeningGate(10_000)
  gate.starting()
  gate.listening()
  const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: (principal, profile) => partitions.generationOf(principal, profile), noteKept: (principal) => { partitions.noteKept(principal) } })
  const stats = new ForgetStats((line) => { log.push(line) })
  const changed = vi.fn()
  const withdraw = createWithdrawal({ partitions: () => partitions, announcing: () => options.announcing ?? true, publish: requests.verifierIpfsPublishIn, stats, changed })
  const keep = (principal: string, profile: Profile | undefined, ...cids: string[]): void => {
    partitions.noteKept(principal)
    pins.set(codePartition(principal, partitions.generationOf(principal, profile), profile), new Set(cids))
  }
  const announce = (principal: string, profile: Profile | undefined, ...cids: string[]): void => {
    partitions.noteAnnounced(principal)
    announced.set(codePartition(principal, partitions.generationOf(principal, profile), profile), new Set(cids))
  }
  const forget = createCodeFilesForgetter({ partitions: () => partitions, pins: requests.verifierIpfsPinsIn, unpin: requests.verifierIpfsUnpinIn, withdraw })
  return { partitions, announced, pins, asked, log, stats, changed, keep, announce, forget }
}

describe('what Delete does to the roots a principal announces', () => {
  it('withdraws each root in every partition it announces in, before it lets go of the pins under them', async () => {
    const { keep, announce, forget, announced, asked, changed, stats } = setup()
    keep(SITE, undefined, ROOT)
    announce(SITE, undefined, ROOT)
    keep(SITE, 'nym', 'bafy-other')
    announce(SITE, 'nym', 'bafy-other', 'bafy-second')
    await forget(SITE)
    expect(announced.get(`code:${SITE}`)?.size).toBe(0)
    expect(announced.get(`code:nym:${SITE}`)?.size).toBe(0)
    for (const profile of [undefined, 'nym'] as const) {
      const own = asked.filter((each) => each.partition === codePartition(SITE, 0, profile)).map((each) => each.op ?? each.kind)
      expect(own.indexOf('unprovide'), String(profile)).toBeLessThan(own.indexOf('ipfs-pin'))
    }
    expect(stats.reading()).toMatchObject({ unprovided: 3, 'unprovide-failed': 0 })
    expect(changed).toHaveBeenCalled()
  })

  it('asks the node nothing about announces for a principal that never announced one, so a Delete of an ordinary site never starts the publishing routes', async () => {
    const { keep, forget, asked } = setup()
    keep(SITE, undefined, ROOT)
    await forget(SITE)
    expect(asked.filter((each) => each.kind === 'ipfs-publish')).toEqual([])
  })

  it('asks the node nothing about announces while it announces nothing, which a switch or a missing relay does, and still lets go of the pins', async () => {
    const { keep, announce, forget, asked, pins } = setup({ announcing: false })
    keep(SITE, undefined, ROOT)
    announce(SITE, undefined, ROOT)
    await forget(SITE)
    expect(asked.filter((each) => each.kind === 'ipfs-publish')).toEqual([])
    expect(pins.get(`code:${SITE}`)?.size).toBe(0)
  })

  it('takes a root the node says it does not announce for withdrawn', async () => {
    const { keep, announce, forget, stats } = setup({ unprovide: () => ({ ok: false, failure: 'not-found', reason: 'not announced' }) })
    keep(SITE, undefined, ROOT)
    announce(SITE, undefined, ROOT)
    await expect(forget(SITE)).resolves.toBeUndefined()
    expect(stats.reading()).toMatchObject({ unprovided: 0, 'unprovide-failed': 0 })
  })

  it('says so when a root could not be withdrawn, and still lets go of the pins and names the partitions anew: a Delete that may leave an announce is not a success', async () => {
    const { keep, announce, forget, pins, partitions, stats } = setup({ unprovide: () => ({ ok: false, failure: 'limit', reason: 'busy' }) })
    keep(SITE, undefined, ROOT)
    announce(SITE, undefined, ROOT)
    await expect(forget(SITE)).rejects.toThrow('may still hold')
    expect(pins.get(`code:${SITE}`)?.size).toBe(0)
    expect(partitions.generationOf(SITE)).toBe(1)
    expect(partitions.hasAnnounced(SITE)).toBe(false)
    expect(stats.reading()).toMatchObject({ 'unprovide-failed': 1 })
  })

  it('ends the walk and says so when the node cannot be asked, without trying the pins it could not answer either, and names the partitions anew', async () => {
    const { keep, announce, forget, asked, partitions } = setup({ provided: { ok: false, failure: 'unavailable', reason: 'the node is off' } })
    keep(SITE, undefined, ROOT)
    announce(SITE, undefined, ROOT)
    keep(SITE, 'nym', ROOT)
    await expect(forget(SITE)).rejects.toThrow('the node is off')
    expect(asked.filter((each) => each.kind === 'ipfs-pins' || each.kind === 'ipfs-pin')).toEqual([])
    for (const profile of [undefined, ...PROFILES]) expect(partitions.generationOf(SITE, profile)).toBe(1)
  })

  it('says so when the node does not answer at all', async () => {
    const { keep, announce, forget } = setup({ provided: (): never => { throw new Error('the host went away') } })
    keep(SITE, undefined, ROOT)
    announce(SITE, undefined, ROOT)
    await expect(forget(SITE)).rejects.toThrow('the host went away')
  })

  it('counts and logs only fixed words: no content id, key, name or label of a node\'s answer reaches the stats or the log', async () => {
    const hostile = (partition: string): HostReplies['ipfs-publish'] => ({ ok: true, published: { op: 'provided', reachable: true, provided: [{ cid: SECRET_ROOT, announced: 5 }], label: 'my-private-blog', name: 'k51qzi5uqu5secretname', partition } as never })
    const { keep, announce, forget, log, stats } = setup({ provided: hostile, unprovide: (cid) => ({ ok: true, published: { op: 'unprovide', cid, label: 'my-private-blog' } as never }) })
    keep(SITE, undefined, ROOT)
    announce(SITE, undefined, ROOT)
    await forget(SITE)
    const seen = `${JSON.stringify(stats.reading())}\n${log.join('\n')}`
    for (const secret of [SECRET_ROOT, 'my-private-blog', 'k51qzi5uqu5secretname', SITE, 'garden', 'code:']) expect(seen).not.toContain(secret)
    expect(Object.values(stats.reading()).every((value) => Number.isSafeInteger(value))).toBe(true)
    expect(stats.reading().unprovided).toBeGreaterThan(0)
  })
})

describe('the withdrawal on its own', () => {
  it('returns nothing to remember when it has nothing to do', async () => {
    const { partitions, stats } = setup()
    const withdraw = createWithdrawal({ partitions: () => partitions, announcing: () => true, publish: async () => { throw new Error('never asked') }, stats })
    await expect(withdraw(SITE, undefined)).resolves.toBeUndefined()
  })
})

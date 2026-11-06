import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { createCodeFilesForgetter, createOriginProfileForgetter } from '../code-files-forget.js'
import { CodePartitions } from '../code-partitions.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { ListeningGate } from '../listening-gate.js'
import { codePartition, createVerifierRequests } from '../verifier-requests.js'

// What Delete and the removal of a profile's separate storage ask the IPFS node, read off the partition names the host receives: the
// forgetters are built here as `verifier-subsystem.ts` builds them, over the real requests and the real record of generations.

const SITE = 'https://tracker.example'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

/** A node holding the pins of each partition name it was asked to keep in, and the requests the host receives from the shell. */
function setup () {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-kept-files-')), 'verifier')
  dirs.push(dir)
  const partitions = new CodePartitions(dir, () => 'a'.repeat(64))
  const held = new Map<string, Set<string>>()
  const pinsIn = (name: string): Set<string> => held.get(name) ?? new Set()
  const keep = (principal: string, profile: Profile | undefined, ...cids: string[]): void => {
    partitions.noteKept(principal)
    held.set(codePartition(principal, partitions.generationOf(principal, profile), profile), new Set(cids))
  }
  const asked: string[] = []
  const request = vi.fn(async (message: { kind: string, partition: string, cid?: string }) => {
    asked.push(message.partition)
    if (message.kind === 'ipfs-pins') return { ok: true, pins: [...pinsIn(message.partition)].map((cid) => ({ cid })) } satisfies HostReplies['ipfs-pins']
    pinsIn(message.partition).delete(message.cid ?? '')
    return { ok: true, pin: { cid: message.cid ?? '' } } satisfies HostReplies['ipfs-pin']
  })
  const gate = new ListeningGate(10_000)
  gate.starting()
  gate.listening()
  const requests = createVerifierRequests({
    startHost: () => {},
    listeningGate: gate,
    supervisor: () => ({ request }) as unknown as HostSupervisor,
    choiceOf: () => ({}),
    profileOf: () => undefined,
    throughTunnel: () => false,
    generationOf: (principal, profile) => partitions.generationOf(principal, profile),
    noteKept: (principal) => { partitions.noteKept(principal) }
  })
  const kept = { partitions: () => partitions, pins: requests.verifierIpfsPinsIn, unpin: requests.verifierIpfsUnpinIn }
  return { partitions, keep, pinsIn, asked, kept }
}

describe('what Delete forgets of a principal\'s files in the IPFS node', () => {
  it('is the pins in the partition of every profile and the shared one, named as the principal\'s code names them', async () => {
    const { keep, pinsIn, asked, kept, partitions } = setup()
    keep(SITE, undefined, 'bafy-shared')
    for (const profile of PROFILES) keep(SITE, profile, `bafy-${profile}`)
    const named = [undefined, ...PROFILES].map((profile) => codePartition(SITE, 0, profile))
    expect(named).toEqual([`code:${SITE}`, `code:nym:${SITE}`, `code:socks5:${SITE}`, `code:integration:${SITE}`, `code:direct:${SITE}`])

    await createCodeFilesForgetter(kept)(SITE)

    expect(new Set(asked)).toEqual(new Set(named))
    for (const name of named) expect(pinsIn(name).size, name).toBe(0)
    for (const profile of [undefined, ...PROFILES]) expect(partitions.generationOf(SITE, profile), String(profile)).toBe(1)
  })

  it('lets go of the pins a site kept in a profile it no longer runs in', async () => {
    const { keep, pinsIn, kept } = setup()
    keep(SITE, 'socks5', 'bafy-old')
    await createCodeFilesForgetter(kept)(SITE)
    expect(pinsIn(`code:socks5:${SITE}`).size).toBe(0)
  })
})

describe('what removing a profile\'s separate storage forgets of a site\'s files in the IPFS node', () => {
  it('is the pins in that profile\'s partition alone, and it names that partition anew', async () => {
    const { keep, pinsIn, asked, kept, partitions } = setup()
    keep(SITE, undefined, 'bafy-shared')
    for (const profile of PROFILES) keep(SITE, profile, `bafy-${profile}`)

    await createOriginProfileForgetter(kept)(SITE, 'nym')

    expect(new Set(asked)).toEqual(new Set([`code:nym:${SITE}`]))
    expect(pinsIn(`code:nym:${SITE}`).size).toBe(0)
    expect([...pinsIn(`code:${SITE}`)]).toEqual(['bafy-shared'])
    expect([...pinsIn(`code:socks5:${SITE}`)]).toEqual(['bafy-socks5'])
    expect([...pinsIn(`code:direct:${SITE}`)]).toEqual(['bafy-direct'])
    expect(partitions.generationOf(SITE, 'nym')).toBe(1)
    expect(partitions.generationOf(SITE)).toBe(0)
  })
})

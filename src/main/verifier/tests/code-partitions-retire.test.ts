import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { createForgetSender } from '../../integration-host/forget-sender.js'
import { createCodeFilesForgetter, createOriginProfileForgetter, createProfileFilesForgetter } from '../code-files-forget.js'
import { partitionOnRoute, partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import { CodePartitions, EVERY_PARTITION, codePartition } from '../code-partitions.js'
import { TUNNEL_KINDS } from '../../route/route-state.js'

const SITE = 'https://tracker.example'
const INTEGRATION = 'integration:https://tracker.example#feed'
const dirs: string[] = []

function fresh (): { dir: string, parts: CodePartitions } {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-code-partitions-')), 'verifier')
  dirs.push(dir)
  return { dir, parts: new CodePartitions(dir, () => 'a'.repeat(64)) }
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true })
})

describe('what Delete and the removal of a profile\'s storage retire', () => {
  const idle = async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [] })
  const unpin = async (): Promise<HostReplies['ipfs-pin']> => ({ ok: true, pin: { cid: 'x' } })

  it('is one profile\'s partition alone when one profile\'s storage is removed', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    await createProfileFilesForgetter({ partitions: () => parts, pins: idle, unpin })(SITE, 'socks5')
    expect(parts.generationOf(SITE, 'socks5')).toBe(1)
    expect(parts.generationOf(SITE)).toBe(0)
    expect(parts.generationOf(SITE, 'nym')).toBe(0)
  })

  it('names every partition of a principal anew and tells the stamps when told to keep the site\'s id, and reaches the hook that ends an id for none; told nothing, it reaches it for each', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const ended: string[] = []
    const told: string[] = []
    parts.onRetire = (principal) => { ended.push(principal) }
    parts.onRetired = (stamp) => { told.push(stamp) }
    const forget = createCodeFilesForgetter({ partitions: () => parts, pins: idle, unpin })
    await forget(SITE, { keepId: true })
    for (const profile of EVERY_PARTITION) expect(parts.generationOf(SITE, profile)).toBe(1)
    expect(told.length).toBe(EVERY_PARTITION.length * (1 + TUNNEL_KINDS.length))
    expect(ended).toEqual([])
    await forget(SITE)
    for (const profile of EVERY_PARTITION) expect(parts.generationOf(SITE, profile)).toBe(2)
    expect(ended).toEqual(EVERY_PARTITION.map(() => SITE))
  })

  it('reaches an integration that only read Swarm content when the site is deleted, asking the node for no pin', async () => {
    const { parts } = fresh()
    parts.noteRead(INTEGRATION)
    parts.noteRead('integration:https://other.example#feed')
    expect(parts.principalsOf(SITE)).toEqual([SITE, INTEGRATION])
    expect(parts.hasKept(INTEGRATION)).toBe(false)
    const pins = vi.fn(idle)
    const forget = createCodeFilesForgetter({ partitions: () => parts, pins, unpin })
    for (const principal of parts.principalsOf(SITE)) await forget(principal)
    expect(pins).not.toHaveBeenCalled()
    expect(parts.generationOf(INTEGRATION)).toBe(1)
    expect(parts.principalsOf(SITE)).toEqual([SITE])
  })

  it('reaches a Swarm-only reader in one profile when that profile\'s storage is removed, asking the node for no pin', async () => {
    const { parts } = fresh()
    parts.noteRead(INTEGRATION)
    const pins = vi.fn(idle)
    await createOriginProfileForgetter({ partitions: () => parts, pins, unpin })(SITE, 'socks5')
    expect(pins).not.toHaveBeenCalled()
    expect(parts.generationOf(INTEGRATION, 'socks5')).toBe(1)
    expect(parts.generationOf(INTEGRATION)).toBe(0)
  })
})

describe('a site that only read through an integration, when its separate storage is removed', () => {
  const idle = async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [] })
  const READER = 'integration:orivon.reader' as Principal

  it('has its stamp retired and told to each integration handed it, though nothing was recorded of it and the node is asked for no pin', async () => {
    const { parts } = fresh()
    const sender = createForgetSender()
    parts.onRetired = (stamp) => { sender.retired([stamp]) }
    // Handed in a call that only read: the browser wrote nothing down of the site (neither a keep nor a read).
    const stamp = partitionStoreKey('a'.repeat(64), partitionOnRoute('direct', codePartition(SITE, 0, 'socks5')))
    sender.handed(READER, stamp)
    const told: string[][] = []
    sender.attach(READER, (spaces) => { told.push([...spaces]); return true })
    expect(parts.hasKept(SITE)).toBe(false)
    expect(parts.hasRead(SITE)).toBe(false)
    const pins = vi.fn(idle)
    await createOriginProfileForgetter({ partitions: () => parts, pins, unpin: async () => ({ ok: true, pin: { cid: 'x' } }) })(SITE, 'socks5')
    expect(pins).not.toHaveBeenCalled()
    expect(told).toEqual([[stamp]])
    expect(parts.generationOf(SITE, 'socks5')).toBe(1)
    expect(parts.generationOf(SITE)).toBe(0)
  })
})

describe('the stamps a retirement tells of', () => {
  it('are the retired space\'s on the direct route and on each tunnel\'s, so a host on any route hears it', () => {
    const { parts } = fresh()
    const told: string[] = []
    parts.onRetired = (stamp) => { told.push(stamp) }
    parts.noteKept(SITE)
    parts.retire(SITE)
    const salt = 'a'.repeat(64)
    const named = codePartition(SITE, 0)
    expect(told).toEqual(['direct', ...TUNNEL_KINDS].map((route) => partitionStoreKey(salt, partitionOnRoute(route as 'direct', named))))
    expect(new Set(told).size).toBe(1 + TUNNEL_KINDS.length)
  })
})

// A mount that keeps nothing (no partition) still counts against the share of mounts of the principal that asked for it, so a principal that reads references nobody serves holds one place and no more.

import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import { DEFAULT_LOAD_ORDER } from '../../../resolution/load-order.js'
import { MAX_MOUNTS_PER_PRINCIPAL, Sites } from '../sites.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const EVIL = 'code:evil.example'
const VICTIM = 'code:victim.example'
const record: NameRecord = { type: 'contenthash', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { kind: 'ipfs', cid: CID }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

/** Names starting `dead` are never answered until the mount's deadline aborts them; the others answer after `delayMs`. `peak` is the most names starting `evil` proved at once. */
function world (delayMs = 10) {
  const state = { running: 0, peak: 0 }
  const resolver: NameResolver = {
    id: 'stub',
    namespaces: ['.eth'],
    resolve: async (name, signal) => {
      if (name.startsWith('dead')) await new Promise<never>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }, { once: true }) })
      const counted = name.startsWith('evil')
      if (counted) { state.running++; state.peak = Math.max(state.peak, state.running) }
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      if (counted) state.running--
      return [record]
    }
  }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [{ row: 'ipfs-node', gatherer }] })])
  return { sites: new Sites(registry, Date.now, 400, () => {}, () => false, () => false, DEFAULT_LOAD_ORDER, MAX_MOUNTS_PER_PRINCIPAL), state }
}

const unkept = async (sites: Sites, name: string, share?: string) => await sites.get(name, undefined, false, false, undefined, undefined, undefined, share)

describe('Sites, a mount that keeps nothing and names the principal it is for', () => {
  it('takes its turn in that principal\'s share, as a kept mount does, and keeps nothing', async () => {
    const { sites, state } = world()
    const names = Array.from({ length: 6 }, (_, i) => `evil${String(i)}.eth`)
    await Promise.all(names.map(async (name) => await unkept(sites, name, EVIL)))
    expect(state.peak).toBe(MAX_MOUNTS_PER_PRINCIPAL)
    for (const name of names) expect(await sites.current(name, EVIL)).toBeUndefined()
    expect((sites as unknown as { turns: Map<string, unknown> }).turns.size).toBe(0)
  })

  it('shares the one place with that principal\'s kept mounts', async () => {
    const { sites, state } = world()
    await Promise.all([
      sites.get('evil0.eth', EVIL),
      unkept(sites, 'evil1.eth', EVIL),
      sites.get('evil2.eth', EVIL),
      unkept(sites, 'evil3.eth', EVIL)
    ])
    expect(state.peak).toBe(MAX_MOUNTS_PER_PRINCIPAL)
  })

  it('does not queue another principal\'s read behind one whose references nobody serves', async () => {
    const { sites } = world()
    const hostile = Array.from({ length: 16 }, async (_, i) => await unkept(sites, `dead${String(i)}.eth`, EVIL).catch((error: unknown) => error))
    const began = Date.now()
    await expect(unkept(sites, 'good.eth', VICTIM)).resolves.toBeDefined()
    expect(Date.now() - began).toBeLessThan(300)
    expect((await Promise.all(hostile)).every((outcome) => outcome instanceof ResolutionError)).toBe(true)
  })
})

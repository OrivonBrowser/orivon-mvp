// A table with a resolver and a source that answer after a set time, and a memory of proved names that two tables can share.

import type { NameRecord } from '../../../resolution/records.js'
import { ResolutionError } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import type { LoadRow } from '../../../resolution/load-order.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { DEFAULT_WITH_IPFS } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'
import { ProvedNames } from '../early-walk.js'
import type { ProvedName } from '../../protocol.js'
import type { Sites } from '../sites.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'

export const P = 'https://top.example'
export const CID_A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
export const CID_B = 'bafybeihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'

export const recordOf = (cid: string, block = 1): NameRecord => ({ type: 'contenthash', pointer: ipfsContent(cid), provenance: { via: 'integration', provider: 'Names', proven: true, block } })

export interface World {
  /** What the name's proof says, and how long it takes. */
  proof: { records: NameRecord[], ms: number, fails: boolean }
  readonly mounts: Array<{ readonly cid: string, readonly signal: AbortSignal }>
  sourceMs: number
  /** Whether the source fails the mounts it is asked for now. */
  sourceFails: boolean
  /** Told to the host of each change, as main is. */
  readonly told: Array<[string, ProvedName | null]>
  readonly proved: ProvedNames
}

const after = async (ms: number, signal?: AbortSignal): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new ResolutionError('unavailable', 'aborted')) }, { once: true })
  })
}

export function world (): World {
  const told: World['told'] = []
  return { proof: { records: [recordOf(CID_A)], ms: 0, fails: false }, mounts: [], sourceMs: 0, sourceFails: false, told, proved: new ProvedNames(undefined, (host, kept) => { told.push([host, kept]) }) }
}

/** A table over `w`, whose order is `order`, as a host's table of websites is. */
export function table (w: World, order: readonly LoadRow[] = DEFAULT_WITH_IPFS): Sites {
  const resolver: NameResolver = {
    id: 'stub',
    namespaces: ['.eth'],
    resolve: async () => {
      await after(w.proof.ms)
      if (w.proof.fails) throw new ResolutionError('unavailable', 'the proof failed')
      return w.proof.records
    }
  }
  const gatherer: DataGatherer = {
    id: 'stub',
    supports: () => true,
    mount: async (_name, records, signal) => {
      const pointer = records[0]?.pointer as { identity: string }
      const cid = pointer.identity.replace(/^cid:/, '')
      w.mounts.push({ cid, signal: signal as AbortSignal })
      await after(w.sourceMs, signal)
      if (w.sourceFails) throw new ResolutionError('unavailable', 'the source failed')
      const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${cid}` }, pointers: [{ step: 'contenthash', name: 'a.eth', pointer: records[0]!.pointer, provenance: records[0]!.provenance }], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }
      return site
    }
  }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
  return sitesOf(registry, Date.now, undefined, undefined, undefined, undefined, order, undefined, () => {}, undefined, undefined, undefined, undefined, async () => false, w.proved)
}

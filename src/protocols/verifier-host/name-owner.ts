// Who controls a name, for the shell's record of a site's publisher (`name-owner`): the account ENSv1's registry names (the owner the
// NameWrapper holds for a wrapped name) or, for a name ENSv1 holds no owner of, the one the ENSv2 registries name, and the IPNS key the
// contenthash names, both read through the light client at blocks it has verified. The answer is the account and the key, never an
// Ethereum call a caller chooses.

import { MAX_ADDRESS_NAME } from '../address.js'
import { readNameOwner } from '../ens/owner.js'
import type { EthNetSelection } from '../resolution/eth-net-selection.js'
import type { ProtocolRegistry } from '../registry.js'
import { ResolutionError } from '../resolution/records.js'
import { sourceOf } from './name-records.js'
import { MAX_ANSWERED_BY, MAX_IPNS_KEY, clipMessage } from './protocol.js'
import type { CodeReply, HostRequest, NameOwnerAnswer } from './protocol.js'

type NameOwnerRequest = Extract<HostRequest, { kind: 'name-owner' }>

export interface NameOwnerSources {
  /** The Ethereum nodes that may answer, in the person's order. */
  readonly ethNet: EthNetSelection
  readonly registry: Pick<ProtocolRegistry, 'addresses' | 'resolve'>
  /** Test builds only: who a fixture name is controlled by, answered as proven. Undefined for a name that is no fixture. */
  readonly fixture?: (name: string) => { readonly owner: string, readonly ipnsKey: string | null } | undefined
}

const refuse = (reason: string): CodeReply<never> => ({ ok: false, failure: 'refused', reason })

function failed (error: unknown): CodeReply<never> {
  const reason = clipMessage(error instanceof Error ? error.message : String(error))
  if (error instanceof ResolutionError) {
    if (error.failure === 'invalid-name') return { ok: false, failure: 'refused', reason }
    if (error.failure === 'unverifiable') return { ok: false, failure: 'unverifiable', reason }
    if (error.failure === 'not-found') return { ok: false, failure: 'not-found', reason }
  }
  return { ok: false, failure: 'unavailable', reason }
}

/** The IPNS key a name's records name through the contenthash, with where it was read; undefined when the contenthash names none. */
async function keyOf (name: string, registry: NameOwnerSources['registry'], cancelled: AbortSignal | undefined): Promise<{ readonly key: string | null, readonly proven: boolean, readonly block: number | undefined }> {
  try {
    const resolved = await registry.resolve(name, cancelled)
    const record = resolved.records.find((candidate) => candidate.type === 'contenthash')
    if (record === undefined) return { key: null, proven: true, block: undefined }
    const source = sourceOf(record.provenance)
    const key = record.pointer.kind === 'ipns-key' && record.pointer.key.length <= MAX_IPNS_KEY ? record.pointer.key : null
    return { key, proven: source.proven, block: source.block }
  } catch (error) {
    // A name with no record has no key; that it has none is the registry's word, and the owner read alone vouches for the answer.
    if (error instanceof ResolutionError && error.failure === 'not-found') return { key: null, proven: true, block: undefined }
    throw error
  }
}

/**
 * Reads who controls `request.name`. Only a `.eth` name is accepted. The answer is proven when the owner and the key both were; a
 * name nobody owns is `not-found`, which is no owner and not an empty one.
 */
export async function nameOwner (request: NameOwnerRequest, sources: NameOwnerSources, cancelled?: AbortSignal): Promise<CodeReply<NameOwnerAnswer>> {
  const served = request.name.length > MAX_ADDRESS_NAME ? undefined : sources.registry.addresses.servedName(request.name)
  if (served === undefined || served.namespace !== '.eth') return refuse('that is not a name this build reads an owner for')
  const fixture = sources.fixture?.(request.name)
  if (fixture !== undefined) return { ok: true, owner: fixture.owner, wrapped: false, registry: 'v1', entry: request.name, ipnsKey: fixture.ipnsKey, provenance: { by: 'fixture', proven: true } }
  try {
    const owner = await readNameOwner(request.name, sources.ethNet, cancelled)
    const key = await keyOf(request.name, sources.registry, cancelled)
    const blocks = [owner.block, key.block].filter((block): block is number => block !== undefined)
    return {
      ok: true,
      owner: owner.owner,
      wrapped: owner.wrapped,
      registry: owner.registry,
      entry: owner.entry,
      ipnsKey: key.key,
      provenance: { by: owner.answeredBy.provider.slice(0, MAX_ANSWERED_BY), proven: owner.answeredBy.proven && key.proven, ...(blocks.length === 0 ? {} : { block: Math.min(...blocks) }) }
    }
  } catch (error) {
    return failed(error)
  }
}

// The names a site hands the browser to put and keep (`IPFS_0_3`'s `namePut`, `nameKept` and `nameUnkeep`), the keys it made, and where its node can be dialled. Each asks nothing of the
// person: the record is the key holder's own and the browser never signs, so the only gate is the switch for announcing, and the host checks the record against the key of the name. What is
// kept is the host's one book (`protocols/verifier-host/kept-names.ts`); this decides what the caller is told and what the report counts.

import { MAX_KEYS } from '../../protocols/verifier-host/keep-protocol.js'
import type { IpfsKept, IpfsKey, IpfsPageOp, IpfsProvided, IpfsPublished } from '../../protocols/verifier-host/keep-protocol.js'
import { PAUSED_WORDS } from '../../protocols/verifier-host/keep-words.js'
import type { NodeReach } from '../../protocols/ipfs-node/reach.js'
import { MAX_RECORD_BYTES, putNameOf } from '../../protocols/ipfs/put-name.js'
import { failedWith, outcomeOf, refused, stop } from './stops.js'
import type { AnnounceStats } from './stats.js'

/** What a caller is told of a put: the standard's fields, each left out when the node or the host did not say it. */
export interface PutResult {
  readonly verdict: 'ok' | 'stale'
  readonly sequence?: number
  readonly validUntil?: number
  readonly checked?: 'network' | 'local'
  readonly put?: 'done' | 'pending'
  readonly peers?: number
  readonly highest?: number
}

/** A key as the caller is told of it: what the node has not said is left out, never null. */
export interface KeyListed {
  readonly label: string
  readonly name: string
  readonly cid?: string
  readonly sequence?: number
  readonly published?: number
}

/** The node's own peer id and where it can be dialled: public and relay addresses, none while the caller announces nothing or the node is not reached. */
export interface PeerAddresses {
  readonly peer: string
  readonly addresses: readonly string[]
}

interface Call {
  readonly caller: string
  readonly origin: string | undefined
  readonly sender: number | undefined
  readonly ms: number
  readonly signal: AbortSignal
}

export interface NameKeepingDeps {
  readonly ofNode: (call: Call, publish: IpfsPageOp) => Promise<IpfsPublished>
  /** What the node announces for the caller now and whether peers can reach it, or `idle` for a node that runs without having been started to publish. */
  readonly providedOrIdle: (call: Call) => Promise<({ readonly provided: readonly IpfsProvided[] } & NodeReach) | 'idle'>
  /** Whether the person keeps published sites announced: off, none of these answers. */
  readonly announcing: () => boolean
  /** Told after a call that changed what the node keeps, so the one that holds the node can look again. */
  readonly changed: () => void
  readonly stats: AnnounceStats
}

export interface NameKeeping {
  namePut: (call: Call, name: string, record: Uint8Array, every?: number) => Promise<PutResult>
  nameKept: (call: Call) => Promise<readonly IpfsKept[]>
  nameUnkeep: (call: Call, name: string) => Promise<boolean>
  keys: (call: Call) => Promise<readonly KeyListed[]>
  peerAddresses: (call: Call) => Promise<PeerAddresses>
}

export function createNameKeeping (deps: NameKeepingDeps): NameKeeping {
  const { stats } = deps
  const switchedOn = (): void => {
    if (!deps.announcing()) stop('paused', 'unavailable', PAUSED_WORDS)
  }

  /** What the caller announces, or undefined for a node that announces nothing: a node that has not been given the person's first yes runs without the routes of an announce, which is no failure of the call. */
  async function announcedBy (call: Call): Promise<({ readonly provided: readonly IpfsProvided[] } & NodeReach) | undefined> {
    const found = await deps.providedOrIdle(call)
    return found === 'idle' ? undefined : found
  }

  return {
    async namePut (call, rawName, record, every) {
      try {
        switchedOn()
        const name = putNameOf(rawName) ?? refused()
        if (!(record instanceof Uint8Array) || record.length === 0 || record.length > MAX_RECORD_BYTES) return refused()
        const answer = await deps.ofNode(call, { op: 'name-put', name, record, ...(every !== undefined && { every }) })
        if (answer.op !== 'name-put') return failedWith('unavailable')
        if (answer.verdict === 'stale') {
          stats.put('stale')
          return { verdict: 'stale', ...(answer.highest !== undefined && { highest: answer.highest }) }
        }
        stats.put(answer.put)
        if (every !== undefined) deps.changed()
        return { verdict: 'ok', ...(answer.sequence !== undefined && { sequence: answer.sequence }), validUntil: answer.validUntil, checked: answer.checked, put: answer.put, ...(answer.peers !== undefined && { peers: answer.peers }) }
      } catch (error) {
        stats.put(outcomeOf(error))
        throw error
      }
    },

    async nameKept (call) {
      try {
        switchedOn()
        const answer = await deps.ofNode(call, { op: 'name-kept' })
        if (answer.op !== 'name-kept') return failedWith('unavailable')
        stats.listed('listed')
        return answer.kept
      } catch (error) {
        stats.listed(outcomeOf(error))
        throw error
      }
    },

    async nameUnkeep (call, rawName) {
      try {
        switchedOn()
        const name = putNameOf(rawName) ?? refused()
        const answer = await deps.ofNode(call, { op: 'name-unkeep', name })
        if (answer.op !== 'name-unkeep') return failedWith('unavailable')
        stats.put(answer.kept ? 'unkept' : 'not-kept')
        if (answer.kept) deps.changed()
        return answer.kept
      } catch (error) {
        stats.put(outcomeOf(error))
        throw error
      }
    },

    async keys (call) {
      try {
        switchedOn()
        const answer = await deps.ofNode(call, { op: 'keys' })
        if (answer.op !== 'keys') return failedWith('unavailable')
        stats.listed('listed')
        return answer.keys.slice(0, MAX_KEYS).map((key: IpfsKey): KeyListed => ({
          label: key.label,
          name: key.name,
          ...(key.cid !== null && { cid: key.cid }),
          ...(key.sequence !== null && { sequence: key.sequence }),
          ...(key.published !== null && { published: key.published })
        }))
      } catch (error) {
        stats.listed(outcomeOf(error))
        throw error
      }
    },

    async peerAddresses (call) {
      try {
        switchedOn()
        // The peer id is one every site would read and the address is this computer's: a site learns them only once it announces a folder, which already hands both to every peer that asks who provides it.
        const announced = await announcedBy(call)
        if (announced === undefined || announced.provided.length === 0 || !announced.reachable) {
          stats.listed('listed')
          return { peer: '', addresses: [] }
        }
        const answer = await deps.ofNode(call, { op: 'peer-addresses' })
        if (answer.op !== 'peer-addresses') return failedWith('unavailable')
        stats.listed('listed')
        return { peer: answer.peer, addresses: answer.addresses }
      } catch (error) {
        stats.listed(outcomeOf(error))
        throw error
      }
    }
  }
}

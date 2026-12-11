// What the rows of the IPFS, Swarm and EthFS packages answer when asked for the one spelling of an address (`PROTOCOL_0_1` `canonical`), standing for `verifierCanonical` in the specs of a reader that asks it,
// with a record of what was asked. Each row spells the way its own package does, and refuses (undefined) what it does not take.
import { canonicalKey } from '../../../protocols/ipfs/names.js'
import { parseReference, referenceCid } from '../../../protocols/swarm/reference.js'
import { canonicalContentId } from '../../../standards/content-id.js'
import type { SpellAddress } from '../scheme-content.js'

export interface Asked { readonly scheme: string, readonly name: string, readonly partition: string }

export interface Spelling {
  readonly spell: SpellAddress
  /** Every call, in order. */
  readonly asked: Asked[]
}

const SPELLERS: Readonly<Record<string, (name: string) => string | undefined>> = {
  ipfs: (name) => canonicalContentId(name),
  ipns: (name) => canonicalKey(name),
  bzz: (name) => {
    const reference = parseReference(name)
    return reference === undefined ? undefined : referenceCid(reference)
  },
  eth: (name) => /^0x[0-9a-fA-F]{40}$/.test(name) ? name.toLowerCase() : undefined
}

/** A spelling that answers as the packages' rows do, for the schemes `ipfs`, `ipns`, `bzz` and `eth`, and refuses any other. */
export function spellingOfThePackages (): Spelling {
  const asked: Asked[] = []
  return {
    asked,
    spell: async (scheme, name, partition) => {
      asked.push({ scheme, name, partition })
      return SPELLERS[scheme]?.(name)
    }
  }
}

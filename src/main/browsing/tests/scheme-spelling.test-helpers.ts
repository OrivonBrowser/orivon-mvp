// What the rows of the IPFS, Swarm and EthFS packages answer when asked for the one spelling of an address (`PROTOCOL_0_1` `canonical`), standing for `verifierCanonical` in the specs of a reader that asks it,
// with a record of what was asked. Each row spells the way its own package does, and refuses (undefined) what it does not take. The one place the readers do not follow a row is the fast path of
// `scheme-content.ts`, which takes a libp2p key written as a CID for content and asks nobody, where the IPFS row spells it as the key (the unit of `scheme-content.test.ts` names the divergence).
import { CID } from 'multiformats/cid'
import { canonicalKey } from '../../../packages/ipfs/library/names.js'
import { parseReference, referenceCid } from '../../../packages/swarm/library/reference.js'
import { canonicalContentId } from '../../../standards/content-id.js'
import type { SpellAddress } from '../scheme-content.js'

export interface Asked { readonly scheme: string, readonly name: string, readonly partition: string }

export interface Spelling {
  readonly spell: SpellAddress
  /** Every call, in order. */
  readonly asked: Asked[]
}

/** The codec of a libp2p key: a key written as a CID, which the IPFS row spells as the IPNS key it is (`asKey` in its `canonical`) and not as content. */
const LIBP2P_KEY_CODEC = 0x72
const isKeyAsCid = (name: string): boolean => {
  try { return CID.parse(name).code === LIBP2P_KEY_CODEC } catch { return false }
}

const SPELLERS: Readonly<Record<string, (name: string) => string | undefined>> = {
  ipfs: (name) => isKeyAsCid(name) ? canonicalKey(name) : canonicalContentId(name),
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

/**
 * What the verifier reads for the host of a typed address that stands at its own content (`<label>.<scheme>.orivon`, a content id the reader checked): the content id the label spells, and nothing for any other host.
 * Standing for `verifierNameContentCid` in the specs of a reader that asks what an address names now.
 */
export function ownContentOfAddressHost (host: string): string | undefined {
  const labels = host.split('.')
  return labels.length === 3 && labels[2] === 'orivon' ? canonicalContentId(labels[0] ?? '') : undefined
}

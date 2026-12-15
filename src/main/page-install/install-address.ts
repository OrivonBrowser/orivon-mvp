// The address a page names a bundle by, read once in main. Only an immutable address counts: the content identifier of an address an integration serves for its own scheme, which a name or a key
// cannot stand for, so the files that are shown are the files that are added. The origin it is served at is the one the loader reads the manifest from, exactly as for a site the person typed.
import { SCHEME } from '../../protocols/protocol.js'
import { contentOfAddress } from '../browsing/scheme-content.js'
import type { SpellAddress } from '../browsing/scheme-content.js'

/** A scheme and a name of letters and digits only: a path, a query, a dot or a key's punctuation is no name an install may pin. */
const ADDRESS = /^([a-z][a-z0-9]{0,30}):\/\/([A-Za-z0-9]{1,128})$/
const SHA256 = /^sha256:[0-9a-f]{64}$/

/** What an address names: the origin it is served at, and the content identifier it is the address of. */
export interface ContentName {
  readonly origin: string
  /** The identifier of the root the address names itself, in the one spelling its integration gives (a reference an integration names content by reads as the content identifier it stands for), never one a name, a key or a feed leads to. */
  readonly cid: string
}

/**
 * What `address` names for the page at `partition`, or undefined when it is not `<scheme>://<name>` of a scheme an integration serves whose addresses name a content identifier outright, spelled as that
 * integration spells it (a path, a name, a key and any other scheme included). The integration is asked only for a name that is no content identifier's own spelling, and an address it does not
 * answer names nothing. An address of another kind of identity (a file of a chain, say) is none an install may pin.
 */
export async function contentName (address: string, partition: string, spell: SpellAddress): Promise<ContentName | undefined> {
  const match = ADDRESS.exec(address)
  const [scheme, name] = [match?.[1], match?.[2]]
  if (scheme === undefined || name === undefined || !SCHEME.test(scheme)) return undefined
  const content = await contentOfAddress(scheme, name, partition, spell)
  return content?.kind === 'cid' ? { origin: content.origin, cid: content.name } : undefined
}

/** Whether `text` is a bundle hash as the install computes it: `sha256:` and 64 lower-case hex digits. */
export const isBundleHash = (text: string): boolean => SHA256.test(text)

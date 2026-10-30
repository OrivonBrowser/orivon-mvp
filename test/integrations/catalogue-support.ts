// What the catalogue specs share: a feed served by content identifier from the fixture gateway, and the identifier it will have,
// known before the gateway starts because the site that offers the catalogue has to name it.
import { CID } from 'multiformats/cid'
import * as raw from 'multiformats/codecs/raw'
import { sha256 } from 'multiformats/hashes/sha2'

/** The identifier the fixture gateway gives a site that is one small file: a raw leaf of its bytes. */
export async function feedCid (text: string): Promise<string> {
  return CID.createV1(raw.code, await sha256.digest(new TextEncoder().encode(text))).toString()
}

export interface FixtureEntry {
  readonly address: string
  readonly name: string
  readonly summary?: string
  readonly provides?: { readonly codes?: readonly string[], readonly recordTypes?: readonly string[], readonly types?: readonly string[] }
  readonly [extra: string]: unknown
}

/** A feed in the format, as the text the gateway serves. */
export function feedText (name: string, entries: readonly FixtureEntry[]): string {
  return JSON.stringify({ format: 'orivon-catalogue/1', name, entries })
}

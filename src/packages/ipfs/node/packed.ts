// The node's files as its package carries them: the jco output served from the page's own origin, each file checked against the pin of the build before it is
// used. The same pins a node in a utility process checks (`resources/ipfs-node/ipfs-node.json`), read here as WebCrypto and `fetch` allow.

import type { ReadChecked } from '../../../protocols/local-node/component-source.js'
import type { PinnedFile } from '../../../protocols/local-node/protocol.js'

/** A file whose bytes are not the ones the build pins, or that the build does not pin at all. */
export class PackedMismatch extends Error {}

const PINNED_NAME = /^[\w.-]+$/

const hex = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')

export interface PackedSource {
  /** The bytes the page's origin serves for `name`. */
  readonly fetchFile: (name: string) => Promise<Uint8Array>
  /** SHA-256 as lower-case hexadecimal. */
  readonly sha256: (bytes: Uint8Array) => Promise<string>
}

/** The source in a page: the files at the origin's root, hashed by WebCrypto. */
export const PAGE_SOURCE: PackedSource = {
  fetchFile: async (name) => {
    const response = await fetch(`/${name}`)
    if (!response.ok) throw new PackedMismatch(`${name} is not served: ${String(response.status)}`)
    return new Uint8Array(await response.arrayBuffer())
  },
  sha256: async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes as unknown as Uint8Array<ArrayBuffer>))
}

/** Reads the pinned file `file`, once, and hands back exactly the bytes that were hashed: a name that is not pinned, or bytes that differ from the pin, are refused. */
export function packedReader (pins: readonly PinnedFile[], source: PackedSource = PAGE_SOURCE, spent: (step: 'read' | 'hashed', from: number, to: number) => void = () => {}): ReadChecked {
  return async (file) => {
    const pin = PINNED_NAME.test(file) ? pins.find((entry) => entry.name === file) : undefined
    if (pin === undefined) throw new PackedMismatch(`the component asks for ${JSON.stringify(file)}, which this build does not pin`)
    const asked = performance.now()
    const bytes = await source.fetchFile(file)
    const read = performance.now()
    spent('read', asked, read)
    const matches = bytes.length === pin.bytes && await source.sha256(bytes) === pin.sha256
    spent('hashed', read, performance.now())
    if (!matches) throw new PackedMismatch(`${file} is not the file this build pins`)
    return bytes
  }
}

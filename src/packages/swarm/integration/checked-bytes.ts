// The node's files as the page reads them: each from the bundle, once, and checked against the size and sha256 the build pins, so the page runs only the bytes that were pinned. A name that
// is not pinned, or bytes that differ, are refused.
import type { ReadChecked } from '../../../protocols/local-node/component-source.js'
import type { PinnedFile } from '../../../protocols/local-node/protocol.js'

const hex = (bytes: ArrayBuffer): string => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')

export function createCheckedReader (pins: readonly PinnedFile[], fetchBytes: (file: string) => Promise<Uint8Array>, digest: (bytes: Uint8Array) => Promise<ArrayBuffer> = async (bytes) => await globalThis.crypto.subtle.digest('SHA-256', bytes as unknown as Uint8Array<ArrayBuffer>)): ReadChecked {
  return async (file) => {
    const pin = /^[\w.-]+$/.test(file) ? pins.find((entry) => entry.name === file) : undefined
    if (pin === undefined) throw new Error(`the node asks for ${JSON.stringify(file)}, which this build does not pin`)
    const bytes = await fetchBytes(file)
    if (bytes.length !== pin.bytes || hex(await digest(bytes)) !== pin.sha256) throw new Error(`${file} is not the file this build pins`)
    return bytes
  }
}

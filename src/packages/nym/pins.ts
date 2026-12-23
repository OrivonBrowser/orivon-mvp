// The files of the mixnet client this build ships, as `resources/nym-tunnel/nym-tunnel.json` pins them: the build reads each and checks its size and
// hash before it goes into the packet, so a changed or missing file fails the build.
import manifest from '../../../resources/nym-tunnel/nym-tunnel.json'

export interface PinnedFile { readonly name: string, readonly bytes: number, readonly sha256: string }

export const NYM_PINS: readonly PinnedFile[] = manifest.files
export const NYM_PINS_FOLDER: string = manifest.name

/** The module's glue and its `.wasm`, which the page loads. */
export const MODULE_GLUE = 'smolmix_wasm.js'
export const MODULE_WASM = 'smolmix_wasm_bg.wasm'

/** The bytes of `pin`, read from `folder` by `read`, or a thrown error that names what is wrong. */
export function checkedPin (pin: PinnedFile, read: (name: string) => Uint8Array | undefined, sha256: (bytes: Uint8Array) => string): Uint8Array {
  const bytes = read(pin.name)
  if (bytes === undefined) throw new Error(`the Nym client's file resources/${NYM_PINS_FOLDER}/${pin.name} is missing: fetch the pinned files first (node scripts/build/fetch-local-nodes.mjs)`)
  if (bytes.byteLength !== pin.bytes || sha256(bytes) !== pin.sha256) throw new Error(`the Nym client's file ${pin.name} is not the pinned one`)
  return bytes
}

// EthFS as the page uses it: three questions over a handle of ETHFS_0_1. Everything here is the browser's answer, held against the
// address that names the file; what this module adds is only the unwrapping of the stored text and the reading of a manifest.

import { unwrap } from './detect.js'

/**
 * @param {import('./orivon.js').Handle} handle
 */
export function chainOf (handle) {
  /** The pointer a filename holds, lower case, or null. @param {string} filename @returns {Promise<string | null>} */
  async function pointerOf (filename) {
    const found = await handle.pointerOf(filename)
    return typeof found === 'string' ? found.toLowerCase() : null
  }

  /** The text of a file as the chain keeps it. @param {string} target a pointer or a filename @returns {Promise<Uint8Array>} */
  async function readStored (target) {
    const bytes = await handle.readFile(target, 'stored')
    if (!(bytes instanceof Uint8Array)) throw new Error('EthFS answered with something that is not bytes.')
    return bytes
  }

  /** A folder's manifest as text, with the pointer of the File it is. @param {{ filename: string } | { pointer: string }} target */
  async function readManifest (target) {
    const stored = await readStored('filename' in target ? target.filename : target.pointer)
    const text = new TextDecoder().decode(unwrap(stored).bytes)
    const pointer = 'pointer' in target ? target.pointer : await pointerOf(target.filename)
    if (pointer === null) throw new Error('No file is kept under that name.')
    return { text, pointer }
  }

  return { pointerOf, readStored, readManifest }
}

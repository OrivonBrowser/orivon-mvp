// Whether a list of packages is one a trusted key signed, and what it names. Asked again of the copy on disk before
// anything is installed from it.
import type { PackageFile } from '../auto-update-types.js'
import { verifyManifest } from '../update-manifest.js'
import { TRUSTED_UPDATE_KEYS } from '../update-signing-key.js'
import { updateSourceSeam } from '../update-test-seam.js'

export interface CheckedList {
  readonly version: string
  readonly files: readonly PackageFile[]
}

export type ListCheck = (list: Uint8Array, signature: string) => CheckedList | null

export function checkListWith (keys: readonly string[]): ListCheck {
  return (list, signature) => {
    const result = verifyManifest(list, signature, keys)
    return result.ok ? { version: result.version, files: result.files } : null
  }
}

/** The built-in keys, and in a test build the key that launch trusts. */
export const builtInListCheck: ListCheck = (list, signature) => {
  const extra = updateSourceSeam()?.key
  return checkListWith(extra === undefined ? TRUSTED_UPDATE_KEYS : [...TRUSTED_UPDATE_KEYS, extra])(list, signature)
}

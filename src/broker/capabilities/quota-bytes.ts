// How many bytes a path holds, for the quota, and the account of what a picked file or folder was charged.

import type { GrantLedger } from '../grants/grant-ledger.js'
import type { BrokerFs } from '../broker-contracts.js'

/** The two calls that move an origin's byte count. */
export type FsQuota = Pick<GrantLedger, 'reserveFsBytes' | 'releaseFsBytes'>

/** What a regular file at `path` holds now; 0 for nothing there, or anything that is not a file. */
export async function fileSize (fs: BrokerFs, path: string): Promise<number> {
  try {
    const info = await fs.stat(path)
    return info.isFile ? info.size : 0
  } catch {
    return 0
  }
}

/** Whether two paths name one file: by the path, and by the file where the system reads two paths as one. */
export function namesOneFile (fs: BrokerFs, a: string, b: string): boolean {
  if (a === b) return true
  const id = fs.fileId?.(a)
  return id !== undefined && id === fs.fileId?.(b)
}

/** What removing `path` frees: every file under it when the adapter can measure a tree, else just the file itself. */
export async function bytesAt (fs: BrokerFs, path: string): Promise<number> {
  if (fs.diskUsage === undefined) return await fileSize(fs, path)
  try {
    return await fs.diskUsage(path)
  } catch {
    return 0
  }
}

/**
 * The quota as picked files and folders move it. What they held before the pick was never charged, so shrinking or
 * removing it gives back no more than the app's own writes there have added.
 */
export function pickedQuota (ledger: FsQuota): FsQuota {
  const charged = new Map<string, number>()
  return {
    reserveFsBytes: (origin, bytes) => {
      if (!ledger.reserveFsBytes(origin, bytes)) return false
      charged.set(origin, (charged.get(origin) ?? 0) + bytes)
      return true
    },
    releaseFsBytes: (origin, bytes) => {
      const held = charged.get(origin) ?? 0
      const given = Math.min(bytes, held)
      charged.set(origin, held - given)
      ledger.releaseFsBytes(origin, given)
    }
  }
}

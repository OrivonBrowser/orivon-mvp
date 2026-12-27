// How much of the disk a download may fill. A bundle has no size limit of its own, so this is what stands between one and a full
// disk: a computer whose disk is full loses more than the app that filled it.

import { statfs } from 'node:fs/promises'
import { dirname } from 'node:path'

/** What a download leaves free for everything else on the disk. AI-recommended and uncalibrated. */
export const LEFT_ON_DISK = 1024 * 1024 * 1024

/** The bytes a download may take of `free` ones: all but `LEFT_ON_DISK`, and on a disk nearly full half of what there is, so a small app still fits. */
export const roomOf = (free: number): number => Math.max(free - LEFT_ON_DISK, Math.floor(free / 2))

/** The room on the disk that holds `folder`, which need not be there yet. `Infinity` where the system does not say. */
export async function diskRoom (folder: string): Promise<number> {
  for (let at = folder; ; at = dirname(at)) {
    try {
      const { bavail, bsize } = await statfs(at)
      const free = bavail * bsize
      return Number.isFinite(free) ? roomOf(free) : Infinity
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(at) === at) return Infinity
    }
  }
}

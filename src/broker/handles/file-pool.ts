// The files all origins hold together. Each open file is one of the system's descriptors in the browser's own process,
// so the pool is that process's limit less what the browser keeps for itself. Pure: the limit is read by
// ../adapters/descriptor-limit.ts.

import { LIMITS } from '../../contracts/index.js'

/** How many files may be open: by one origin, and by all of them together before one past its guarantee is refused. */
export interface FileBound {
  readonly allowance: number
  readonly pool: number
  readonly everywhere: () => number
}

/** What a table bounds files by when nothing tells it: the safe value, and no other origin's files. */
export const UNDECLARED_FILES: FileBound = { allowance: LIMITS.undeclaredResources.openFiles, pool: Number.POSITIVE_INFINITY, everywhere: () => 0 }

/** Assumed when the system's limit cannot be read: the smallest soft limit a Linux system commonly gives. */
export const ASSUMED_DESCRIPTOR_LIMIT = 1024

/**
 * What the browser keeps: a quarter of the limit, never under 512 nor over 4096. Its own files and pipes are a few
 * hundred descriptors, and every socket an app holds is one too (512 at most for one origin).
 */
export function filePoolFrom (limit: number = ASSUMED_DESCRIPTOR_LIMIT): number {
  const reserve = Math.min(4096, Math.max(512, Math.floor(limit / 4)))
  return Math.max(0, limit - reserve)
}

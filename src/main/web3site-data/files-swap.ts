// Replacing a site's files folder in one step that a failure cannot leave half done: the new files are staged beside the
// live folder, then two renames put them in its place. A failure before the second rename keeps the live folder; a crash
// between the renames leaves it as `files.replaced-*` beside `files/` (README.md says how a person gets it back).
import { randomBytes } from 'node:crypto'
import { mkdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { BrokerFs } from '../../broker/fs-contracts.js'
import { ensureFilesFolder } from './site-files.js'
import type { SiteBusy } from './site-busy.js'

export type SwapResult =
  | { readonly ok: true, readonly bytes: number }
  | { readonly ok: false, readonly reason: 'quota' | 'failed', readonly bytes?: number }
  /** A tab, a worker or a copy of the site's storage came up while the files were staged: nothing was moved. */
  | { readonly ok: false, readonly reason: 'busy', readonly busy: Exclude<SiteBusy, null> }

/** The file system calls the swap makes, so a test can fail any one of them. */
export interface SwapFs {
  readonly mkdir: (path: string) => Promise<void>
  readonly rename: (from: string, to: string) => Promise<void>
  readonly rm: (path: string) => Promise<void>
}

export const nodeSwapFs: SwapFs = {
  mkdir: async (path) => { await mkdir(path, { recursive: true }) },
  rename: async (from, to) => { await rename(from, to) },
  rm: async (path) => { await rm(path, { recursive: true, force: true }) }
}

export interface SwapDeps {
  readonly files: Pick<BrokerFs, 'rootFor'>
  readonly fs?: SwapFs
  readonly suffix?: () => string
}

export interface SwapOptions {
  /** What the site declared it may keep (`fs.quotaBytes`); undefined for no limit. */
  readonly quotaBytes?: number | undefined
  /** Asked once the files are staged, right before the live folder is moved aside: what uses the site now, or null. */
  readonly busy?: () => Promise<SiteBusy>
}

/**
 * Makes the staged folder with `writeStaged` (which returns the bytes it wrote), refuses it when the site's declared quota is smaller,
 * and swaps it with the live folder. The live folder is the one the broker confines the site to, made first through the broker's own
 * file system so a folder in the older layout is moved before anything is swapped.
 */
export async function replaceFilesFolder (deps: SwapDeps, origin: string, writeStaged: (staged: string) => Promise<number>, options: SwapOptions = {}): Promise<SwapResult> {
  const fs = deps.fs ?? nodeSwapFs
  const suffix = deps.suffix ?? (() => randomBytes(6).toString('hex'))
  const live = ensureFilesFolder(deps.files, origin)
  const beside = (kind: 'importing' | 'replaced'): string => join(dirname(live), `${basename(live)}.${kind}-${suffix()}`)
  const staged = beside('importing')
  const old = beside('replaced')

  let bytes: number
  try {
    await fs.mkdir(staged)
    bytes = await writeStaged(staged)
  } catch (error) {
    console.error('[web3site-data] could not stage the files', error)
    await removeQuietly(fs, staged)
    return { ok: false, reason: 'failed' }
  }
  if (options.quotaBytes !== undefined && bytes > options.quotaBytes) {
    await removeQuietly(fs, staged)
    return { ok: false, reason: 'quota', bytes }
  }

  try {
    const inUse = await options.busy?.() ?? null
    if (inUse !== null) {
      await removeQuietly(fs, staged)
      return { ok: false, reason: 'busy', busy: inUse }
    }
  } catch (error) {
    console.error('[web3site-data] could not tell whether the site is in use', error)
    await removeQuietly(fs, staged)
    return { ok: false, reason: 'failed' }
  }

  try {
    await fs.rename(live, old)
  } catch (error) {
    console.error('[web3site-data] could not move the files folder aside', error)
    await removeQuietly(fs, staged)
    return { ok: false, reason: 'failed' }
  }
  try {
    await fs.rename(staged, live)
  } catch (error) {
    console.error('[web3site-data] could not put the new files in place', error)
    try {
      await fs.rename(old, live)
    } catch (back) {
      // The live folder stays at `old`: the README says how it comes back.
      console.error(`[web3site-data] could not move the files folder back; it is at ${old}`, back)
    }
    await removeQuietly(fs, staged)
    return { ok: false, reason: 'failed' }
  }
  // The new files are in place; an old folder that cannot be removed now (a file held open) is only left behind.
  await removeQuietly(fs, old)
  return { ok: true, bytes }
}

async function removeQuietly (fs: SwapFs, path: string): Promise<void> {
  try {
    await fs.rm(path)
  } catch (error) {
    console.error(`[web3site-data] could not remove ${path}`, error)
  }
}

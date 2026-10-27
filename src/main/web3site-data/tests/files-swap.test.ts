import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nodeSwapFs, replaceFilesFolder } from '../files-swap.js'
import type { SwapFs } from '../files-swap.js'
import type { SiteBusy } from '../site-busy.js'

const made: string[] = []
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }) })
beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

const ORIGIN = 'https://site.example'

/** A user-data folder with a live files folder holding `old.txt`; the broker's `rootFor` is a stand-in that returns it. */
function rig (): { live: string, parent: string, deps: { files: { rootFor: (origin: string) => string }, suffix: () => string } } {
  const parent = mkdtempSync(join(tmpdir(), 'orivon-files-swap-'))
  made.push(parent)
  const live = join(parent, 'files')
  mkdirSync(live)
  writeFileSync(join(live, 'old.txt'), 'old')
  let n = 0
  return { live, parent, deps: { files: { rootFor: () => live }, suffix: () => String(n++) } }
}

const writeNew = (name = 'new.txt', data = 'new') => async (staged: string): Promise<number> => {
  writeFileSync(join(staged, name), data)
  return data.length
}

describe('replaceFilesFolder', () => {
  it('stages beside the live folder, swaps, and leaves only the new files', async () => {
    const { live, parent, deps } = rig()
    const calls: string[] = []
    const fs: SwapFs = {
      mkdir: async (path) => { calls.push(`mkdir ${path.slice(parent.length + 1)}`); await nodeSwapFs.mkdir(path) },
      rename: async (from, to) => { calls.push(`rename ${from.slice(parent.length + 1)} ${to.slice(parent.length + 1)}`); await nodeSwapFs.rename(from, to) },
      rm: async (path) => { calls.push(`rm ${path.slice(parent.length + 1)}`); await nodeSwapFs.rm(path) }
    }
    expect(await replaceFilesFolder({ ...deps, fs }, ORIGIN, writeNew())).toEqual({ ok: true, bytes: 3 })
    expect(calls).toEqual(['mkdir files.importing-0', 'rename files files.replaced-1', 'rename files.importing-0 files', 'rm files.replaced-1'])
    expect(readdirSync(live)).toEqual(['new.txt'])
    expect(readdirSync(parent)).toEqual(['files'])
  })

  it('keeps the live folder and removes the staged one when writing fails', async () => {
    const { live, parent, deps } = rig()
    expect(await replaceFilesFolder(deps, ORIGIN, async (staged) => { writeFileSync(join(staged, 'half'), 'x'); throw new Error('disk full') })).toEqual({ ok: false, reason: 'failed' })
    expect(readFileSync(join(live, 'old.txt'), 'utf8')).toBe('old')
    expect(readdirSync(parent)).toEqual(['files'])
  })

  it('keeps the live folder when the staging folder cannot be made', async () => {
    const { live, parent, deps } = rig()
    const fs: SwapFs = { ...nodeSwapFs, mkdir: async () => { throw new Error('no') } }
    expect(await replaceFilesFolder({ ...deps, fs }, ORIGIN, writeNew())).toEqual({ ok: false, reason: 'failed' })
    expect(readdirSync(live)).toEqual(['old.txt'])
    expect(readdirSync(parent)).toEqual(['files'])
  })

  it('refuses a stage over the declared quota, keeping the live folder and removing the stage', async () => {
    const { live, parent, deps } = rig()
    expect(await replaceFilesFolder(deps, ORIGIN, writeNew('new.txt', 'twelve bytes'), { quotaBytes: 11 })).toEqual({ ok: false, reason: 'quota', bytes: 12 })
    expect(readdirSync(live)).toEqual(['old.txt'])
    expect(readdirSync(parent)).toEqual(['files'])
    expect(await replaceFilesFolder(deps, ORIGIN, writeNew('new.txt', 'twelve bytes'), { quotaBytes: 12 })).toEqual({ ok: true, bytes: 12 })
  })

  it('asks again after the files are staged, and moves nothing when a tab opened meanwhile', async () => {
    const { live, parent, deps } = rig()
    let state: SiteBusy = null
    const renames: string[] = []
    const fs: SwapFs = { ...nodeSwapFs, rename: async (from, to) => { renames.push(`${from} ${to}`); await nodeSwapFs.rename(from, to) } }
    const slow = async (staged: string): Promise<number> => {
      const bytes = await writeNew()(staged)
      state = 'open'
      return bytes
    }
    expect(await replaceFilesFolder({ ...deps, fs }, ORIGIN, slow, { busy: async () => state })).toEqual({ ok: false, reason: 'busy', busy: 'open' })
    expect(renames).toEqual([])
    expect(readFileSync(join(live, 'old.txt'), 'utf8')).toBe('old')
    expect(readdirSync(parent)).toEqual(['files'])
  })

  it.each(['background', 'copying'] as const)('names %s when that is what holds the site', async (kind) => {
    const { parent, deps } = rig()
    expect(await replaceFilesFolder(deps, ORIGIN, writeNew(), { busy: async () => kind })).toEqual({ ok: false, reason: 'busy', busy: kind })
    expect(readdirSync(parent)).toEqual(['files'])
  })

  it('swaps when nothing uses the site right before, and asks only after staging', async () => {
    const { live, deps } = rig()
    const order: string[] = []
    const write = async (staged: string): Promise<number> => { order.push('stage'); return await writeNew()(staged) }
    expect(await replaceFilesFolder(deps, ORIGIN, write, { busy: async () => { order.push('busy'); return null } })).toEqual({ ok: true, bytes: 3 })
    expect(order).toEqual(['stage', 'busy'])
    expect(readdirSync(live)).toEqual(['new.txt'])
  })

  it('keeps the live folder and removes the stage when the busy check cannot be made', async () => {
    const { live, parent, deps } = rig()
    expect(await replaceFilesFolder(deps, ORIGIN, writeNew(), { busy: async () => { throw new Error('no answer') } })).toEqual({ ok: false, reason: 'failed' })
    expect(readdirSync(live)).toEqual(['old.txt'])
    expect(readdirSync(parent)).toEqual(['files'])
  })

  it('does not ask whether the site is in use when the stage is over its quota', async () => {
    const { deps } = rig()
    const busy = vi.fn(async (): Promise<SiteBusy> => null)
    expect(await replaceFilesFolder(deps, ORIGIN, writeNew('new.txt', 'twelve bytes'), { quotaBytes: 11, busy })).toEqual({ ok: false, reason: 'quota', bytes: 12 })
    expect(busy).not.toHaveBeenCalled()
  })

  it('keeps the live folder and removes the stage when the first rename fails', async () => {
    const { live, parent, deps } = rig()
    const fs: SwapFs = { ...nodeSwapFs, rename: async () => { throw new Error('busy') } }
    expect(await replaceFilesFolder({ ...deps, fs }, ORIGIN, writeNew())).toEqual({ ok: false, reason: 'failed' })
    expect(readdirSync(live)).toEqual(['old.txt'])
    expect(readdirSync(parent)).toEqual(['files'])
  })

  it('renames the old folder back when the second rename fails', async () => {
    const { live, parent, deps } = rig()
    let renames = 0
    const fs: SwapFs = { ...nodeSwapFs, rename: async (from, to) => { renames += 1; if (renames === 2) throw new Error('busy'); await nodeSwapFs.rename(from, to) } }
    expect(await replaceFilesFolder({ ...deps, fs }, ORIGIN, writeNew())).toEqual({ ok: false, reason: 'failed' })
    expect(renames).toBe(3)
    expect(readdirSync(live)).toEqual(['old.txt'])
    expect(readdirSync(parent)).toEqual(['files'])
  })

  it('leaves the old folder beside files when it cannot be moved back either', async () => {
    const { live, parent, deps } = rig()
    let renames = 0
    const fs: SwapFs = { ...nodeSwapFs, rename: async (from, to) => { renames += 1; if (renames >= 2) throw new Error('gone'); await nodeSwapFs.rename(from, to) } }
    expect(await replaceFilesFolder({ ...deps, fs }, ORIGIN, writeNew())).toEqual({ ok: false, reason: 'failed' })
    expect(existsSync(live)).toBe(false)
    expect(readdirSync(parent)).toEqual(['files.replaced-1'])
    expect(readFileSync(join(parent, 'files.replaced-1', 'old.txt'), 'utf8')).toBe('old')
  })

  it('succeeds when the old folder cannot be removed', async () => {
    const { live, parent, deps } = rig()
    const fs: SwapFs = { ...nodeSwapFs, rm: async (path) => { if (path.includes('replaced')) throw new Error('held open'); await nodeSwapFs.rm(path) } }
    expect(await replaceFilesFolder({ ...deps, fs }, ORIGIN, writeNew())).toEqual({ ok: true, bytes: 3 })
    expect(readdirSync(live)).toEqual(['new.txt'])
    expect(readdirSync(parent).sort()).toEqual(['files', 'files.replaced-1'])
  })
})

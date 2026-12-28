import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { nodeFs } from '../../../broker/adapters/node-fs-adapter.js'
import { appDataRoot, originHash } from '../../../broker/grants/origin-hash.js'
import type { Manifest } from '../../../contracts/manifest.js'
import { declaredQuota, ensureFilesFolder, filesFolderFor, filesFolderState } from '../site-files.js'

const ORIGIN = 'https://site.example'
const dirs: string[] = []
const userData = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-site-files-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('a site\'s files folder', () => {
  it('is the files folder under the site\'s app-data root, named by the hash of the origin', () => {
    const base = userData()
    expect(filesFolderFor(base, ORIGIN)).toBe(join(base, 'app-data', originHash(ORIGIN), 'files'))
    expect(filesFolderFor(base, ORIGIN)).toBe(join(appDataRoot(base, ORIGIN), 'files'))
  })

  it('is none until it is made, and exists once ensureFilesFolder made it', () => {
    const base = userData()
    expect(filesFolderState(base, ORIGIN)).toBe('none')
    expect(ensureFilesFolder(nodeFs(base), ORIGIN)).toBe(filesFolderFor(base, ORIGIN))
    expect(filesFolderState(base, ORIGIN)).toBe('exists')
  })

  it('counts a folder in the layout the broker moves away from, and moves it when ensured', () => {
    const base = userData()
    const old = join(base, 'apps', originHash(ORIGIN), 'files')
    mkdirSync(old, { recursive: true })
    expect(filesFolderState(base, ORIGIN)).toBe('exists')
    ensureFilesFolder(nodeFs(base), ORIGIN)
    expect(filesFolderState(base, ORIGIN)).toBe('exists')
    expect(() => mkdirSync(old)).not.toThrow()
  })

  it('does not take a file for a folder', () => {
    const base = userData()
    mkdirSync(join(base, 'app-data', originHash(ORIGIN)), { recursive: true })
    expect(filesFolderState(base, ORIGIN)).toBe('none')
  })
})

describe('the quota a site declares', () => {
  const withQuota = (quotaBytes: number): Manifest => ({ capabilities: { fs: { quotaBytes } } }) as unknown as Manifest
  it('comes from the broker\'s manifest, else from the kept copy, else is unknown', async () => {
    expect(await declaredQuota(Promise.resolve(withQuota(5)), async () => withQuota(9))).toBe(5)
    expect(await declaredQuota(Promise.resolve(undefined), async () => withQuota(9))).toBe(9)
    expect(await declaredQuota(Promise.resolve(undefined), async () => undefined)).toBeUndefined()
  })
})

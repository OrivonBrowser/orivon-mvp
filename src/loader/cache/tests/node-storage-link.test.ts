import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { linkOrCopy } from '../node-staging.js'
import { nodeLoaderStorage } from '../node-storage.js'
import { appRootDirectoryName } from '../storage.js'
import { ORIGIN, utf8 } from '../../tests/test-helpers.js'

const BYTES = utf8('a module, held once on disk however many sites pin it')

async function freshStorage (): Promise<{ storage: ReturnType<typeof nodeLoaderStorage>, shared: string, home: string }> {
  const home = await mkdtemp(join(tmpdir(), 'orivon-link-'))
  await mkdir(join(home, 'libraries'))
  const shared = join(home, 'libraries', 'held.wasm')
  await writeFile(shared, BYTES)
  return { storage: nodeLoaderStorage(home), shared, home }
}

const pinnedFile = (home: string): string => join(home, 'apps', appRootDirectoryName(ORIGIN), 'code', 'lib', 'held.wasm')
const inode = async (path: string): Promise<number> => (await stat(path)).ino

describe('staging a file from an existing one', () => {
  it('links it, and committing the staged file leaves the pinned file and the original one inode', async () => {
    const { storage, shared, home } = await freshStorage()
    const area = await storage.beginStaging(ORIGIN)
    const copy = await storage.stageCopy!(ORIGIN, area, shared)
    expect(copy.linked).toBe(true)
    await storage.commitStaged(ORIGIN, copy.id, '/lib/held.wasm')
    await storage.clearStaging(ORIGIN, area)
    expect(await inode(pinnedFile(home))).toBe(await inode(shared))
    expect(new Uint8Array(await readFile(shared))).toEqual(BYTES)
    expect((await stat(shared)).nlink).toBe(2)
  })

  it('copies the bytes where the filesystem refuses a link', async () => {
    const { shared, home } = await freshStorage()
    const target = join(home, 'copy.wasm')
    const linked = await linkOrCopy(shared, target, async () => { throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' }) })
    expect(linked).toBe(false)
    expect(new Uint8Array(await readFile(target))).toEqual(BYTES)
    expect(await inode(target)).not.toBe(await inode(shared))
    expect((await stat(shared)).nlink).toBe(1)
  })

  it('refuses a symlink and a missing file, and an area it did not issue', async () => {
    const { storage, shared, home } = await freshStorage()
    const area = await storage.beginStaging(ORIGIN)
    await symlink(shared, join(home, 'alias.wasm'))
    await expect(storage.stageCopy!(ORIGIN, area, join(home, 'alias.wasm'))).rejects.toThrow()
    await expect(storage.stageCopy!(ORIGIN, area, join(home, 'missing.wasm'))).rejects.toThrow()
    await expect(storage.stageCopy!(ORIGIN, '00000000-0000-0000-0000-000000000000', shared)).rejects.toThrow()
  })
})

describe('replacing a pinned file with a link', () => {
  const pinned = async (storage: ReturnType<typeof nodeLoaderStorage>, content: Uint8Array = BYTES): Promise<string> => {
    await storage.writeAsset(ORIGIN, '/lib/held.wasm', content)
    const opened = (await storage.openAsset(ORIGIN, '/lib/held.wasm'))!
    await opened.close()
    return opened.identity
  }

  it('makes the pinned file the original file, and writing the pinned path afterwards leaves the original as it was', async () => {
    const { storage, shared, home } = await freshStorage()
    const identity = await pinned(storage)
    expect(await storage.linkAsset!(ORIGIN, '/lib/held.wasm', shared, identity)).toBe(true)
    expect(await inode(pinnedFile(home))).toBe(await inode(shared))
    expect((await stat(shared)).nlink).toBe(2)

    await storage.writeAsset(ORIGIN, '/lib/held.wasm', utf8('the next version of the module'))
    expect(new Uint8Array(await readFile(shared))).toEqual(BYTES)
    expect((await stat(shared)).nlink).toBe(1)
  })

  it('leaves a pinned file an install replaced since it was checked, and a source that is not a regular file', async () => {
    const { storage, shared, home } = await freshStorage()
    const identity = await pinned(storage)
    await storage.writeAsset(ORIGIN, '/lib/held.wasm', utf8('a newer file, written by an install meanwhile'))
    expect(await storage.linkAsset!(ORIGIN, '/lib/held.wasm', shared, identity)).toBe(false)
    expect(new TextDecoder().decode(await storage.readAsset(ORIGIN, '/lib/held.wasm'))).toBe('a newer file, written by an install meanwhile')
    expect(await storage.linkAsset!(ORIGIN, '/lib/held.wasm', home, identity)).toBe(false)
    expect(await storage.linkAsset!(ORIGIN, '/lib/held.wasm', join(home, 'missing.wasm'), identity)).toBe(false)
    expect((await stat(shared)).nlink).toBe(1)
  })

  it('answers false, and leaves the pinned file, when the rename itself is refused', async () => {
    const { storage, shared, home } = await freshStorage()
    const identity = await pinned(storage)
    await rm(pinnedFile(home))
    await mkdir(pinnedFile(home))
    expect(await storage.linkAsset!(ORIGIN, '/lib/held.wasm', shared, identity)).toBe(false)
  })

  it('removing a pruned pinned file leaves the original, and removing the original leaves the pinned file readable', async () => {
    const { storage, shared } = await freshStorage()
    const identity = await pinned(storage)
    await storage.linkAsset!(ORIGIN, '/lib/held.wasm', shared, identity)
    await storage.pruneAssets(ORIGIN, [])
    expect(await storage.readAsset(ORIGIN, '/lib/held.wasm')).toBeUndefined()
    expect(new Uint8Array(await readFile(shared))).toEqual(BYTES)

    const again = await pinned(storage)
    await storage.linkAsset!(ORIGIN, '/lib/held.wasm', shared, again)
    await rm(shared)
    expect(new Uint8Array((await storage.readAsset(ORIGIN, '/lib/held.wasm'))!)).toEqual(BYTES)
  })
})

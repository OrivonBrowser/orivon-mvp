import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { LibrarySource } from '../../library-modules.js'
import { ORIGIN, utf8 } from '../../tests/test-helpers.js'
import { linkPinnedModule } from '../library-link.js'
import type { LoaderStorage, OpenedAsset } from '../storage.js'

const BYTES = utf8('a module held once on disk however many sites pin it')
const REF = { id: 'lib.add', version: '1.0.0', sha256: createHash('sha256').update(BYTES).digest('hex') }

function opened (identity: string, state: { open: number }): OpenedAsset {
  state.open++
  return {
    byteLength: BYTES.length,
    identity,
    read: async function * () { yield BYTES },
    close: async () => { state.open-- }
  }
}

describe('linkPinnedModule', () => {
  it('has closed its own handles on both files when it asks the storage to link, so a platform that refuses to replace an open file can link', async () => {
    const state = { open: 0 }
    const libraries = { pathOf: () => '/store/m.wasm', open: async () => opened('held', state) } as unknown as LibrarySource
    const seen: number[] = []
    const storage = {
      openAsset: async () => opened('own', state),
      linkAsset: vi.fn(async () => { seen.push(state.open); return true })
    } as unknown as LoaderStorage
    expect(await linkPinnedModule(storage, libraries, ORIGIN, '/lib/add.wasm', REF)).toBe(true)
    expect(storage.linkAsset).toHaveBeenCalledWith(ORIGIN, '/lib/add.wasm', '/store/m.wasm', 'own')
    expect(seen).toEqual([0])
  })

  it('closes both handles and links nothing when the pinned file is not the declared bytes', async () => {
    const state = { open: 0 }
    const libraries = { pathOf: () => '/store/m.wasm', open: async () => opened('held', state) } as unknown as LibrarySource
    const storage = {
      openAsset: async () => ({ ...opened('own', state), byteLength: 3 }),
      linkAsset: vi.fn(async () => true)
    } as unknown as LoaderStorage
    expect(await linkPinnedModule(storage, libraries, ORIGIN, '/lib/add.wasm', REF)).toBe(false)
    expect(storage.linkAsset).not.toHaveBeenCalled()
    expect(state.open).toBe(0)
  })
})

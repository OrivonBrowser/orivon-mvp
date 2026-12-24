import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CENSUS_FILE, main } from '../og-census/main.js'

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))

afterEach(() => { vi.unstubAllGlobals() })

describe('where the census is written', () => {
  it('is the file the build ships, from the root of the repository', () => {
    expect(existsSync(join(ROOT, CENSUS_FILE))).toBe(true)
  })

  it('is looked at before the first request, so an hour of reading is never lost to a folder that is not there', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await expect(main([], join(ROOT, 'no-such-folder'))).rejects.toThrow('ENOENT')
    await expect(main(['--out', join(ROOT, 'no-such-folder', 'census.json')], ROOT)).rejects.toThrow('ENOENT')
    expect(fetch).not.toHaveBeenCalled()
  })
})

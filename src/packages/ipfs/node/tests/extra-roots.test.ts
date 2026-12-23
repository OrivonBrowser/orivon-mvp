import { describe, expect, it } from 'vitest'
import { OFFER_VALUES } from '../../../../integrations/host-offer-wire.js'
import { EXTRA_ROOTS_VALUE } from '../../extra-roots-offer.js'
import { EXTRA_ROOTS_FILE } from '../config.js'
import { extraRootsOf, writeExtraRoots } from '../extra-roots.js'
import { createPageFs } from '../storage/page-fs.js'
import { memoryBackend } from './memory-backend.test-helpers.js'

describe('the node\'s extra trusted roots', () => {
  it('writes the file the node reads, and takes an old one away when there are none', async () => {
    const backend = memoryBackend()
    const fs = createPageFs(backend)
    await writeExtraRoots(fs, 'ONE\nTWO')
    expect(new TextDecoder().decode(backend.files.get(EXTRA_ROOTS_FILE))).toBe('ONE\nTWO\n')
    await writeExtraRoots(fs, '')
    expect(backend.files.has(EXTRA_ROOTS_FILE)).toBe(false)
    await expect(writeExtraRoots(fs, '')).resolves.toBeUndefined()
  })

  it('reads them from the values the host is lent, and reads none from anything else', async () => {
    const lent = (status: number, body: unknown) => async (path: string) => {
      expect(path).toBe(OFFER_VALUES)
      return { status, json: async () => body }
    }
    expect(await extraRootsOf(lent(200, { values: { [EXTRA_ROOTS_VALUE]: 'ONE' } }))).toBe('ONE')
    expect(await extraRootsOf(lent(200, { values: {} }))).toBe('')
    expect(await extraRootsOf(lent(404, {}))).toBe('')
    expect(await extraRootsOf(async () => { throw new Error('no host') })).toBe('')
  })
})

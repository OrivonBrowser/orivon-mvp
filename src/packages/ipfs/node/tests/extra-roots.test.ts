import { describe, expect, it } from 'vitest'
import { OFFER_VALUES } from '../../../../integrations/host-offer-wire.js'
import { EXTRA_ROOTS_READING, EXTRA_ROOTS_VALUE } from '../../extra-roots-offer.js'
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

  it('asks again while the computer\'s store is still being read, and not for ever', async () => {
    let at = 0
    const wait = async (ms: number): Promise<void> => { at += ms }
    const answering = (...texts: string[]) => async () => ({ status: 200, json: async () => ({ values: { [EXTRA_ROOTS_VALUE]: texts.length > 1 ? texts.shift() : texts[0] } }) })
    expect(await extraRootsOf(answering(EXTRA_ROOTS_READING, EXTRA_ROOTS_READING, 'ONE'), wait, () => at)).toBe('ONE')
    at = 0
    expect(await extraRootsOf(answering(EXTRA_ROOTS_READING), wait, () => at)).toBe('')
    expect(at).toBe(5_000)
  })
})

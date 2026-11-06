import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openSwapStore, SWAP_FILE } from '../swap-store.js'
import { record } from './swap-records.js'

const NOW = 1_800_000_000_000
const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-boltz-save-'))
const open = (dir: string): ReturnType<typeof openSwapStore> => openSwapStore({ dir, now: () => NOW, log: () => {} })

describe('a swap this build saves is one it reads back', () => {
  it('keeps a swap whose Account name is longer than the build reads: forty emoji from a long host', async () => {
    const dir = dirOf()
    const name = `${'😀'.repeat(40)} from https://accounts.wallet-provider.example.com`
    expect(name.length).toBeGreaterThan(120)
    await open(dir).save(record(1, { account: name }))
    const reopened = open(dir)
    expect(reopened.kept()).toBe(0)
    const found = reopened.find(record(1).address)
    expect(found?.id).toBe('swap0001')
    expect((found?.account ?? '').length).toBeLessThanOrEqual(120)
    expect(found?.account?.startsWith('😀')).toBe(true)
  })

  it('cuts the name between characters, never through a pair of code units', async () => {
    const dir = dirOf()
    await open(dir).save(record(1, { account: `${'a'.repeat(119)}😀tail` }))
    const text = readFileSync(join(dir, SWAP_FILE), 'utf8')
    expect(JSON.parse(text).swaps[0].account).toBe('a'.repeat(119))
  })

  it('refuses a swap that would not be read back, and writes nothing', async () => {
    const dir = dirOf()
    const store = open(dir)
    await expect(store.save(record(1, { invoiceSats: 0 }))).rejects.toThrow(/would not be read back/)
    await expect(store.save(record(2, { refundAddress: 'bc1pnotapath00000000000000' }))).rejects.toThrow()
    expect(store.find(record(1).address)).toBeUndefined()
    expect(() => readFileSync(join(dir, SWAP_FILE))).toThrow()
  })
})

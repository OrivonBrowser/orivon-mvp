import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canWrite, sayCannotWrite } from '../unwritable-profile.js'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-unwritable-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('canWrite', () => {
  it('is true where a file can be made, and leaves none behind', () => {
    expect(canWrite(dir)).toBe(true)
    expect(readdirSync(dir)).toEqual([])
  })

  it('is false where none can', () => {
    writeFileSync(join(dir, 'file'), '')
    expect(canWrite(join(dir, 'file'))).toBe(false)
  })
})

describe('sayCannotWrite', () => {
  it('names the folder in a box, and ends the process after it', async () => {
    const showErrorBox = vi.fn()
    const exit = vi.fn()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    sayCannotWrite({ whenReady: async () => {}, exit }, { showErrorBox })('/p')
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(2) })
    expect(showErrorBox).toHaveBeenCalledWith('Orivon cannot start', expect.stringContaining('cannot write to the profile folder:\n/p') as string)
    log.mockRestore()
  })
})

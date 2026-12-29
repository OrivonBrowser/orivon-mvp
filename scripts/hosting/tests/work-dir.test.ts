import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ownWorkDir } from '../work-dir.mjs'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'work-dir-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

describe.skipIf(process.platform === 'win32')('ownWorkDir', () => {
  it('makes the folder for its own user alone, and takes one already there', () => {
    const dir = join(root, 'state', 'work')
    ownWorkDir(dir)
    expect(statSync(dir).mode & 0o077).toBe(0)
    expect(() => ownWorkDir(dir)).not.toThrow()
  })

  it('refuses a folder that every user can write', () => {
    const dir = join(root, 'shared')
    mkdirSync(dir)
    chmodSync(dir, 0o777)
    expect(() => ownWorkDir(dir)).toThrow(/every user can write/)
  })
})

// The copy of the packages' preference files, where a file is replaced between the check and the copy. The check of the folder and of each file reads the real files; the unit
// swaps one after `lstatSync` has looked at it, which a plain copy would follow.
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_PREFERENCE_BYTES, PACKAGE_PREFERENCES_DIR, copyPackagePreferences } from '../package-preferences.js'

const after = vi.hoisted(() => ({ lstat: undefined as (() => void) | undefined }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return { ...real, lstatSync: ((...args: Parameters<typeof real.lstatSync>) => { const stat = real.lstatSync(...args); after.lstat?.(); return stat }) as typeof real.lstatSync }
})

let root: string
let from: string
let into: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orivon-prefs-test-'))
  from = join(root, 'from')
  into = join(root, 'into')
  mkdirSync(join(from, PACKAGE_PREFERENCES_DIR), { recursive: true })
  mkdirSync(into)
  after.lstat = undefined
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

describe('copying the packages\' preference files', () => {
  it.skipIf(process.platform === 'win32')('refuses a file that became a link after it was checked, and copies nothing of where the link points', () => {
    const file = join(from, PACKAGE_PREFERENCES_DIR, 'a.json')
    const secret = join(root, 'secret.json')
    writeFileSync(file, '{"values":{}}')
    writeFileSync(secret, 'SECRET-TEXT')
    after.lstat = () => {
      after.lstat = undefined
      renameSync(file, join(root, 'moved.json'))
      symlinkSync(secret, file)
    }
    expect(() => { copyPackagePreferences(from, into, ['a.json']) }).toThrow(/a\.json/)
    expect(() => readFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'a.json'))).toThrow()
  })

  it('refuses a file that grew past the bound after it was checked', () => {
    const file = join(from, PACKAGE_PREFERENCES_DIR, 'a.json')
    writeFileSync(file, '{}')
    after.lstat = () => {
      after.lstat = undefined
      writeFileSync(file, 'x'.repeat(MAX_PREFERENCE_BYTES + 1))
    }
    expect(() => { copyPackagePreferences(from, into, ['a.json']) }).toThrow(new RegExp(String(MAX_PREFERENCE_BYTES)))
  })
})

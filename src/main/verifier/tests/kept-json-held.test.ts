// A file that stays unreadable on Windows (its access rights are broken, or a program never lets go) is waited for once:
// every read of it is synchronous, in the process that draws the browser, and the checkpoint is read at each `.eth` page.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { VerifierStore } from '../verifier-store.js'

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-kept-'))
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
})
afterEach(() => {
  Object.defineProperty(process, 'platform', platform)
  rmSync(dir, { recursive: true, force: true })
})

it.skipIf(process.getuid?.() === 0)('does not hold the process again for a file that stayed unreadable', () => {
  const path = join(dir, 'checkpoint.json')
  writeFileSync(path, '{}')
  chmodSync(path, 0o000)
  const store = new VerifierStore(dir)
  expect(store.checkpoint()).toBeUndefined()
  const began = performance.now()
  for (let page = 0; page < 3; page++) store.checkpoint()
  expect(performance.now() - began).toBeLessThan(500)
})

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appDataRoot } from '../../../broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { forgetPrincipalFiles } from '../principal-files.js'

const folders: string[] = []
const profile = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-principal-files-')); folders.push(made); return made }
afterEach(() => { for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }) })

const SITE = 'https://site.example'
const SOL = integrationPrincipal(SITE, 'sol') ?? ''
const MOON = integrationPrincipal(SITE, 'moon') ?? ''

/** Puts a file in the folder `orivon.fs` gives `key`, and says where. */
function fileOf (userData: string, key: string): string {
  const folder = join(appDataRoot(userData, key), 'files')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'note.txt'), key)
  return join(folder, 'note.txt')
}

describe('the files folder of an integration\'s principal', () => {
  it('is deleted with what is in it, and the site that offers the integration and another declaration of the site keep theirs', async () => {
    const userData = profile()
    const [sol, moon, site] = [fileOf(userData, SOL), fileOf(userData, MOON), fileOf(userData, SITE)]
    await forgetPrincipalFiles(userData, SOL)
    expect(existsSync(sol)).toBe(false)
    expect(existsSync(appDataRoot(userData, SOL))).toBe(false)
    expect(existsSync(moon)).toBe(true)
    expect(existsSync(site)).toBe(true)
  })

  it('is deleted when there is none, and again', async () => {
    const userData = profile()
    await expect(forgetPrincipalFiles(userData, SOL)).resolves.toBeUndefined()
    fileOf(userData, SOL)
    await forgetPrincipalFiles(userData, SOL)
    await expect(forgetPrincipalFiles(userData, SOL)).resolves.toBeUndefined()
  })

  it('refuses a string that is no integration\'s principal, and deletes nothing', async () => {
    const userData = profile()
    const site = fileOf(userData, SITE)
    for (const key of [SITE, 'internal:payments', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', '', 'integration:not-a-principal']) {
      await expect(forgetPrincipalFiles(userData, key)).rejects.toThrow('only an integration')
    }
    expect(existsSync(site)).toBe(true)
  })
})

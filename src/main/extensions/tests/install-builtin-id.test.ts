import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import AdmZip from 'adm-zip'
import { installBundled, installFromFile, installFromFolder } from '../install-runner.js'
import { bundledManifestText, type BundledRecord } from '../bundled-folder.js'
import { readRegistry } from '../registry-runner.js'
import { UBLOCK_EXTENSION_ID, isBuiltInExtension } from '../../integrations/builtins/extensions.js'
import { generateId } from '../../../../vendor/electron-chrome-web-store/src/browser/id.js'
import { ALWAYS_ALLOW, FIXTURE_MANIFEST, fakeSession, withTempDir, writeFixtureFolder } from './install-runner-fixtures.js'

/** The public key of uBlock Origin's release, which sits in the header of the shipped file and in the manifest of every loaded copy. */
const UBLOCK_PUBLIC_KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsgdkJHEX8xHAytYy3Rihqn5FoU/cbPKhoorkCCsgF8HR2y2OSWGM1Ojrmnr0ebgM9WA1pl1hr1CmOH7DjgQVKRhzBjK7/Zb6RVJNPVGEQvV9CdCUwOTKsu1qQGRbjm9Z/DkYxgu6B2sLo0ZpQ/IBsmBvs+FGR4CqrWra8GZPwn7n3FibeoxcArWiAx85N2Oyiaef2Geytoog4hS+I5Fs3ymKkEeTYM3tzeC0U5nZ010LCnlQe0cQ3UDOro8VzLosuhaxAsrPFErIOfIUfvV3sNhQJrySqgii9Xv6RWT8TI3pHL1yjevKKTxNb2VbPlTOi5MyzPowWV8hHJEOkwq2dQIDAQAB'

function writeZip (path: string, manifest: Record<string, unknown>): string {
  const zip = new AdmZip()
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)))
  writeFileSync(path, zip.toBuffer())
  return path
}

describe('an id Orivon ships', () => {
  it('is the id the public key of the shipped uBlock Origin gives', () => {
    expect(generateId(UBLOCK_PUBLIC_KEY)).toBe(UBLOCK_EXTENSION_ID)
    expect(isBuiltInExtension(UBLOCK_EXTENSION_ID)).toBe(true)
  })

  it('is refused to a .zip that carries the public key, so a file cannot pose as the built-in extension', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const file = writeZip(join(root, 'blocker.zip'), { ...FIXTURE_MANIFEST, name: 'Blocker', key: UBLOCK_PUBLIC_KEY })
      const { session, loaded } = fakeSession()

      const outcome = await installFromFile({ userDataPath, session, prompt: ALWAYS_ALLOW }, file)

      expect(outcome).toEqual({ installed: false, reason: 'install refused: this id belongs to an extension Orivon ships' })
      expect(readRegistry(userDataPath)).toEqual([])
      expect([...loaded.keys()]).toEqual([])
    })
  })

  it('is refused to an unpacked folder that carries the public key', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const folder = writeFixtureFolder(root, { ...FIXTURE_MANIFEST, key: UBLOCK_PUBLIC_KEY })

      const outcome = await installFromFolder({ userDataPath, session: fakeSession().session, prompt: ALWAYS_ALLOW }, folder)

      expect(outcome.installed).toBe(false)
      expect(readRegistry(userDataPath)).toEqual([])
    })
  })

  it('is still installed by Orivon\'s own install of a bundled folder, whose record carries the same key', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const record: BundledRecord = { sha256: '0'.repeat(64), manifest: { ...FIXTURE_MANIFEST, name: 'uBlock Origin', key: UBLOCK_PUBLIC_KEY } }
      const path = join(root, 'extensions', 'ublock-origin')
      mkdirSync(path, { recursive: true })
      writeFileSync(join(path, 'manifest.json'), bundledManifestText(record) ?? '')

      const outcome = await installBundled({ userDataPath, session: fakeSession().session, prompt: ALWAYS_ALLOW }, { folder: 'ublock-origin', path, record }, { pinned: false })

      if (!outcome.installed) throw new Error(`install failed: ${outcome.reason}`)
      expect(outcome.entry.id).toBe(UBLOCK_EXTENSION_ID)
    })
  })
})

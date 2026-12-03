import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import AdmZip from 'adm-zip'
import { installBundled, installFromFile, installFromFolder } from '../install-runner.js'
import type { InstallContext } from '../install-runner.js'
import { bundledManifestText, type BundledRecord } from '../bundled-folder.js'
import { readRegistry } from '../registry-runner.js'
import { generateId } from '../../../../vendor/electron-chrome-web-store/src/browser/id.js'
import { ALWAYS_ALLOW, FIXTURE_MANIFEST, fakeSession, withTempDir, writeFixtureFolder } from './install-runner-fixtures.js'

/** A developer key that is public, as every manifest `key` is: it sits in the header of a signed file and in the manifest of every loaded copy. */
const PUBLIC_KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsgdkJHEX8xHAytYy3Rihqn5FoU/cbPKhoorkCCsgF8HR2y2OSWGM1Ojrmnr0ebgM9WA1pl1hr1CmOH7DjgQVKRhzBjK7/Zb6RVJNPVGEQvV9CdCUwOTKsu1qQGRbjm9Z/DkYxgu6B2sLo0ZpQ/IBsmBvs+FGR4CqrWra8GZPwn7n3FibeoxcArWiAx85N2Oyiaef2Geytoog4hS+I5Fs3ymKkEeTYM3tzeC0U5nZ010LCnlQe0cQ3UDOro8VzLosuhaxAsrPFErIOfIUfvV3sNhQJrySqgii9Xv6RWT8TI3pHL1yjevKKTxNb2VbPlTOi5MyzPowWV8hHJEOkwq2dQIDAQAB'
const CARRIED = { package: 'orivon.extensions', declaration: 'blocker', hash: 'ab'.repeat(32) }

function writeZip (path: string, manifest: Record<string, unknown>): string {
  const zip = new AdmZip()
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)))
  writeFileSync(path, zip.toBuffer())
  return path
}

/** An unpacked copy of an extension a package carries, as the build leaves it: the folder, and the record the install reads. */
function bundledCopy (root: string): { readonly path: string, readonly record: BundledRecord } {
  const record: BundledRecord = { sha256: CARRIED.hash, manifest: { ...FIXTURE_MANIFEST, name: 'Blocker', key: PUBLIC_KEY } }
  const path = join(root, 'extensions', 'blocker')
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'manifest.json'), bundledManifestText(record) ?? '')
  return { path, record }
}

describe('an id a package of this build carries', () => {
  it('is recorded with the package, the declaration and the file of the copy, which no question asked for when the profile starts with it', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { path, record } = bundledCopy(root)
      const asked: string[] = []
      const prompt: InstallContext['prompt'] = async (description) => { asked.push(description.title); return true }

      const outcome = await installBundled({ userDataPath, session: fakeSession().session, prompt }, { folder: 'blocker', path, record, carriedBy: CARRIED }, { pinned: false })

      if (!outcome.installed) throw new Error(`install failed: ${outcome.reason}`)
      expect(outcome.entry.id).toBe(generateId(PUBLIC_KEY))
      expect(readRegistry(userDataPath)[0]?.source).toEqual({ kind: 'bundled', folder: 'blocker', ...CARRIED })
      expect(asked).toEqual([])
    })
  })

  it('is added after the install question, naming the package that carries it, when the person pressed Add; declining adds nothing', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { path, record } = bundledCopy(root)
      const titles: string[] = []
      const answers = [false, true]
      const prompt: InstallContext['prompt'] = async (description) => { titles.push(description.title); return answers.shift() ?? false }
      const context = { userDataPath, session: fakeSession().session, prompt }
      const add = async (): Promise<Awaited<ReturnType<typeof installBundled>>> =>
        await installBundled(context, { folder: 'blocker', path, record, carriedBy: CARRIED }, { pinned: true, ask: { carrier: 'Default Extensions' } })

      expect(await add()).toMatchObject({ installed: false })
      expect(readRegistry(userDataPath)).toEqual([])
      const outcome = await add()

      expect(outcome.installed).toBe(true)
      expect(titles).toEqual(['Add “Blocker” from Default Extensions?', 'Add “Blocker” from Default Extensions?'])
      expect(readRegistry(userDataPath)).toHaveLength(1)
    })
  })

  it('is held by the copy: a .zip that carries the public key cannot replace it, and an unpacked folder that carries it cannot take the id', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { path, record } = bundledCopy(root)
      const context = { userDataPath, session: fakeSession().session, prompt: ALWAYS_ALLOW }
      await installBundled(context, { folder: 'blocker', path, record, carriedBy: CARRIED }, { pinned: false })

      const zip = await installFromFile(context, writeZip(join(root, 'blocker.zip'), { ...FIXTURE_MANIFEST, name: 'Blocker', key: PUBLIC_KEY }))
      const folder = await installFromFolder(context, writeFixtureFolder(root, { ...FIXTURE_MANIFEST, key: PUBLIC_KEY }))

      expect(zip).toMatchObject({ installed: false, reason: expect.stringContaining('has no signature') })
      expect(folder).toEqual({ installed: false, reason: 'another installed extension already uses this id' })
      expect(readRegistry(userDataPath).map((entry) => entry.source.kind)).toEqual(['bundled'])
    })
  })
})

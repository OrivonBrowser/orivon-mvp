import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import AdmZip from 'adm-zip'
import type { ExtensionEntries, ExtensionEntry } from '../extension-entries.js'
import { installFromFile, installFromFolder, type CarriedScore } from '../install-runner.js'
import { setEnabled, uninstall } from '../install-lifecycle.js'
import { readRegistry } from '../registry-runner.js'
import { ALWAYS_ALLOW, ALWAYS_DENY, FIXTURE_MANIFEST, fakeSession, makeRsaKeyPair, withTempDir, writeFixtureFolder } from './install-runner-fixtures.js'

function recorder (): ExtensionEntries & { readonly calls: string[], readonly recorded: ExtensionEntry[] } {
  const calls: string[] = []
  const recorded: ExtensionEntry[] = []
  return {
    calls,
    recorded,
    record: (entry) => { calls.push(`record ${entry.id}`); recorded.push(entry) },
    forget: (id) => { calls.push(`forget ${id}`) },
    setEnabled: (id, enabled) => { calls.push(`setEnabled ${id} ${String(enabled)}`) }
  }
}

describe('the row an install keeps in the registry of integrations', () => {
  it('is recorded once the install has landed, with the name the person read and the codes it asks for', async () => {
    await withTempDir(async (root) => {
      const entries = recorder()
      const { session } = fakeSession()
      const source = writeFixtureFolder(root, { ...FIXTURE_MANIFEST, orivon: { codes: ['ETH_NET_0_1_READONLY'] } })
      const outcome = await installFromFolder({ userDataPath: join(root, 'userData'), session, entries, prompt: ALWAYS_ALLOW }, source)
      if (!outcome.installed) throw new Error('install failed')
      expect(entries.calls).toEqual([`record ${outcome.entry.id}`])
      expect(entries.recorded[0]).toEqual({ id: outcome.entry.id, name: 'Fixture Extension', installedAt: outcome.entry.installedAt, codes: ['ETH_NET_0_1_READONLY'] })
    })
  })

  it('is not recorded when the person declines the question', async () => {
    await withTempDir(async (root) => {
      const entries = recorder()
      const { session } = fakeSession()
      const outcome = await installFromFolder({ userDataPath: join(root, 'userData'), session, entries, prompt: ALWAYS_DENY }, writeFixtureFolder(root, FIXTURE_MANIFEST))
      expect(outcome.installed).toBe(false)
      expect(entries.calls).toEqual([])
    })
  })

  it('goes, with the codes it held, when a new manifest key gives the extension another id', async () => {
    await withTempDir(async (root) => {
      const entries = recorder()
      const { session } = fakeSession()
      const codes: string[] = []
      const codeGrants = { rowsFor: () => [], record: (id: string) => { codes.push(`record ${id}`) }, forget: (id: string) => { codes.push(`forget ${id}`) }, forgetKept: async (id: string) => { codes.push(`kept ${id}`) } }
      const ctx = { userDataPath: join(root, 'userData'), session, entries, codeGrants, prompt: ALWAYS_ALLOW }
      const source = writeFixtureFolder(root, FIXTURE_MANIFEST)
      const first = await installFromFolder(ctx, source)
      writeFixtureFolder(root, { ...FIXTURE_MANIFEST, key: makeRsaKeyPair().publicKey.toString('base64') })
      const second = await installFromFolder(ctx, source)
      if (!first.installed || !second.installed) throw new Error('install failed')
      const [was, is] = [first.entry.id, second.entry.id]
      expect(entries.calls).toEqual([`record ${was}`, `forget ${was}`, `record ${is}`])
      expect(codes).toEqual([`record ${was}`, `forget ${was}`, `kept ${was}`, `record ${is}`])
    })
  })

  it('follows the extension\'s switch, and goes with the extension', async () => {
    await withTempDir(async (root) => {
      const entries = recorder()
      const { session } = fakeSession()
      const userDataPath = join(root, 'userData')
      const ctx = { userDataPath, session, entries, prompt: ALWAYS_ALLOW }
      const outcome = await installFromFolder(ctx, writeFixtureFolder(root, FIXTURE_MANIFEST))
      if (!outcome.installed) throw new Error('install failed')
      const { id } = outcome.entry
      await setEnabled(ctx, id, false)
      await setEnabled(ctx, id, true)
      await uninstall(ctx, id)
      expect(entries.calls).toEqual([`record ${id}`, `setEnabled ${id} false`, `setEnabled ${id} true`, `forget ${id}`])
    })
  })
})

describe('the score line of the install question', () => {
  const zipBytes = (): Buffer => {
    const zip = new AdmZip()
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(FIXTURE_MANIFEST)))
    return zip.toBuffer()
  }
  const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
  const JUDGED = { level: 3, by: 'Attila', carrier: 'bisq.eth' } as const

  async function scoreLine (options: (bytes: Buffer) => { readonly score?: CarriedScore }): Promise<string | undefined> {
    let line: string | undefined
    await withTempDir(async (root) => {
      const bytes = zipBytes()
      const path = join(root, 'carried.zip')
      writeFileSync(path, bytes)
      const { session } = fakeSession()
      await installFromFile({ userDataPath: join(root, 'userData'), session, prompt: async (description) => { line = description.rows?.score; return false } }, path, undefined, options(bytes))
    })
    return line
  }

  it('says the copy is not judged when nothing carries a judgement', async () => {
    expect(await scoreLine(() => ({}))).toBe('Web3 Score: not judged')
  })

  it('is the carrier\'s level, by whom, and for which copy, when it was given for these bytes', async () => {
    expect(await scoreLine((bytes) => ({ score: { ...JUDGED, fileSha256: sha256(bytes) } }))).toBe('Web3 Score: L3 (Attila), for the copy bisq.eth carries')
  })

  it('is not shown for a file other than the one it was given for', async () => {
    expect(await scoreLine(() => ({ score: { ...JUDGED, fileSha256: sha256(Buffer.from('another copy')) } }))).toBe('Web3 Score: not judged')
  })
})

describe('the judgement an install keeps with the extension', () => {
  const zipBytes = (): Buffer => {
    const zip = new AdmZip()
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(FIXTURE_MANIFEST)))
    return zip.toBuffer()
  }
  const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

  async function kept (options: (bytes: Buffer) => { readonly score?: CarriedScore }): Promise<unknown> {
    let judgement: unknown
    await withTempDir(async (root) => {
      const bytes = zipBytes()
      const path = join(root, 'carried.zip')
      writeFileSync(path, bytes)
      const { session } = fakeSession()
      const userDataPath = join(root, 'userData')
      const outcome = await installFromFile({ userDataPath, session, prompt: ALWAYS_ALLOW }, path, undefined, options(bytes))
      if (!outcome.installed) throw new Error(outcome.reason)
      judgement = readRegistry(userDataPath)[0]?.judgement
    })
    return judgement
  }

  it('is the level and the provider the question showed, for the copy it was given for', async () => {
    expect(await kept((bytes) => ({ score: { level: 3, by: 'Attila', carrier: 'bisq.eth', fileSha256: sha256(bytes) } }))).toEqual({ level: 3, by: 'Attila' })
  })

  it('is none for an install the question showed no judgement for: no score, or a score given for other bytes', async () => {
    expect(await kept(() => ({}))).toBeUndefined()
    expect(await kept(() => ({ score: { level: 3, by: 'Attila', carrier: 'bisq.eth', fileSha256: sha256(Buffer.from('another copy')) } }))).toBeUndefined()
  })

  it('is none for a folder', async () => {
    await withTempDir(async (root) => {
      const { session } = fakeSession()
      const userDataPath = join(root, 'userData')
      expect((await installFromFolder({ userDataPath, session, prompt: ALWAYS_ALLOW }, writeFixtureFolder(root, FIXTURE_MANIFEST))).installed).toBe(true)
      expect(readRegistry(userDataPath)[0]?.judgement).toBeUndefined()
    })
  })
})

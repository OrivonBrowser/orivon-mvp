import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import AdmZip from 'adm-zip'
import type { ExtensionInstallDescription } from '../../../broker/policy/extension-install-description.js'
import { buildCrx, buildManifestCrx, makeRsaKeyPair } from '../../../../test/extensions/store-crx-support.ts'
import type { KeyPair } from '../../../../test/extensions/store-crx-support.ts'
import { DECLINED_REASON, DISMISSED_REASON, installBundled, installFromFile } from '../install-runner.js'
import { prepareBundledFolder, readBundledRecord } from '../bundled-folder.js'
import { createExtensionPrefsStore } from '../extension-prefs-runner.js'
import type { InstallContext } from '../install-runner.js'
import { installFromSite, updateFromSite } from '../install-site-runner.js'
import type { SiteCrx } from '../install-site-runner.js'
import { readRegistry, writeRegistry } from '../registry-runner.js'
import { ALWAYS_ALLOW, ALWAYS_DENY, fakeSession, withTempDir } from './install-runner-fixtures.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ORIGIN = 'https://bisq.eth'
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const MANIFEST = { manifest_version: 3, name: 'Carried Blocker', version: '1.0.0', permissions: ['storage'], host_permissions: ['https://a.example/*'] }

interface Carried { readonly bytes: Buffer, readonly id: string }

function carriedCrx (manifest: Record<string, unknown>, dev: KeyPair): Carried {
  return buildManifestCrx(manifest, dev)
}

function declared (crx: Carried, extra: Partial<SiteCrx> = {}): SiteCrx {
  return { origin: ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash: sha256(crx.bytes), bytes: crx.bytes, ...extra }
}

/** The questions asked, in order, and the answer given to each. */
function asking (answer: boolean): { readonly prompt: InstallContext['prompt'], readonly asked: ExtensionInstallDescription[] } {
  const asked: ExtensionInstallDescription[] = []
  return { asked, prompt: async (description) => { asked.push(description); return answer } }
}

describe('installFromSite: a copy a site carries, held to the hash its declaration pins', () => {
  it('installs the file when its bytes are the pinned ones, asks once with the add wording, and records the site as its source and updater', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session, loaded } = fakeSession()
      const crx = carriedCrx(MANIFEST, makeRsaKeyPair())
      const question = asking(true)
      const outcome = await installFromSite({ userDataPath, session, prompt: question.prompt }, declared(crx))
      if (!outcome.installed) throw new Error(outcome.reason)
      expect(outcome.entry.id).toBe(crx.id)
      expect(question.asked.map((description) => description.title)).toEqual(['Add “Carried Blocker” from bisq.eth?'])
      expect(question.asked[0]?.rows?.carried).toBe('Carried by: bisq.eth, not from the Chrome Web Store')
      expect(loaded.has(crx.id)).toBe(true)
      const [entry] = readRegistry(userDataPath)
      expect(entry?.source).toEqual({ kind: 'site', origin: ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash: sha256(crx.bytes) })
      expect(entry?.updater).toMatchObject({ kind: 'site', lastResult: 'installed' })
    })
  })

  it('needs the developer\'s signature and nothing else: a copy the store did not countersign installs', async () => {
    await withTempDir(async (root) => {
      const { session } = fakeSession()
      const dev = makeRsaKeyPair()
      const archive = new AdmZip()
      archive.addFile('manifest.json', Buffer.from(JSON.stringify(MANIFEST)))
      const crx = buildCrx(archive.toBuffer(), dev)
      const outcome = await installFromSite({ userDataPath: join(root, 'userData'), session, prompt: ALWAYS_ALLOW }, declared(crx))
      expect(outcome.installed).toBe(true)
    })
  })

  it('refuses bytes that are not the pinned ones, before any question and with nothing written', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session, loaded } = fakeSession()
      const crx = carriedCrx(MANIFEST, makeRsaKeyPair())
      const swapped = carriedCrx({ ...MANIFEST, host_permissions: ['<all_urls>'] }, makeRsaKeyPair())
      const question = asking(true)
      const outcome = await installFromSite({ userDataPath, session, prompt: question.prompt }, declared(crx, { bytes: swapped.bytes }))
      expect(outcome).toEqual({ installed: false, declined: false, reason: 'install refused: blocker.crx is not the file https://bisq.eth pinned: its hash is different' })
      expect(question.asked).toEqual([])
      expect(loaded.size).toBe(0)
      expect(readRegistry(userDataPath)).toEqual([])
    })
  })

  it('refuses a pinned file that is not a signed extension package, in words', async () => {
    await withTempDir(async (root) => {
      const { session } = fakeSession()
      const bytes = Buffer.from('not an extension at all')
      const outcome = await installFromSite({ userDataPath: join(root, 'userData'), session, prompt: ALWAYS_ALLOW }, { origin: ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash: sha256(bytes), bytes })
      expect(outcome.installed).toBe(false)
      expect(outcome.installed ? '' : outcome.reason).toMatch(/^install refused: blocker\.crx /)
    })
  })

  it('is no refusal and no decline when the question ends with no press', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session, loaded } = fakeSession()
      const outcome = await installFromSite({ userDataPath, session, prompt: async () => 'dismissed' }, declared(carriedCrx(MANIFEST, makeRsaKeyPair())))
      expect(outcome).toEqual({ installed: false, declined: true, reason: DISMISSED_REASON })
      expect(loaded.size).toBe(0)
      expect(readRegistry(userDataPath)).toEqual([])
    })
  })

  it('words the question with the name and description in the package\'s own catalogue when the manifest holds references', async () => {
    await withTempDir(async (root) => {
      const { session } = fakeSession()
      const dev = makeRsaKeyPair()
      const archive = new AdmZip()
      archive.addFile('manifest.json', Buffer.from(JSON.stringify({ ...MANIFEST, name: '__MSG_extName__', description: '__MSG_extDesc__', default_locale: 'en' })))
      archive.addFile('_locales/en/messages.json', Buffer.from(JSON.stringify({ extName: { message: 'Localized Blocker' }, extDesc: { message: 'Blocks things.' } })))
      const crx = buildCrx(archive.toBuffer(), dev)
      const question = asking(false)
      await installFromSite({ userDataPath: join(root, 'userData'), session, prompt: question.prompt }, declared(crx))
      expect(question.asked[0]?.title).toBe('Add “Localized Blocker” from bisq.eth?')
      expect(question.asked[0]?.message).toBe('Blocks things.')
    })
  })

  it('writes nothing when the person declines, and says it was declined', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session, loaded } = fakeSession()
      const outcome = await installFromSite({ userDataPath, session, prompt: ALWAYS_DENY }, declared(carriedCrx(MANIFEST, makeRsaKeyPair())))
      expect(outcome).toEqual({ installed: false, declined: true, reason: DECLINED_REASON })
      expect(loaded.size).toBe(0)
      expect(readRegistry(userDataPath)).toEqual([])
    })
  })

  it('refuses in a private window before reading the file', async () => {
    await withTempDir(async (root) => {
      const { session } = fakeSession()
      const question = asking(true)
      const outcome = await installFromSite({ userDataPath: join(root, 'userData'), session, prompt: question.prompt, privateSession: true }, declared(carriedCrx(MANIFEST, makeRsaKeyPair())))
      expect(outcome.installed).toBe(false)
      expect(question.asked).toEqual([])
    })
  })

  it('shows the carrier\'s judgement of the copy, and not-judged when none was given', async () => {
    await withTempDir(async (root) => {
      const crx = carriedCrx(MANIFEST, makeRsaKeyPair())
      const lines: string[] = []
      for (const score of [{ level: 3, by: 'Attila', carrier: 'bisq.eth' } as const, undefined]) {
        const { session } = fakeSession()
        await installFromSite({ userDataPath: join(root, `userData-${String(lines.length)}`), session, prompt: async (description) => { lines.push(description.rows?.score ?? ''); return false } }, declared(crx, score === undefined ? {} : { score }))
      }
      expect(lines).toEqual(['Web3 Score: L3 (Attila), for the copy bisq.eth carries', 'Web3 Score: not judged, for the copy bisq.eth carries'])
    })
  })

  it('keeps the judgement the question showed with the extension, level and provider, and none when the copy had none', async () => {
    await withTempDir(async (root) => {
      const crx = carriedCrx(MANIFEST, makeRsaKeyPair())
      const kept: unknown[] = []
      for (const score of [{ level: 3, by: 'Attila', carrier: 'bisq.eth' } as const, undefined]) {
        const userDataPath = join(root, `userData-${String(kept.length)}`)
        const { session } = fakeSession()
        expect((await installFromSite({ userDataPath, session, prompt: ALWAYS_ALLOW }, declared(crx, score === undefined ? {} : { score }))).installed).toBe(true)
        kept.push(readRegistry(userDataPath)[0]?.judgement)
      }
      expect(kept).toEqual([{ level: 3, by: 'Attila' }, undefined])
    })
  })

  it('does not take over an extension that is installed another way', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const dev = makeRsaKeyPair()
      const crx = carriedCrx(MANIFEST, dev)
      const file = join(root, 'blocker.crx')
      writeFileSync(file, crx.bytes)
      const first = await installFromFile({ userDataPath, session, prompt: ALWAYS_ALLOW }, file)
      expect(first.installed).toBe(true)
      const question = asking(true)
      const again = await installFromSite({ userDataPath, session, prompt: question.prompt }, declared(crx))
      expect(again.installed).toBe(false)
      expect(question.asked).toEqual([])
      expect(readRegistry(userDataPath)[0]?.source.kind).toBe('file')
    })
  })
})

describe('updateFromSite: a new version arrives only under a new pinned hash, and asks again when it widens access', () => {
  async function installed (root: string, dev: KeyPair, manifest: Record<string, unknown> = MANIFEST): Promise<{ readonly ctx: InstallContext, readonly first: Carried }> {
    const { session } = fakeSession()
    const ctx: InstallContext = { userDataPath: join(root, 'userData'), session, prompt: ALWAYS_ALLOW }
    const first = carriedCrx(manifest, dev)
    const outcome = await installFromSite(ctx, declared(first))
    if (!outcome.installed) throw new Error(outcome.reason)
    return { ctx, first }
  }

  it('does nothing when the declared hash is the one installed, and records the look', async () => {
    await withTempDir(async (root) => {
      const { ctx, first } = await installed(root, makeRsaKeyPair())
      const outcome = await updateFromSite({ ...ctx, prompt: ALWAYS_DENY }, declared(first))
      expect(outcome).toEqual({ kind: 'current' })
      expect(readRegistry(ctx.userDataPath)[0]?.updater).toMatchObject({ kind: 'site' })
      expect((readRegistry(ctx.userDataPath)[0]?.updater as { lastCheckedAt?: number }).lastCheckedAt).toBeGreaterThan(0)
    })
  })

  it('keeps the publisher recorded at the add through an update', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const { session } = fakeSession()
      const ctx: InstallContext = { userDataPath: join(root, 'userData'), session, prompt: ALWAYS_ALLOW }
      const publisher = { kind: 'owner', owner: `0x${'a1'.repeat(20)}` } as const
      expect((await installFromSite(ctx, declared(carriedCrx(MANIFEST, dev), { publisher }))).installed).toBe(true)
      expect(readRegistry(ctx.userDataPath)[0]?.updater).toMatchObject({ publisher })
      await updateFromSite(ctx, declared(carriedCrx({ ...MANIFEST, version: '1.1.0' }, dev)))
      expect(readRegistry(ctx.userDataPath)[0]).toMatchObject({ version: '1.1.0', updater: { publisher } })
    })
  })

  it('moves the copy the replaced version carried to the site that takes its place, with that site\'s publisher and no question for the same access', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const { session } = fakeSession()
      const ctx: InstallContext = { userDataPath: join(root, 'userData'), session, prompt: ALWAYS_ALLOW }
      const before = { kind: 'owner', owner: `0x${'a1'.repeat(20)}` } as const
      const after = { kind: 'owner', owner: `0x${'b2'.repeat(20)}` } as const
      const held = carriedCrx(MANIFEST, dev)
      expect((await installFromSite(ctx, declared(held, { publisher: before }))).installed).toBe(true)
      const next = 'https://next.eth'
      for (const file of [held, carriedCrx({ ...MANIFEST, version: '1.1.0' }, dev)]) {
        const from = readRegistry(ctx.userDataPath)[0]?.source
        const moved = await installFromSite({ ...ctx, prompt: ALWAYS_DENY }, declared(file, { origin: next, publisher: after, ...(from?.kind === 'site' ? { movesFrom: from.origin } : {}) }))
        expect(moved.installed).toBe(true)
      }
      const rows = readRegistry(ctx.userDataPath)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id: held.id, version: '1.1.0', source: { origin: next }, updater: { publisher: after } })
      expect((await installFromSite(ctx, declared(held, { origin: 'https://other.eth', movesFrom: ORIGIN }))).installed).toBe(false)
    })
  })

  it('installs a version that asks for nothing more without a question, and the entry follows the new pin', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const { ctx } = await installed(root, dev)
      const next = carriedCrx({ ...MANIFEST, version: '1.1.0' }, dev)
      const question = asking(false)
      const outcome = await updateFromSite({ ...ctx, prompt: question.prompt }, declared(next))
      expect(outcome).toMatchObject({ kind: 'updated', asked: false, from: '1.0.0', to: '1.1.0' })
      expect(question.asked).toEqual([])
      const [entry] = readRegistry(ctx.userDataPath)
      expect(entry?.version).toBe('1.1.0')
      expect(entry?.source).toMatchObject({ kind: 'site', hash: sha256(next.bytes) })
    })
  })

  it('judges again at an update: the new version\'s judgement replaces the old, and a version with none clears it', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const { session } = fakeSession()
      const ctx: InstallContext = { userDataPath: join(root, 'userData'), session, prompt: ALWAYS_ALLOW }
      const judged = (level: 1 | 2 | 3 | 4, by: string) => ({ score: { level, by, carrier: 'bisq.eth' } })
      expect((await installFromSite(ctx, declared(carriedCrx(MANIFEST, dev), judged(3, 'Attila')))).installed).toBe(true)
      expect(readRegistry(ctx.userDataPath)[0]?.judgement).toEqual({ level: 3, by: 'Attila' })
      expect(await updateFromSite(ctx, declared(carriedCrx({ ...MANIFEST, version: '1.1.0' }, dev), judged(4, 'Kann')))).toMatchObject({ kind: 'updated' })
      expect(readRegistry(ctx.userDataPath)[0]?.judgement).toEqual({ level: 4, by: 'Kann' })
      expect(await updateFromSite(ctx, declared(carriedCrx({ ...MANIFEST, version: '1.2.0' }, dev)))).toMatchObject({ kind: 'updated' })
      expect(readRegistry(ctx.userDataPath)[0]?.judgement).toBeUndefined()
    })
  })

  it('does not ask again over a permission it removed from the copy it keeps', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const watching = { ...MANIFEST, permissions: ['webRequest'] }
      const { ctx } = await installed(root, dev, watching)
      const outcome = await updateFromSite({ ...ctx, prompt: ALWAYS_DENY }, declared(carriedCrx({ ...watching, version: '1.1.0' }, dev)))
      expect(outcome).toMatchObject({ kind: 'updated', asked: false })
    })
  })

  it('asks again when the new version widens access, and installs it on a yes', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const { ctx } = await installed(root, dev)
      const wider = carriedCrx({ ...MANIFEST, version: '1.1.0', host_permissions: ['<all_urls>'] }, dev)
      const question = asking(true)
      const outcome = await updateFromSite({ ...ctx, prompt: question.prompt }, declared(wider))
      expect(outcome).toMatchObject({ kind: 'updated', asked: true, to: '1.1.0' })
      expect(question.asked).toHaveLength(1)
      expect(question.asked[0]?.rows?.host).toBe('Read and change all your data on all websites')
    })
  })

  it('keeps the old version when the person declines, says why, and does not ask about that hash again', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const { ctx, first } = await installed(root, dev)
      const wider = carriedCrx({ ...MANIFEST, version: '1.1.0', host_permissions: ['<all_urls>'] }, dev)
      const question = asking(false)
      const outcome = await updateFromSite({ ...ctx, prompt: question.prompt }, declared(wider))
      expect(outcome).toMatchObject({ kind: 'declined', version: '1.1.0' })
      const [entry] = readRegistry(ctx.userDataPath)
      expect(entry?.version).toBe('1.0.0')
      expect(entry?.source).toMatchObject({ hash: sha256(first.bytes) })
      expect(entry?.updater).toMatchObject({ declinedHash: sha256(wider.bytes) })
      expect((entry?.updater as { lastResult?: string }).lastResult).toMatch(/^version 1\.1\.0 needs your approval: /)
      const again = await updateFromSite({ ...ctx, prompt: question.prompt }, declared(wider))
      expect(again).toEqual({ kind: 'kept' })
      expect(question.asked).toHaveLength(1)
    })
  })

  it('records nothing when the question ends with no press, and asks again at the next look', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const { ctx } = await installed(root, dev)
      const wider = carriedCrx({ ...MANIFEST, version: '1.1.0', host_permissions: ['<all_urls>'] }, dev)
      const closed = await updateFromSite({ ...ctx, prompt: async () => 'dismissed' }, declared(wider))
      expect(closed).toEqual({ kind: 'dismissed' })
      const [entry] = readRegistry(ctx.userDataPath)
      expect(entry?.version).toBe('1.0.0')
      expect((entry?.updater as { declinedHash?: string }).declinedHash).toBeUndefined()
      const again = asking(true)
      expect(await updateFromSite({ ...ctx, prompt: again.prompt }, declared(wider))).toMatchObject({ kind: 'updated', to: '1.1.0' })
      expect(again.asked).toHaveLength(1)
    })
  })

  it('forgets a declined version when the site goes back to the installed file', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const { ctx, first } = await installed(root, dev)
      const wider = carriedCrx({ ...MANIFEST, version: '1.1.0', host_permissions: ['<all_urls>'] }, dev)
      await updateFromSite({ ...ctx, prompt: ALWAYS_DENY }, declared(wider))
      expect(await updateFromSite(ctx, declared(first))).toEqual({ kind: 'current' })
      const [entry] = readRegistry(ctx.userDataPath)
      expect((entry?.updater as { declinedHash?: string, lastResult?: string }).declinedHash).toBeUndefined()
      expect((entry?.updater as { lastResult?: string }).lastResult).toBe('up to date')
    })
  })

  it('asks about a further version after one was declined', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const { ctx } = await installed(root, dev)
      const second = asking(false)
      await updateFromSite({ ...ctx, prompt: second.prompt }, declared(carriedCrx({ ...MANIFEST, version: '1.1.0', host_permissions: ['<all_urls>'] }, dev)))
      const third = asking(true)
      const outcome = await updateFromSite({ ...ctx, prompt: third.prompt }, declared(carriedCrx({ ...MANIFEST, version: '1.2.0', host_permissions: ['<all_urls>'] }, dev)))
      expect(outcome).toMatchObject({ kind: 'updated', asked: true, to: '1.2.0' })
      expect(third.asked).toHaveLength(1)
    })
  })

  it('refuses bytes that are not the new pinned hash, a package of another developer, and an older version', async () => {
    await withTempDir(async (root) => {
      const dev = makeRsaKeyPair()
      const { ctx } = await installed(root, dev)
      const next = carriedCrx({ ...MANIFEST, version: '1.1.0' }, dev)
      const mismatched = await updateFromSite(ctx, declared(next, { bytes: carriedCrx({ ...MANIFEST, version: '1.1.1' }, dev).bytes }))
      expect(mismatched).toMatchObject({ kind: 'refused' })
      const stranger = carriedCrx({ ...MANIFEST, version: '1.1.0' }, makeRsaKeyPair())
      expect(await updateFromSite(ctx, declared(stranger))).toMatchObject({ kind: 'refused', reason: expect.stringContaining('another extension') })
      const older = carriedCrx({ ...MANIFEST, version: '0.9.0' }, dev)
      expect(await updateFromSite(ctx, declared(older))).toMatchObject({ kind: 'refused', reason: expect.stringContaining('older') })
      expect(readRegistry(ctx.userDataPath)[0]?.version).toBe('1.0.0')
    })
  })

  it('finds nothing to update for a declaration no installed extension came from', async () => {
    await withTempDir(async (root) => {
      const { session } = fakeSession()
      const crx = carriedCrx(MANIFEST, makeRsaKeyPair())
      expect(await updateFromSite({ userDataPath: join(root, 'userData'), session, prompt: ALWAYS_ALLOW }, declared(crx))).toEqual({ kind: 'absent' })
    })
  })
})

describe('installFromSite: the first-start install of a packet\'s extension', () => {
  const PACKAGE = 'orivon.carrier'
  const holds = (name: string, origin: string): boolean => name === PACKAGE && origin === ORIGIN
  const NEVER_ASKED: InstallContext['prompt'] = async () => { throw new Error('asked') }

  /** A profile an earlier Orivon started: the extension unpacked from the build's folder, loaded in place, pinned, filed under the package. */
  async function carriedUnpacked (root: string, bytes: Buffer): Promise<{ ctx: InstallContext, prefs: ReturnType<typeof createExtensionPrefsStore>, id: string }> {
    const extensionsDir = join(root, 'default-profile', 'extensions')
    mkdirSync(extensionsDir, { recursive: true })
    writeFileSync(join(extensionsDir, 'blocker.crx'), bytes)
    prepareBundledFolder(extensionsDir, 'blocker.crx', 'blocker', sha256(bytes))
    const record = readBundledRecord(extensionsDir, 'blocker')
    if (record === undefined) throw new Error('the fixture was not unpacked')
    const prefs = createExtensionPrefsStore(null)
    const ctx: InstallContext = { userDataPath: join(root, 'userData'), session: fakeSession().session, prompt: NEVER_ASKED, prefs }
    const outcome = await installBundled(ctx, { folder: 'blocker', path: join(extensionsDir, 'blocker'), record, carriedBy: { package: PACKAGE, declaration: 'blocker', hash: sha256(bytes) } }, { pinned: true })
    if (!outcome.installed) throw new Error(outcome.reason)
    return { ctx, prefs, id: outcome.entry.id }
  }

  it('adds the file with no question and the toolbar button the default profile gave, and files it under the site', async () => {
    await withTempDir(async (root) => {
      const crx = carriedCrx(MANIFEST, makeRsaKeyPair())
      const question = asking(true)
      const prefs = createExtensionPrefsStore(null)
      const outcome = await installFromSite({ userDataPath: join(root, 'userData'), session: fakeSession().session, prompt: question.prompt, prefs }, declared(crx, { preinstall: { holds } }))
      if (!outcome.installed) throw new Error(outcome.reason)
      expect(question.asked).toEqual([])
      expect(prefs.get(crx.id).pinned).toBe(true)
      expect(readRegistry(join(root, 'userData')).map((entry) => entry.source)).toEqual([{ kind: 'site', origin: ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash: sha256(crx.bytes) }])
    })
  })

  it('takes over the copy an earlier start carried unpacked: one copy, the same extension id, its choices kept, nothing asked', async () => {
    await withTempDir(async (root) => {
      const developer = makeRsaKeyPair()
      const crx = carriedCrx(MANIFEST, developer)
      const { ctx, prefs, id } = await carriedUnpacked(root, crx.bytes)
      expect(id).toBe(crx.id)
      const [before] = readRegistry(ctx.userDataPath)
      writeRegistry(ctx.userDataPath, [{ ...before!, enabled: false }])
      prefs.update(id, { pinned: false })
      const outcome = await installFromSite(ctx, declared(crx, { preinstall: { holds } }))
      if (!outcome.installed) throw new Error(outcome.reason)
      const after = readRegistry(ctx.userDataPath)
      expect(after).toHaveLength(1)
      expect(after[0]).toMatchObject({ id, enabled: false, installedAt: before!.installedAt, source: { kind: 'site', origin: ORIGIN, declarationId: 'blocker', hash: sha256(crx.bytes) } })
      expect(prefs.get(id).pinned).toBe(false)
    })
  })

  it('takes nothing over for a request that is not the first-start install: the copy is held and stays', async () => {
    await withTempDir(async (root) => {
      const crx = carriedCrx(MANIFEST, makeRsaKeyPair())
      const { ctx } = await carriedUnpacked(root, crx.bytes)
      const outcome = await installFromSite(ctx, declared(crx))
      expect(outcome.installed).toBe(false)
      expect(outcome.installed ? '' : outcome.reason).toMatch(/installed already/)
      expect(readRegistry(ctx.userDataPath).map((entry) => entry.source.kind)).toEqual(['bundled'])
    })
  })

  it('takes nothing over when the package the copy is filed under is not the one the list pairs with the site', async () => {
    await withTempDir(async (root) => {
      const crx = carriedCrx(MANIFEST, makeRsaKeyPair())
      const { ctx } = await carriedUnpacked(root, crx.bytes)
      const outcome = await installFromSite(ctx, declared(crx, { preinstall: { holds: () => false } }))
      expect(outcome.installed).toBe(false)
      expect(readRegistry(ctx.userDataPath).map((entry) => entry.source.kind)).toEqual(['bundled'])
    })
  })

  it('takes nothing over when the site\'s file is not the one the copy was unpacked from, though the extension id is the same', async () => {
    await withTempDir(async (root) => {
      const developer = makeRsaKeyPair()
      const held = carriedCrx(MANIFEST, developer)
      const { ctx } = await carriedUnpacked(root, held.bytes)
      const newer = carriedCrx({ ...MANIFEST, version: '1.1.0' }, developer)
      expect(newer.id).toBe(held.id)
      const outcome = await installFromSite(ctx, declared(newer, { preinstall: { holds } }))
      expect(outcome.installed).toBe(false)
      expect(readRegistry(ctx.userDataPath).map((entry) => entry.source.kind)).toEqual(['bundled'])
    })
  })
})

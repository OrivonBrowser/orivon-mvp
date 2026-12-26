import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash, sign as signWithKey } from 'node:crypto'
import AdmZip from 'adm-zip'
import Pbf from 'pbf'
import { installFromStoreCrx } from '../install-store-runner.js'
import type { InstallOutcome } from '../install-runner.js'
import { readRegistry } from '../registry-runner.js'
import { convertHexadecimalToIDAlphabet } from '../../../../vendor/electron-chrome-web-store/src/browser/id.js'
import { ALWAYS_ALLOW, ALWAYS_DENY, buildCrx, fakeSession, makeRsaKeyPair, withTempDir, type KeyPair } from './install-runner-fixtures.js'

interface StoreCrx { readonly bytes: Buffer, readonly id: string, readonly publisherKeyHash: Buffer }

/** A CRX3 signed by both a developer key and a "publisher" key -- the shape
 * `verifyCrx3(bytes, { requirePublisherProof: true })` requires. `dev`,
 * fixed across two calls, keeps the same declared extension id, the way two
 * versions of the same real store extension would. `publisherKeyHash` is
 * install-runner.ts's own injectable seam (crx.test.ts's own doc on why one
 * exists): a test has no way to sign with the real Chrome Web Store's key. */
function buildStoreCrx (manifest: Record<string, unknown>, dev: KeyPair = makeRsaKeyPair(), files: Record<string, unknown> = {}): StoreCrx {
  const archiveZip = new AdmZip()
  archiveZip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)))
  for (const [path, content] of Object.entries(files)) archiveZip.addFile(path, Buffer.from(JSON.stringify(content)))
  const archive = archiveZip.toBuffer()

  const publisher = makeRsaKeyPair()
  const crxId = createHash('sha256').update(dev.publicKey).digest().subarray(0, 16)
  const signedHeaderData = (() => {
    const pbf = new Pbf()
    pbf.writeBytesField(1, crxId)
    return Buffer.from(pbf.finish())
  })()
  const context = Buffer.from('CRX3 SignedData\0', 'binary')
  const lengthPrefix = Buffer.alloc(4)
  lengthPrefix.writeUInt32LE(signedHeaderData.length, 0)
  const dataToVerify = Buffer.concat([context, lengthPrefix, signedHeaderData, archive])
  const writeProof = (obj: { publicKey: Buffer, signature: Buffer }, pbf: Pbf): void => {
    pbf.writeBytesField(1, obj.publicKey)
    pbf.writeBytesField(2, obj.signature)
  }
  const header = (() => {
    const pbf = new Pbf()
    pbf.writeMessage(2, writeProof, { publicKey: dev.publicKey, signature: signWithKey('sha256', dataToVerify, dev.privateKey) })
    pbf.writeMessage(2, writeProof, { publicKey: publisher.publicKey, signature: signWithKey('sha256', dataToVerify, publisher.privateKey) })
    pbf.writeBytesField(10000, signedHeaderData)
    return Buffer.from(pbf.finish())
  })()
  const prefix = Buffer.alloc(12)
  prefix.write('Cr24', 0, 'binary')
  prefix.writeUInt32LE(3, 4)
  prefix.writeUInt32LE(header.length, 8)
  return {
    bytes: Buffer.concat([prefix, header, archive]),
    id: convertHexadecimalToIDAlphabet(crxId.toString('hex')),
    publisherKeyHash: createHash('sha256').update(publisher.publicKey).digest()
  }
}

const STORE_MANIFEST = {
  manifest_version: 3,
  name: 'Store Fixture',
  version: '1.0.0',
  host_permissions: ['https://a.example/*']
}

describe('installFromStoreCrx', () => {
  it('accepts a CRX carrying both a developer and a publisher proof, and installs it with source store', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const crx = buildStoreCrx(STORE_MANIFEST)
      const outcome = await installFromStoreCrx(
        { userDataPath, session, prompt: ALWAYS_DENY }, // preApproved:true must skip this entirely
        crx.bytes,
        crx.id,
        JSON.stringify(STORE_MANIFEST),
        { skipPrompt: true, publisherKeyHash: crx.publisherKeyHash }
      )
      expect(outcome.installed).toBe(true)
      if (!outcome.installed) return
      expect(outcome.entry.id).toBe(crx.id)
      expect(outcome.entry.source).toEqual({ kind: 'store', storeId: crx.id })
      expect(outcome.entry.updater.kind).toBe('store')
    })
  })

  it('records a first install as installed and a later one over it as updated, even though both carry an approved manifest', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const dev = makeRsaKeyPair()
      const first = buildStoreCrx(STORE_MANIFEST, dev)
      const fresh = await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, first.bytes, first.id, JSON.stringify(STORE_MANIFEST), { skipPrompt: true, publisherKeyHash: first.publisherKeyHash })
      expect(fresh.installed).toBe(true)
      if (!fresh.installed) return
      expect(fresh.entry.updater.kind === 'store' ? fresh.entry.updater.lastResult : undefined).toBe('installed')

      const next = buildStoreCrx({ ...STORE_MANIFEST, version: '1.1.0' }, dev)
      const update = await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, next.bytes, first.id, JSON.stringify(STORE_MANIFEST), { skipPrompt: true, publisherKeyHash: next.publisherKeyHash })
      expect(update.installed).toBe(true)
      if (!update.installed) return
      expect(update.entry.updater.kind === 'store' ? update.entry.updater.lastResult : undefined).toBe('updated')
    })
  })

  it('refuses when the CRX\'s own declared id does not match the requested id', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const crx = buildStoreCrx(STORE_MANIFEST)
      await expect(installFromStoreCrx(
        { userDataPath, session, prompt: ALWAYS_ALLOW },
        crx.bytes,
        'some-other-requested-id',
        undefined,
        { skipPrompt: true, publisherKeyHash: crx.publisherKeyHash }
      )).rejects.toThrow(/does not match the requested/)
    })
  })

  it('refuses a CRX with no publisher proof, even with a valid developer proof', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const crxBytes = buildCrx(STORE_MANIFEST) // dev-only signed, this file's own helper above
      await expect(installFromStoreCrx(
        { userDataPath, session, prompt: ALWAYS_ALLOW },
        crxBytes,
        'irrelevant', // never reached: verification fails first
        undefined,
        { skipPrompt: true }
      )).rejects.toThrow(/publisher/)
    })
  })

  it('refuses a first install whose download is not named as the manifest the person was shown', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const crx = buildStoreCrx({ ...STORE_MANIFEST, name: 'Something Else' })
      const outcome = await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, crx.bytes, crx.id, JSON.stringify(STORE_MANIFEST), { skipPrompt: true, publisherKeyHash: crx.publisherKeyHash })
      expect(outcome).toEqual({ installed: false, reason: 'the downloaded extension is not the one you were asked about' })
      expect(readRegistry(userDataPath)).toEqual([])
    })
  })

  it('accepts a download whose name is a message one of its own languages spells as the name shown', async () => {
    await withTempDir(async (root) => {
      const { session } = fakeSession()
      const manifest = { ...STORE_MANIFEST, name: '__MSG_appName__', default_locale: 'en' }
      const crx = buildStoreCrx(manifest, makeRsaKeyPair(), {
        '_locales/en/messages.json': { appName: { message: 'Store Fixture' } },
        '_locales/it/messages.json': { appName: { message: 'Esempio' } }
      })
      for (const [index, shown] of ['Store Fixture', 'Esempio', '__MSG_appName__'].entries()) {
        const outcome = await installFromStoreCrx({ userDataPath: join(root, String(index)), session, prompt: ALWAYS_DENY }, crx.bytes, crx.id, JSON.stringify({ ...manifest, name: shown }), { skipPrompt: true, publisherKeyHash: crx.publisherKeyHash })
        expect(outcome.installed, shown).toBe(true)
      }
    })
  })

  it('holds a first install to the name the question showed when it was not the one in the manifest', async () => {
    await withTempDir(async (root) => {
      const { session } = fakeSession()
      const manifest = { ...STORE_MANIFEST, name: '__MSG_appName__', default_locale: 'en' }
      const crx = buildStoreCrx(manifest, makeRsaKeyPair(), { '_locales/en/messages.json': { appName: { message: 'Store Fixture' } } })
      const install = async (shownName: string): Promise<InstallOutcome> => await installFromStoreCrx({ userDataPath: join(root, shownName), session, prompt: ALWAYS_DENY }, crx.bytes, crx.id, JSON.stringify(manifest), { skipPrompt: true, shownName, publisherKeyHash: crx.publisherKeyHash })
      expect(await install('Another Name')).toEqual({ installed: false, reason: 'the downloaded extension is not the one you were asked about' })
      expect((await install('Store Fixture')).installed).toBe(true)
    })
  })

  it('lets an update of an installed extension change its name', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const dev = makeRsaKeyPair()
      const first = buildStoreCrx(STORE_MANIFEST, dev)
      await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, first.bytes, first.id, JSON.stringify(STORE_MANIFEST), { skipPrompt: true, publisherKeyHash: first.publisherKeyHash })
      const next = buildStoreCrx({ ...STORE_MANIFEST, name: 'Renamed', version: '1.1.0' }, dev)
      const update = await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, next.bytes, first.id, JSON.stringify(STORE_MANIFEST), { skipPrompt: true, publisherKeyHash: next.publisherKeyHash })
      expect(update.installed).toBe(true)
    })
  })

  it('holds back a downloaded manifest that asks for more than the approved one, writing nothing', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const dev = makeRsaKeyPair()
      const wider = { ...STORE_MANIFEST, host_permissions: ['https://a.example/*', 'https://b.example/*'] }
      const crx = buildStoreCrx(wider, dev)
      const outcome = await installFromStoreCrx(
        { userDataPath, session, prompt: ALWAYS_ALLOW }, // must never be reached
        crx.bytes,
        crx.id,
        JSON.stringify(STORE_MANIFEST),
        { skipPrompt: true, publisherKeyHash: crx.publisherKeyHash }
      )
      expect(outcome).toEqual({ installed: false, reason: expect.stringMatching(/^needs your approval:/) })
      expect(readRegistry(userDataPath)).toEqual([])
    })
  })

  it('compares an update with the installed manifest, not with the loaded copy the person\'s own choices narrowed', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const dev = makeRsaKeyPair()
      const wide = { ...STORE_MANIFEST, host_permissions: ['https://a.example/*', 'https://b.example/*'] }
      const first = buildStoreCrx(wide, dev)
      const installed = await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, first.bytes, first.id, JSON.stringify(wide), { skipPrompt: true, publisherKeyHash: first.publisherKeyHash })
      expect(installed.installed).toBe(true)
      if (!installed.installed) return
      // The loaded copy carries a narrower reach than what was installed.
      const loadedPath = join(installed.entry.path, 'manifest.json')
      const narrowed = { ...JSON.parse(readFileSync(loadedPath, 'utf8')), host_permissions: ['https://a.example/*'] }
      writeFileSync(loadedPath, JSON.stringify(narrowed))

      const next = buildStoreCrx({ ...wide, version: '1.1.0' }, dev)
      const outcome = await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, next.bytes, first.id, JSON.stringify(narrowed), { skipPrompt: true, publisherKeyHash: next.publisherKeyHash })
      expect(outcome.installed).toBe(true)
    })
  })

  it('does not hold back an update over a permission Orivon removes from the copy it keeps, but holds one that makes an optional one required', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const dev = makeRsaKeyPair()
      const watching = { ...STORE_MANIFEST, permissions: ['webRequest'] }
      const first = buildStoreCrx(watching, dev)
      const installed = await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, first.bytes, first.id, JSON.stringify(watching), { skipPrompt: true, publisherKeyHash: first.publisherKeyHash })
      expect(installed.installed).toBe(true)

      const next = buildStoreCrx({ ...watching, version: '1.1.0' }, dev)
      const update = await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, next.bytes, first.id, JSON.stringify(watching), { skipPrompt: true, publisherKeyHash: next.publisherKeyHash })
      expect(update.installed).toBe(true)

      const optional = buildStoreCrx({ ...STORE_MANIFEST, version: '1.2.0', optional_permissions: ['webRequest'] }, dev)
      const narrower = await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, optional.bytes, first.id, JSON.stringify(watching), { skipPrompt: true, publisherKeyHash: optional.publisherKeyHash })
      expect(narrower.installed).toBe(true)
      const required = buildStoreCrx({ ...watching, version: '1.3.0' }, dev)
      const widened = await installFromStoreCrx({ userDataPath, session, prompt: ALWAYS_DENY }, required.bytes, first.id, JSON.stringify(watching), { skipPrompt: true, publisherKeyHash: required.publisherKeyHash })
      expect(widened).toEqual({ installed: false, reason: 'needs your approval: See the requests websites make' })
    })
  })

  it('refuses a prompt-less store install that carries no approved manifest, and writes nothing', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const crx = buildStoreCrx(STORE_MANIFEST)
      const outcome = await installFromStoreCrx(
        { userDataPath, session, prompt: ALWAYS_ALLOW },
        crx.bytes,
        crx.id,
        undefined,
        { skipPrompt: true, publisherKeyHash: crx.publisherKeyHash }
      )
      expect(outcome.installed).toBe(false)
      expect(existsSync(join(userDataPath, 'extensions', 'registry.json'))).toBe(false)
    })
  })

  it('an update wider than what is installed is held back, and the held-back entry\'s lastResult says so', async () => {
    await withTempDir(async (root) => {
      const userDataPath = join(root, 'userData')
      const { session } = fakeSession()
      const dev = makeRsaKeyPair()
      const narrow = buildStoreCrx(STORE_MANIFEST, dev)
      const first = await installFromStoreCrx(
        { userDataPath, session, prompt: ALWAYS_ALLOW },
        narrow.bytes,
        narrow.id,
        JSON.stringify(STORE_MANIFEST),
        { skipPrompt: true, publisherKeyHash: narrow.publisherKeyHash }
      )
      expect(first.installed).toBe(true)
      if (!first.installed) return

      const wider = { ...STORE_MANIFEST, version: '2.0.0', host_permissions: ['https://a.example/*', 'https://b.example/*'] }
      const update = buildStoreCrx(wider, dev)
      const outcome = await installFromStoreCrx(
        { userDataPath, session, prompt: ALWAYS_ALLOW },
        update.bytes,
        narrow.id,
        JSON.stringify(STORE_MANIFEST),
        { skipPrompt: true, publisherKeyHash: update.publisherKeyHash, downloadUrl: 'https://example.test/update.crx' }
      )
      expect(outcome.installed).toBe(false)
      if (outcome.installed) return
      expect(outcome.reason).toMatch(/^needs your approval:/)

      const held = readRegistry(userDataPath).find((entry) => entry.id === narrow.id)
      expect(held?.updater.kind).toBe('store')
      expect(held?.updater.kind === 'store' ? held.updater.lastResult : undefined).toBe(outcome.reason)
      expect(held?.updater.kind === 'store' ? held.updater.pendingUpdate : undefined).toEqual({
        url: 'https://example.test/update.crx',
        version: '2.0.0'
      })
      // The version actually loaded is still the first, narrow one.
      expect(held?.version).toBe('1.0.0')
    })
  })
})



describe('installFromStoreCrx and the version of a download', () => {
  const { session } = fakeSession()
  const versioned = (version: string, dev: KeyPair): StoreCrx => buildStoreCrx({ ...STORE_MANIFEST, version }, dev)

  async function install (userDataPath: string, crx: StoreCrx, announcedVersion?: string): Promise<{ installed: boolean }> {
    const ctx = { userDataPath, session, prompt: ALWAYS_ALLOW }
    return await installFromStoreCrx(ctx, crx.bytes, crx.id, undefined, { publisherKeyHash: crx.publisherKeyHash, ...(announcedVersion === undefined ? {} : { announcedVersion }) })
  }

  it('takes a newer or the same version, refuses an older one, and one that is not the announced one', async () => {
    await withTempDir(async (userDataPath) => {
      const dev = makeRsaKeyPair()
      expect((await install(userDataPath, versioned('2.0', dev))).installed).toBe(true)
      expect((await install(userDataPath, versioned('1.9', dev))).installed).toBe(false)
      expect((await install(userDataPath, versioned('2.0', dev))).installed).toBe(true)
      expect((await install(userDataPath, versioned('2.1', dev), '2.2')).installed).toBe(false)
      expect((await install(userDataPath, versioned('2.1', dev), '2.1')).installed).toBe(true)
      expect(readRegistry(userDataPath).map((entry) => entry.version)).toEqual(['2.1'])
    })
  })
})

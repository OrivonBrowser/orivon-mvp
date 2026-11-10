import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { APP, baseDeps, manifestWith } from '../../../broker/tests/index.test-helpers.js'
import type { SubsystemContext } from '../../registry.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import type { ExtensionsApi } from '../../extensions/extensions-subsystem.js'
import type { InstalledExtension } from '../../extensions/registry.js'
import { mixedVerdict } from '../../../trust/score-mix.js'

// The extensions a site's popover names as able to reach it, over a real broker and extensions on disk.

const OTHER = 'https://not-a-real-origin.invalid'

function ctxWith (broker: ReturnType<typeof createBroker> | undefined, extensions?: ExtensionsApi): SubsystemContext {
  return { broker, extensions } as unknown as SubsystemContext
}

const NO_TRUST: SiteTrustSources = {
  isOriginServedFromCacheSync: () => false,
  pinCoverageFor: () => undefined,
  nameEvidenceFor: async () => undefined,
  levelOverrideFor: () => undefined,
  deliveryOverrideFor: () => undefined,
  localDdocHashFor: async () => undefined,
  providerVerdictFor: async () => mixedVerdict([{ status: 'off' }], true)
}

/** Only `list` is ever called (the extensions disclosure reads no other method of
 * `ExtensionsApi`) -- every other member is unused here on purpose. */
function fakeExtensions (entries: readonly InstalledExtension[]): ExtensionsApi {
  return { list: () => entries } as unknown as ExtensionsApi
}

function installedAt (path: string, name: string): InstalledExtension {
  return {
    id: 'fixture-extension-id-0000000000',
    name,
    version: '1.0.0',
    enabled: true,
    installedAt: 0,
    updatedAt: 0,
    source: { kind: 'unpacked', from: path },
    updater: { kind: 'none', reason: 'test fixture' },
    path,
    stripped: { permissions: [], optionalPermissions: [], declarativeNetRequest: undefined }
  }
}


describe('createSiteInfoController -- extensionsOnSite (the extensions disclosure)', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'orivon-site-info-ext-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  async function seededExtension (name: string): Promise<InstalledExtension> {
    const extDir = join(dir, name.toLowerCase().replace(/\s+/g, '-'))
    await mkdir(extDir, { recursive: true })
    await writeFile(join(extDir, 'manifest.json'), JSON.stringify({
      manifest_version: 3, name, version: '1.0.0', host_permissions: ['<all_urls>']
    }))
    return installedAt(extDir, name)
  }

  it('names a covering extension on an ordinary, never-registered origin', async () => {
    const extensions = fakeExtensions([await seededExtension('Ad Blocker')])
    const controller = createSiteInfoController(ctxWith(createBroker(baseDeps()), extensions), NO_TRUST)

    const info = await controller.siteInfoFor(OTHER)

    expect(info.extensionsOnSite).toEqual(['Ad Blocker'])
  })

  it('names a covering extension on a registered app too, alongside its capability rows', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ fs: { quotaBytes: 1024 } }))
    const extensions = fakeExtensions([await seededExtension('Ad Blocker')])
    const controller = createSiteInfoController(ctxWith(broker, extensions), NO_TRUST)

    const info = await controller.siteInfoFor(APP)

    expect(info.extensionsOnSite).toEqual(['Ad Blocker'])
    expect(info.capabilityRows.length).toBeGreaterThan(0)
  })

  it('names none for an app that runs in a partition of its own', async () => {
    const extensions = fakeExtensions([await seededExtension('Ad Blocker')])
    const controller = createSiteInfoController(ctxWith(createBroker(baseDeps()), extensions), {
      ...NO_TRUST,
      isOriginServedFromCacheSync: (origin) => origin === OTHER,
      hasOwnPartition: (origin) => origin === OTHER
    })

    const info = await controller.siteInfoFor(OTHER)

    expect(info.extensionsOnSite).toEqual([])
  })

  it('names a covering extension on an app the shell serves in the shared session, where websites run', async () => {
    const extensions = fakeExtensions([await seededExtension('Ad Blocker')])
    const controller = createSiteInfoController(ctxWith(createBroker(baseDeps()), extensions), {
      ...NO_TRUST,
      isOriginServedFromCacheSync: (origin) => origin === OTHER,
      hasOwnPartition: () => false
    })

    const info = await controller.siteInfoFor(OTHER)

    expect(info.extensionsOnSite).toEqual(['Ad Blocker'])
  })

  it('names none with no ctx.extensions published yet, rather than throwing', async () => {
    const controller = createSiteInfoController(ctxWith(createBroker(baseDeps())), NO_TRUST)

    const info = await controller.siteInfoFor(OTHER)

    expect(info.extensionsOnSite).toEqual([])
  })
})

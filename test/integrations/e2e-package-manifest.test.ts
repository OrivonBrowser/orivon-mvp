// A site whose manifest names a package (a reverse-DNS `id` and a `package` block with a summary, a description, a homepage, a picture and a
// page of its own) is added as any site is: the question is the same and the integrations it declares become rows. The manifest the browser
// pins is the one the site served, block included, so the description of the package is there for the pages that show it. A site whose `id`
// is no package name (a title) is added as before. The sites are the fixture of test/apps/integrations/fixture-protocol/ with the block laid over its manifest.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-package-manifest.test.ts
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { parseManifest } from '../../src/loader/manifest/manifest.js'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { bundleDirectory, outcome, startInstall } from './install-seam-support.js'
import { ORIGIN_A, ORIGIN_B, SITE_A, SITE_B } from './protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS * 2 + 240_000
const PACKAGE_NAME = 'com.example.fixture.prices'
const PACKAGE_BLOCK = {
  summary: 'Prices of the coins a site asks for',
  description: 'Reads prices from public feeds.\nNothing is sent anywhere else.',
  picture: 'banner.svg',
  gui: 'gui.html',
  homepage: 'https://example.com/prices'
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The fixture site's files with `package` laid over its manifest, the two files it names listed with the others. */
function packagedSiteFiles (): Record<string, string> {
  const files = fixtureProtocolSiteFiles({ appId: PACKAGE_NAME, protocolId: 'prices', protocolName: 'Price protocol', scheme: 'fixprices' })
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { assets: string[] }
  return {
    ...files,
    'banner.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="#4f46e5"/></svg>',
    'gui.html': '<!doctype html><title>Prices</title><p>The package\'s own page.</p>',
    '.well-known/orivon.json': JSON.stringify({ ...manifest, assets: [...manifest.assets, PACKAGE_BLOCK.picture, PACKAGE_BLOCK.gui], package: PACKAGE_BLOCK })
  }
}

/** The manifest a bundle directory holds, wherever under it the pinned file is. */
function pinnedManifest (userData: string, origin: string): unknown {
  const directory = bundleDirectory(userData, origin)
  const found = existsSync(directory) ? (readdirSync(directory, { recursive: true }) as string[]).find((path) => path.replaceAll('\\', '/').endsWith('.well-known/orivon.json')) : undefined
  return found === undefined ? undefined : JSON.parse(readFileSync(join(directory, found), 'utf8'))
}

it('[app:manifest-package-block-installs] a site whose manifest names a package and describes it is added as any site is, and its pinned manifest keeps the description; a site whose id is a title is added as before', async () => {
  await runPhase('package-manifest', async (check) => {
    const rig = await startRig({
      a: await withDeclaredTree(packagedSiteFiles()),
      b: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'Price Desk', protocolId: 'titled', protocolName: 'Titled protocol', scheme: 'fixtitled' }))
    }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE_A]: 'a', [SITE_B]: 'b' }, owners: ownedByPublisher(SITE_A, SITE_B) })
      const running = app
      await stubNativeDialogs(running)
      const userData = profileOf(running)

      await startInstall(running, ORIGIN_A)
      await waitQuestion(running, 90_000)
      await answerQuestion(running, 'Add to browser')
      const packaged = await outcome(running, 1)
      check(`the site that names a package is added (${JSON.stringify(packaged)})`, packaged.outcome === 'installed' && packaged.ids?.length === 1)

      const pinned = pinnedManifest(userData, ORIGIN_A)
      check('its manifest is pinned', pinned !== undefined)
      const read = parseManifest(pinned)
      check(`the pinned manifest reads, with the name as its id and the block as written (${JSON.stringify(read.ok ? read.manifest.package : read.reason)})`,
        read.ok && read.manifest.id === PACKAGE_NAME && JSON.stringify(read.manifest.package) === JSON.stringify(PACKAGE_BLOCK))

      await startInstall(running, ORIGIN_B)
      await waitQuestion(running, 90_000)
      await answerQuestion(running, 'Add to browser')
      const titled = await outcome(running, 2)
      check(`the site whose id is a title is added as before (${JSON.stringify(titled)})`, titled.outcome === 'installed' && titled.ids?.length === 1)
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

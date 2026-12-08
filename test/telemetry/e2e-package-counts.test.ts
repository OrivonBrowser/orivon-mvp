// The packages report of the opt-in usage statistics on a real launch, against a loopback stand-in for the server. A page whose origin the browser
// lists as Featured asks to add a package and the person adds it in the sheet; a page that is not Featured does the same for another. The report
// that follows names the first package only, in exactly the shape the server takes (installed, daysUsed), and not the second; removing the package
// reports it as not installed; and with no acceptance nothing is posted. "Featured" here is this computer's own loopback page, named to the build
// by the test seam `ORIVON_TEST_FEATURED_ORIGINS` (src/main/integrations/featured-origins.ts).
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/telemetry/e2e-package-counts.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { rowIds } from '../integrations/install-seam-support.js'
import { armInstall, askingPage, launchWithShelf, outcomeOf, pressInstall, pressMain, waitSheet } from '../integrations/page-install-support.js'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { startIngest, telemetryHomeFolder } from '../support/telemetry-ingest.js'
import { profileOf } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { NOTICE_VERSION } from '../../src/telemetry/consent.js'
import { PAYLOAD_SCHEMA } from '../../src/telemetry/disclosure.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 360_000
const HEX32 = /^[0-9a-f]{32}$/
const ACCEPTED = { state: 'accepted', atMs: Date.now(), noticeVersion: NOTICE_VERSION, source: 'welcome' }
const FEATURED_PACKAGE = 'com.example.featured.shelf'
const OTHER_PACKAGE = 'com.example.other.shelf'

const files = (id: string): Record<string, string> => ({
  'index.html': '<!doctype html><meta charset="utf-8"><title>shelf</title><body>shelf</body>',
  '.well-known/orivon.json': JSON.stringify({
    orivonApiVersion: 0, id, name: `Shelf ${id}`, version: '1.0.0', entry: 'index.html', capabilities: {}, package: { summary: 'A finder on a shelf' },
    integrations: [{ type: 'search', id: 'finder', name: `Finder ${id}`, url: 'https://finder.example/?q=%s' }]
  })
})

interface Report { readonly path: string, readonly body: Record<string, unknown> }

async function addPackage (app: ElectronApplication, chrome: Page, id: string, site: AppServer | undefined, address: string, sha256: string, packageId: string): Promise<AppServer> {
  const asking = await askingPage(app, chrome, id, site)
  await armInstall(asking.site, asking.view, { address, sha256, package: packageId })
  await pressInstall(asking.view)
  await pressMain(await waitSheet(app))
  expect((await outcomeOf(asking.site, asking.view, 1)).outcome).toBe('installed')
  return asking.site
}

it('reports a package added through a Featured page as installed with no day used, never one added through another page, and as not installed once removed', async () => {
  const ingest = await startIngest()
  const folder = await telemetryHomeFolder()
  await writeFile(join(folder.home, 'consent.json'), JSON.stringify(ACCEPTED), 'utf8')
  const featuredTree = await withDeclaredTree(files(FEATURED_PACKAGE))
  const otherTree = await withDeclaredTree(files(OTHER_PACKAGE))
  const gateway = await startFixtureGateway({ featured: featuredTree, other: otherTree })
  const bundleHash = (tree: Record<string, string>): string => (JSON.parse(tree['.well-known/orivon-ddoc.json'] as string) as { bundleHash: string }).bundleHash
  // The Featured page's origin is known before the shell starts, because the shell is told it at launch.
  const featuredSite = await startAppServer()
  const otherSite = await startAppServer()
  let app: ElectronApplication | undefined
  try {
    const launched = await launchWithShelf({ gateway }, [], undefined, {
      ORIVON_TELEMETRY: 'on',
      ORIVON_TELEMETRY_HOME: folder.home,
      ORIVON_TELEMETRY_URL: ingest.url,
      ORIVON_TELEMETRY_TICK_MS: '300',
      ORIVON_TELEMETRY_ASSUME_ACTIVE: '1',
      ORIVON_TEST_FEATURED_ORIGINS: featuredSite.origin
    })
    app = launched.app
    const reports = (): Report[] => ingest.requests.filter((request) => request.path === '/v1/packages')
    const lastPackages = (): Record<string, unknown> | undefined => (reports().at(-1)?.body['packages'] as Record<string, unknown> | undefined)

    // Nothing is installed from a store: no package report is sent, though statistics are on and the browser has sent its others.
    expect(await waitFor(() => ingest.requests.some((request) => request.path === '/v1/usage'), 30_000)).toBe(true)
    expect(reports()).toEqual([])

    // A page that is not Featured adds a package: the person has it, and the statistics know nothing of it.
    await addPackage(app, launched.chrome, 'packages-other', otherSite, `ipfs://${gateway.roots['other'] as string}`, bundleHash(otherTree), OTHER_PACKAGE)
    // A Featured page adds one: now the report names it.
    await addPackage(app, launched.chrome, 'packages-featured', featuredSite, `ipfs://${gateway.roots['featured'] as string}`, bundleHash(featuredTree), FEATURED_PACKAGE)
    expect(await waitFor(() => lastPackages()?.[FEATURED_PACKAGE] !== undefined, 60_000)).toBe(true)

    const report = reports().at(-1)?.body as Record<string, unknown>
    expect(Object.keys(report)).toEqual(['schema', 'installId', 'stream', 'version', 'period', 'packages'])
    expect(report).toMatchObject({ schema: PAYLOAD_SCHEMA, period: new Date().toISOString().slice(0, 7) })
    expect(report['installId']).toMatch(HEX32)
    expect(report['stream']).toMatch(HEX32)
    expect(lastPackages()).toEqual({ [FEATURED_PACKAGE]: { installed: true, daysUsed: 0 } })
    expect(Object.keys((lastPackages() as Record<string, Record<string, unknown>>)[FEATURED_PACKAGE] as object)).toEqual(['installed', 'daysUsed'])
    expect(JSON.stringify(ingest.requests)).not.toContain(OTHER_PACKAGE)
    expect(JSON.stringify(ingest.requests)).not.toContain('127.0.0.1')

    // Removing the package reports it as not installed for the rest of the month.
    const featuredRows = rowIds(profileOf(app)).filter((id) => id.startsWith(`https://${gateway.roots['featured'] as string}.ipfs.orivon`))
    expect(featuredRows).toHaveLength(1)
    await app.evaluate((_, id) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(id as string) }, featuredRows[0])
    expect(await waitFor(() => (lastPackages()?.[FEATURED_PACKAGE] as { installed?: boolean } | undefined)?.installed === false, 60_000)).toBe(true)
    expect(lastPackages()).toEqual({ [FEATURED_PACKAGE]: { installed: false, daysUsed: 0 } })
    expect(posted(ingest, '/v1/erase')).toEqual([])
  } finally {
    if (app !== undefined) await closeElectronApp(app)
    await featuredSite.close()
    await otherSite.close()
    await gateway.close()
    await ingest.close()
    await folder.remove()
  }
}, TEST_TIMEOUT_MS)

const posted = (ingest: { requests: Report[] }, path: string): Report[] => ingest.requests.filter((request) => request.path === path)

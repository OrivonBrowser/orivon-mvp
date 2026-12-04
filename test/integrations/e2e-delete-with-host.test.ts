// A site whose integration runs in the background, with no tab of the site open. The integration is the seal probe's page
// (test/apps/integrations/seal-probe/), installed past the one check an ordinary build still makes and started by the test
// build's seam. Settings > Web3sites does not call the site open for a host that runs for it, Export carries the browser
// storage it does not call left out, and Delete lists the integration, and with its box ticked removes the site's data and the
// integration, and ends the host: it stays gone past the supervisor's first restart, and a host of the same integration installed again reads nothing
// its predecessor stored.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-delete-with-host.test.ts
import AdmZip from 'adm-zip'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { deleteButton, exportButton, removeChoice } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { devGrant, grantRequest, manifestOf, openSettings } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { sealProbeSiteFiles } from '../apps/integrations/seal-probe/site.mjs'

const SITE = 'probesite.eth'
const ORIGIN = `https://${SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'probe') ?? ''
const TOKEN = 'kept-by-the-first-host'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
const OPEN_NOTE = 'Close this site\'s tabs to import or delete its data.'
/** Past the supervisor's first restart backoff (one second), so a host that came back would show. */
const PAST_RESTART_MS = 2_500

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function seam<T> (app: ElectronApplication, method: keyof IntegrationHostSeam, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevIntegrationHosting?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevIntegrationHosting
    if (found === undefined) throw new Error('the integration hosting seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

interface Facts { readonly url: string, readonly pid: number, readonly type: string, readonly storagePath: string | null }
interface Started { readonly ok: boolean, readonly reason?: string, readonly detail?: string }
interface Installed { readonly outcome: string }
interface Stores { readonly localStorage: string | null, readonly cookie: string | null, readonly indexedDB: string | null, readonly cacheStorage: string | null, readonly opfs: string | null, readonly databases: string[] }

const installedIds = (userData: string): string[] => [...new Set(readInstalledEntries(userData).map((entry) => entry.id))].sort()
const bundleDirectory = (userData: string): string => join(userData, 'integrations', 'bundles', originHash(ORIGIN))
const hostsOf = async (app: ElectronApplication): Promise<Facts[]> => await seam<Facts[]>(app, 'hosts')
const liveOf = async (app: ElectronApplication): Promise<string[]> => await seam<string[]>(app, 'live')

it('[app:ai-agent-plan-member-is-the-agents-alone] a site whose integration runs with no tab open is not open for Delete or Export, and Delete ends its host and removes what the host stored', async () => {
  await runPhase('delete-with-host', async (record) => {
    // Each result is also printed as it is made: a step that throws would otherwise take the earlier ones with it.
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[delete-with-host] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const folder = mkdtempSync(join(tmpdir(), 'orivon-host-delete-e2e-'))
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: await withDeclaredTree(sealProbeSiteFiles()) }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'v1' } })
      const running = app
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const chrome = findChrome(app)

      await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.host', 'Probe site')))
      const installed = await seam<Installed>(app, 'install', `${ORIGIN}/`, ['probe'])
      if (installed.outcome !== 'installed') throw new Error(`the integration was not installed: ${JSON.stringify(installed)}`)
      check(`the integration is installed (${JSON.stringify(installed)})`, installed.outcome === 'installed' && installedIds(userData).join() === `${ORIGIN}#probe`)
      check('no host runs until one is asked for: nothing starts hosts at launch', (await liveOf(app)).length === 0 && (await hostsOf(app)).length === 0)

      const started = await seam<Started>(app, 'start', PRINCIPAL)
      if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
      check(`its host starts with no tab of the site open (${JSON.stringify(started)})`, started.ok)
      const [host, ...others] = await hostsOf(app)
      check(`one host is alive, a view that is no window, at the declared entry, in a session of its own (${JSON.stringify(host)})`,
        others.length === 0 && host?.type === 'offscreen' && host.url === `${ORIGIN}/index.html` && host.storagePath !== null && (await liveOf(app)).join() === PRINCIPAL)
      const surface = await seam<{ type: string, keys: string[], version: unknown, provide: string, use: string }>(app, 'surface', PRINCIPAL)
      check(`the host page is handed the integration surface, with net and provideTunnel as the tunnel it is, and nothing else (${JSON.stringify(surface)})`,
        surface.type === 'object' && surface.keys.join() === 'condition,net,provide,provideTunnel,refusal,secrets,unavailable,use,version' && surface.version === 0 && surface.provide === 'function' && surface.use === 'function')
      check(`the host is no page and no history row: the tracker counts none at its origin and the profile's history holds nothing under it (${JSON.stringify([await seam(app, 'pagesAt', ORIGIN), await seam(app, 'historyUnder', ORIGIN)])})`,
        await seam<number>(app, 'pagesAt', ORIGIN) === 0 && (await seam<string[] | null>(app, 'historyUnder', ORIGIN))?.length === 0)
      const filled = await seam<{ filled?: boolean }>(app, 'call', PRINCIPAL, 'fillStores', TOKEN)
      const stored = await seam<Stores>(app, 'call', PRINCIPAL, 'readStores')
      check(`the host stored the token in the stores it reaches (${JSON.stringify(stored)})`, filled.filled === true && stored.localStorage === TOKEN && stored.indexedDB === TOKEN && stored.cacheStorage === TOKEN && stored.opfs === TOKEN)

      const settings = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(settings, 'Probe site')
      await row.locator('.w3s-actions').waitFor()
      const status = row.locator('.w3s-status')
      const save = exportButton(row)
      const remove = deleteButton(row)
      check('the site is not called open, and Export and Delete are offered', await save.isEnabled() && await remove.isEnabled() && (await status.textContent().catch(() => null)) !== OPEN_NOTE)

      const exported = join(folder, 'host-running.orivon-site.zip')
      await stubNativeDialogs(app, { save: exported })
      await save.click()
      check('Export carries the browser storage instead of leaving it out for an open site', await waitFor(async () => /^Exported to host-running\.orivon-site\.zip: .*browser storage/.test((await status.textContent().catch(() => null)) ?? ''), 60_000), String(await status.textContent().catch(() => null)))
      const manifest = JSON.parse(new AdmZip(exported).readAsText('orivon-export.json')) as { storage?: { leftOut?: string } }
      check(`the archive does not name the storage as left out (${JSON.stringify(manifest.storage)})`, manifest.storage !== undefined && manifest.storage.leftOut === undefined)

      await remove.click()
      const armed = row.locator('#w3s-armed-integrations')
      check('the first press arms Delete and lists the integration the site added', await waitFor(async () => /^Press again to delete\. The integrations and extensions .+ added to your browser stay there unless you tick them:$/.test((await armed.textContent().catch(() => null)) ?? '') && await removeChoice(row, 'Probe tunnel').isChecked() === false, 15_000), String(await armed.textContent().catch(() => null)))
      check('the first press ended nothing', (await liveOf(app)).join() === PRINCIPAL && installedIds(userData).length === 1)

      await removeChoice(row, 'Probe tunnel').check()
      await remove.click()
      check('the second press deletes: the row leaves the list', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Probe site' }).count() === 0, 60_000))
      check('the integration is gone from the registry, with the files it ran from', await waitFor(() => installedIds(userData).length === 0 && !existsSync(bundleDirectory(userData)), 15_000))
      check('its host has exited and the pool holds none', await waitFor(async () => (await liveOf(running)).length === 0 && (await hostsOf(running)).length === 0, 30_000))
      await new Promise<void>((resolve) => { setTimeout(resolve, PAST_RESTART_MS) })
      check('and it stays gone: the supervisor does not bring it back on its backoff', (await liveOf(app)).length === 0 && (await hostsOf(app)).length === 0)

      const again = await seam<Installed>(app, 'install', `${ORIGIN}/`, ['probe'])
      const restarted = await seam<Started>(app, 'start', PRINCIPAL)
      check(`the integration installed again starts a new host (${JSON.stringify([again, restarted])})`, again.outcome === 'installed' && restarted.ok && (await liveOf(app)).join() === PRINCIPAL)
      const empty = await seam<Stores>(app, 'call', PRINCIPAL, 'readStores')
      check(`and that host reads nothing the first one stored (${JSON.stringify(empty)})`, empty.localStorage === null && empty.cookie === null && empty.indexedDB === null && empty.cacheStorage === null && empty.opfs === null && !empty.databases.includes('probe'))
      check('the shell opened no native message box', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      rmSync(folder, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)

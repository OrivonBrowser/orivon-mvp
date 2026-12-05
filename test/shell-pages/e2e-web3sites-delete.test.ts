// Settings > Web3sites, the panel's data actions: Open folder and Delete. Delete removes a site's files, browser storage,
// permissions and offline copy after two presses, and only with no tab of the site open; a worker that still runs after
// its tab closed does not stop it, and its registration goes with the rest.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { afterAll, expect, it } from 'vitest'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { PROFILES } from '../../src/main/route/site-partition.js'
import { codePartition } from '../../src/main/verifier/verifier-requests.js'
import { referenceCid } from '../../src/protocols/swarm/reference.js'
import { partitionStoreKey } from '../../src/protocols/verifier-host/partition-key.js'
import { swarmChunkFile } from '../../src/protocols/verifier-host/swarm-chunk-files.js'
import { clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import { waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, deleteButton, folderButton, openedPaths, removeChoice, removeChoices, runningWorkerScopes, siteFolders, stubOpenPath, userDataOf, visitInNewTab } from '../support/web3site-data-support.js'
import { keptChunksBySpace, listSwarmNode, startSwarmNode } from '../support/swarm-fixture.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { gatewayEnv, keepOffline, keptSiteFiles, openSettings, startVerifierHost } from '../support/web3sites-kept-support.js'
import { runsAsApp } from '../web3/app-update-support.js'
import { pinPath, withDeclaredTree } from '../web3/first-visit-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 300_000
const ARMED = 'Click again to delete'

/** What a page of `origin` reads of the key its own script leaves, once the script has run in it. A page that is being replaced never answers, so a read that does not come back in time is no answer and is asked again. */
async function readVisited (app: ElectronApplication, origin: string): Promise<string | null> {
  let found: string | null = null
  const ran = await waitFor(async () => {
    found = await app.evaluate(async ({ webContents }, prefix: string) => {
      const page = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL().startsWith(prefix)).sort((a, b) => b.id - a.id)[0]
      if (page === undefined) return null
      try {
        return await Promise.race([
          page.executeJavaScript('document.body?.dataset.app === "ran" ? document.body.dataset.before : null') as Promise<string | null>,
          new Promise<null>((resolve) => { setTimeout(resolve, 2_500, null) })
        ])
      } catch {
        return null
      }
    }, origin)
    return found !== null
  }, 30_000)
  return ran ? found : null
}

/** The cookies of `host` in the session websites run in, by name: a kept site runs there, so its storage is what a Delete must take out of it. */
async function cookiesOfHost (app: ElectronApplication, host: string): Promise<Record<string, string>> {
  return await app.evaluate(async ({ session }, domain: string) => Object.fromEntries((await session.defaultSession.cookies.get({ domain })).map((cookie) => [cookie.name, cookie.value])), host)
}

/** Waits until the tab at `origin` is the app: a first visit shows the plain website until it is allowed, and the tab then reloads as the app, so a read or a reload before that lands on the page being replaced. */
async function runsAsAppTab (app: ElectronApplication, origin: string): Promise<boolean> {
  return await waitFor(async () => await runsAsApp(app, `${origin}/`), 30_000)
}

it('deletes a site kept offline: its pin, files and storage go, it leaves the list, and its next visit is a first visit', async () => {
  await runPhase('web3sites-delete-kept-offline', async (check) => {
    const files = keptSiteFiles('web3sites.delete.kept', 'Delete kept site', '1.0.0')
    files['app.js'] = 'document.body.dataset.app = "ran"; const before = localStorage.getItem("visited") ?? "none"; document.body.dataset.before = before; localStorage.setItem("visited", "1"); const seen = (document.cookie.match(/(?:^|; )befores=([^;]*)/) ?? [])[1]; document.cookie = "befores=" + (seen === undefined ? "" : seen + ".") + before + "; max-age=3600; path=/"'
    const gateway = await startFixtureGateway({ kept: await withDeclaredTree(files) })
    let app: ElectronApplication | undefined
    try {
      const started = await launchShell({ env: gatewayEnv(gateway.url) })
      app = started.app
      const running = app
      const chrome = started.chrome
      const userData = await startVerifierHost(running)
      const root = gateway.roots['kept'] as string
      const origin = `https://${root}.ipfs.orivon`
      await keepOffline(running, chrome, userData, root)
      check('the first visit\'s tab reloaded as the app', await runsAsAppTab(running, origin))
      // A kept site runs where websites run: the plain page of the first visit and the app the tab reloads as share one session, so the
      // app finds what the page stored. Each load adds what it found to a cookie, which a Delete has to take out of that session.
      check('the site ran on its first visit and had stored nothing', await readVisited(running, origin) !== null && await waitFor(async () => (await cookiesOfHost(running, `${root}.ipfs.orivon`))['befores']?.startsWith('none') === true, 30_000), JSON.stringify(await cookiesOfHost(running, `${root}.ipfs.orivon`)))
      await running.evaluate(({ webContents }, prefix: string) => { webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && contents.getURL().startsWith(prefix))?.reload() }, origin)
      check('its storage is there on a second load, so deleting it has something to remove', await waitFor(async () => await readVisited(running, origin) === '1', 30_000))
      check('its pin, its folder of kept files and its records are on disk', existsSync(pinPath(userData, origin)) && siteFolders(userData, origin).apps)
      await closeSiteTab(running, chrome, await activeTabId(chrome), origin)

      const page = await openSettings(running, chrome, '/apps')
      const row = await openWeb3site(page, 'Delete kept site')
      const remove = deleteButton(row)
      check('Delete is offered and enabled with no tab of the site open', await remove.isEnabled() && (await remove.textContent())?.includes('Delete') === true)
      await remove.click()
      check('the first press only arms it, and the site is still listed and still kept', await waitFor(async () => (await remove.textContent()) === ARMED) && existsSync(pinPath(userData, origin)))
      await remove.click()
      const left = await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Delete kept site' }).count() === 0, 30_000)
      check('the second press deletes: the row leaves the list', left, left ? undefined : `${await page.locator('.w3s-list').allInnerTexts().then((texts) => texts.join(' | '))} ${mainOutput(running).split('\n').filter((line) => line.includes('web3site-data') || line.includes('[broker]')).slice(-5).join(' / ')}`)
      const notice = page.locator('.w3s-list[data-list="kept"] .w3s-status')
      check('the list says what was deleted', (await notice.textContent())?.startsWith(`Deleted ipfs://${root}: its files, browser storage, permissions and offline copy.`) === true, String(await notice.textContent()))
      check('its pin is gone from disk', !existsSync(pinPath(userData, origin)))
      check('its kept files and its records are gone', !siteFolders(userData, origin).apps && !siteFolders(userData, origin).appData)
      check('its cookies are gone from the session websites run in', Object.keys(await cookiesOfHost(running, `${root}.ipfs.orivon`)).length === 0, JSON.stringify(await cookiesOfHost(running, `${root}.ipfs.orivon`)))

      // A first visit again: the question is put, and the site starts with nothing stored.
      await keepOffline(running, chrome, userData, root)
      check('its next visit put the first-visit question and kept it offline again', existsSync(pinPath(userData, origin)))
      check('its tab reloaded as the app', await runsAsAppTab(running, origin))
      check('the site starts with nothing stored: its storage went with it', await readVisited(running, origin) !== null && await waitFor(async () => (await cookiesOfHost(running, `${root}.ipfs.orivon`))['befores']?.startsWith('none') === true, 30_000), JSON.stringify(await cookiesOfHost(running, `${root}.ipfs.orivon`)))
      check('the shell logged no uncaught exception', !mainOutput(running).includes('uncaught exception'))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)

const WORKER = `
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
// Once its events are done the worker idles for about thirty seconds, running, after the page that woke it is closed.
self.addEventListener('message', () => {})
`

it('lets a worker that still runs after its tab closed stand, and removes its registration with the delete', async () => {
  await runPhase('web3sites-delete-service-worker', async (check) => {
    const server = await startAppServer({ '/sw.js': { type: 'text/javascript', body: WORKER } })
    const { app, chrome } = await launchShell()
    try {
      await grantApp(app, server.origin, appManifest('delete-worker', { fs: { quotaBytes: 1_048_576 } }), [{ capability: 'fs', patterns: [] }])
      const { view, tabId } = await visitInNewTab(app, chrome, `${server.origin}/`)
      const scope = await view.evaluate(async () => {
        const registration = await navigator.serviceWorker.register('/sw.js')
        const ready = await navigator.serviceWorker.ready
        ;(registration.active ?? ready.active)?.postMessage('hold')
        return registration.scope
      })
      check(`the site registered a worker (${scope})`, scope === `${server.origin}/`)
      await closeSiteTab(app, chrome, tabId, server.origin)
      check('the worker is listed as running although its tab is closed', await waitFor(async () => (await runningWorkerScopes(app)).includes(scope), 15_000), JSON.stringify(await runningWorkerScopes(app)))

      const page = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(page, 'Behaviour delete-worker')
      await row.locator('.w3s-actions').waitFor()
      check('Delete is enabled and no note asks for tabs to be closed: a worker alone does not hold the site', await deleteButton(row).isEnabled() && await row.locator('.w3s-status').count() === 0)
      await deleteButton(row).click()
      await waitFor(async () => (await deleteButton(row).textContent()) === ARMED)
      await deleteButton(row).click()
      check('the delete went through: the row left the list', await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour delete-worker' }).count() === 0, 30_000))

      // The browser's clearing removes the registration, so a page of the site that opens now finds no worker registered.
      // It does not show the running worker stopped: the harness attaches to workers, and an attached worker is never stopped as idle.
      const reopened = await visitInNewTab(app, chrome, `${server.origin}/`)
      const registrations = await reopened.view.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((registration) => registration.scope))
      check(`a page of the site that opens after the delete finds no worker registered (${JSON.stringify(registrations)})`, registrations.length === 0)
    } finally {
      await closeElectron(app)
      await server.close()
    }
  })
}, TEST_TIMEOUT_MS)

const NOTE = 'Close this site\'s tabs to import or delete its data.'

/** A record a newer version of Orivon wrote for `origin`: it names the integration, and holds a number this version cannot hold. */
const unreadable = (origin: string): string => `{"version":1,"grants":[{ "principal": "integration:${origin}#future", "origin": "${origin}", "declarationId": "future", "type": "teleport", "big": 12345678901234567890 }]}`

it('[app:site-delete-keeps-what-it-added-unless-ticked] lists the records of a site this version cannot read on its armed Delete, ticked, sets them aside with a copy when they stay ticked, and leaves them as written when unticked', async () => {
  await runPhase('web3sites-delete-kept-records', async (check) => {
    const server = await startAppServer()
    const { app, chrome } = await launchShell({
      seedProfile: (dir: string) => {
        mkdirSync(join(dir, 'integrations'), { recursive: true })
        writeFileSync(join(dir, 'integrations', 'grants.json'), unreadable(server.origin))
      }
    })
    try {
      const userData = await userDataOf(app)
      const grants = join(userData, 'integrations', 'grants.json')
      const before = readFileSync(grants, 'utf8')
      const copies = (): string[] => readdirSync(join(userData, 'integrations')).filter((name) => /^grants\.set-aside-\d+\.json$/.test(name))
      const manifest = appManifest('delete-kept-records', { fs: { quotaBytes: 1_048_576 } })
      await grantApp(app, server.origin, manifest, [{ capability: 'fs', patterns: [] }])
      const page = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(page, 'Behaviour delete-kept-records')
      await row.locator('.w3s-actions').waitFor()
      await deleteButton(row).click()
      await row.locator('#w3s-armed-integrations').waitFor()
      check(`the armed Delete lists the record, ticked at first (${JSON.stringify(await removeChoices(row))})`, JSON.stringify(await removeChoices(row)) === JSON.stringify(['1 record this version of Orivon cannot read (set aside, a copy kept)|ticked']))
      check('and says it copies grants.json first and takes back what the integration it holds was given', (await row.locator('#w3s-armed-kept').textContent() ?? '').startsWith('Orivon copies grants.json first, then sets it aside and takes back what the integrations it holds were given'))
      check('nothing is changed by the first press', readFileSync(grants, 'utf8') === before && copies().length === 0)

      // Unticked, the Delete spares the record, and says so.
      await removeChoice(row, 'cannot read').uncheck()
      check('unticked, the words say it stays as written', await waitFor(async () => (await row.locator('#w3s-armed-kept').textContent() ?? '').startsWith('It stays as written')))
      await deleteButton(row).click()
      check('the second press deletes the site', await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour delete-kept-records' }).count() === 0, 60_000))
      check('the record is still in grants.json as written, and no copy was made', readFileSync(grants, 'utf8') === before && copies().length === 0)

      // Ticked, the Delete sets it aside: a copy of the file first, then the record is gone from grants.json.
      await grantApp(app, server.origin, manifest, [{ capability: 'fs', patterns: [] }])
      const again = await openWeb3site(page, 'Behaviour delete-kept-records')
      await again.locator('.w3s-actions').waitFor()
      await deleteButton(again).click()
      await again.locator('#w3s-armed-integrations').waitFor()
      check('the box starts ticked again', JSON.stringify(await removeChoices(again)) === JSON.stringify(['1 record this version of Orivon cannot read (set aside, a copy kept)|ticked']))
      await deleteButton(again).click()
      check('the second press deletes the site', await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour delete-kept-records' }).count() === 0, 60_000))
      check('and the list names the record set aside', await waitFor(async () => (await page.locator('.w3s-list[data-list="permissions"] .w3s-status').first().textContent() ?? '').endsWith('Removed from your browser too: 1 record this version of Orivon cannot read, set aside.'), 15_000))
      check('grants.json no longer holds the record', await waitFor(() => !readFileSync(grants, 'utf8').includes('future'), 15_000))
      const kept = copies()
      check(`a copy of the file as it was is kept (${JSON.stringify(kept)})`, kept.length === 1 && readFileSync(join(userData, 'integrations', kept[0] as string), 'utf8') === before)
      check('the shell raised no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      await closeElectron(app)
      await server.close()
    }
  })
}, TEST_TIMEOUT_MS)

/** A row of installed.json a newer version of Orivon wrote for `origin`: a type this version does not know. */
const unreadableRow = (origin: string): string => JSON.stringify({ version: 1, entries: [{ id: `${origin}#future`, origin, type: 'teleport' }] })

it('[app:site-delete-keeps-what-it-added-unless-ticked] sets a row of installed.json this version cannot read aside with the Delete, after a copy of the file, and leaves nothing of the site across a restart', async () => {
  await runPhase('web3sites-delete-kept-rows', async (check) => {
    const server = await startAppServer()
    const first = await launchShell({
      seedProfile: (dir: string) => {
        mkdirSync(join(dir, 'integrations'), { recursive: true })
        writeFileSync(join(dir, 'integrations', 'installed.json'), unreadableRow(server.origin))
      }
    })
    let userData = ''
    try {
      const { app, chrome } = first
      userData = await userDataOf(app)
      const installed = join(userData, 'integrations', 'installed.json')
      const before = readFileSync(installed, 'utf8')
      const copies = (): string[] => readdirSync(join(userData, 'integrations')).filter((name) => /^installed\.set-aside-\d+\.json$/.test(name))
      const manifest = appManifest('delete-kept-rows', { fs: { quotaBytes: 1_048_576 } })
      await grantApp(app, server.origin, manifest, [{ capability: 'fs', patterns: [] }])
      const page = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(page, 'Behaviour delete-kept-rows')
      await row.locator('.w3s-actions').waitFor()
      await deleteButton(row).click()
      await row.locator('#w3s-armed-integrations').waitFor()
      check(`the armed Delete lists the row, ticked at first (${JSON.stringify(await removeChoices(row))})`, JSON.stringify(await removeChoices(row)) === JSON.stringify(['1 record this version of Orivon cannot read (set aside, a copy kept)|ticked']))
      check('and says it copies installed.json first', (await row.locator('#w3s-armed-kept').textContent() ?? '').startsWith('Orivon copies installed.json first, then sets it aside'))
      check('nothing is changed by the first press', readFileSync(installed, 'utf8') === before && copies().length === 0)
      await deleteButton(row).click()
      check('the second press deletes the site', await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour delete-kept-rows' }).count() === 0, 60_000))
      check('and the list names the row set aside', await waitFor(async () => (await page.locator('.w3s-list[data-list="permissions"] .w3s-status').first().textContent() ?? '').endsWith('Removed from your browser too: 1 record this version of Orivon cannot read, set aside.'), 15_000))
      check('installed.json no longer holds the row', await waitFor(() => !readFileSync(installed, 'utf8').includes('future'), 15_000))
      const kept = copies()
      check(`a copy of the file as it was is kept (${JSON.stringify(kept)})`, kept.length === 1 && readFileSync(join(userData, 'integrations', kept[0] as string), 'utf8') === before)
      check('the shell raised no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      await closeElectron(first.app, { keepProfile: true })
    }
    const second = await launchShell({ reuseProfile: userData })
    try {
      const installed = join(userData, 'integrations', 'installed.json')
      const owedFile = join(userData, 'integrations', 'releases-owed.json')
      check('after a restart installed.json holds no row of the site', !readFileSync(installed, 'utf8').includes('future'))
      check('and no release of the site is owed', !existsSync(owedFile) || !readFileSync(owedFile, 'utf8').includes(server.origin))
      const page = await openSettings(second.app, second.chrome, '/apps')
      check('and the site is not listed again', await page.locator('li.w3s-site', { hasText: 'Behaviour delete-kept-rows' }).count() === 0)
      check('the second shell raised no uncaught exception', !mainOutput(second.app).includes('uncaught exception'))
    } finally {
      await closeElectron(second.app)
      await server.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:site-delete-keeps-what-it-added-unless-ticked] lists only the record that names the site on its armed Delete, and leaves a record that names no site as written', async () => {
  await runPhase('web3sites-delete-kept-no-site', async (check) => {
    const server = await startAppServer()
    const noSite = '{ "type": "teleport", "note": "names nobody" }'
    const { app, chrome } = await launchShell({
      seedProfile: (dir: string) => {
        mkdirSync(join(dir, 'integrations'), { recursive: true })
        writeFileSync(join(dir, 'integrations', 'grants.json'), unreadable(server.origin).replace(']}', `,${noSite}]}`))
      }
    })
    try {
      const userData = await userDataOf(app)
      const grants = join(userData, 'integrations', 'grants.json')
      const before = readFileSync(grants, 'utf8')
      const copies = (): string[] => readdirSync(join(userData, 'integrations')).filter((name) => /^grants\.set-aside-\d+\.json$/.test(name))
      const manifest = appManifest('delete-kept-no-site', { fs: { quotaBytes: 1_048_576 } })
      await grantApp(app, server.origin, manifest, [{ capability: 'fs', patterns: [] }])
      const page = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(page, 'Behaviour delete-kept-no-site')
      await row.locator('.w3s-actions').waitFor()
      await deleteButton(row).click()
      await row.locator('#w3s-armed-integrations').waitFor()
      check(`the armed Delete lists one record, the one that names the site (${JSON.stringify(await removeChoices(row))})`, JSON.stringify(await removeChoices(row)) === JSON.stringify(['1 record this version of Orivon cannot read (set aside, a copy kept)|ticked']))
      check('nothing is changed by the first press', readFileSync(grants, 'utf8') === before && copies().length === 0)
      await deleteButton(row).click()
      check('the second press deletes the site', await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour delete-kept-no-site' }).count() === 0, 60_000))
      check('grants.json no longer holds the record that named the site', await waitFor(() => !readFileSync(grants, 'utf8').includes('future'), 15_000))
      check('and still holds the record that names no site, as written', readFileSync(grants, 'utf8').includes(noSite))
      const kept = copies()
      check(`a copy of the file as it was is kept (${JSON.stringify(kept)})`, kept.length === 1 && readFileSync(join(userData, 'integrations', kept[0] as string), 'utf8') === before)
      check('the shell raised no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      await closeElectron(app)
      await server.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('opens a site\'s folder, waits while a tab of the site is open, and deletes its files, storage and permissions after two presses', async () => {
  await runPhase('web3sites-delete-loopback', async (check) => {
    const first = await startAppServer()
    const second = await startAppServer()
    const { app, chrome } = await launchShell()
    try {
      const userData = await userDataOf(app)
      await stubOpenPath(app)
      const manifest = (id: string) => appManifest(id, { fs: { quotaBytes: 1_048_576 } })
      await grantApp(app, first.origin, manifest('delete-first'), [{ capability: 'fs', patterns: [] }])
      await grantApp(app, second.origin, manifest('delete-second'), [{ capability: 'fs', patterns: [] }])
      const site = await visitInNewTab(app, chrome, `${first.origin}/`)
      await pageCall(first, site.view, async () => {
        const orivon = (window as unknown as { orivon: { fs: { writeFile: (p: string, d: Uint8Array) => Promise<void> } } }).orivon
        await orivon.fs.writeFile('kept.txt', new TextEncoder().encode('hello'))
        localStorage.setItem('note', 'stored')
      })
      const folders = siteFolders(userData, first.origin)
      check('the site\'s files folder exists on disk once it wrote a file', folders.files)

      // A tab of the site is open: the panel says so and Delete waits.
      const page = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(page, 'Behaviour delete-first')
      check('while a tab of the site is open Delete is disabled and the note asks for its tabs to be closed', await waitFor(async () => (await row.locator('.w3s-status').textContent().catch(() => null)) === NOTE) && await deleteButton(row).isDisabled())

      // Open folder hands the site\'s own folder to the system, whatever is open.
      await folderButton(row).click()
      const expected = join(userData, 'app-data', originHash(first.origin), 'files')
      check('Open folder opened the site\'s files folder, and nothing else', await waitFor(async () => (await openedPaths(app)).length === 1) && (await openedPaths(app))[0] === expected, JSON.stringify(await openedPaths(app)))

      // The tab closes. The panel is not toggled: it reads the site again when the person comes back to Settings.
      await closeSiteTab(app, chrome, site.tabId, first.origin)
      const quiet = row
      check('with no tab open the note is gone and Delete is enabled, without the row being collapsed and opened again', await waitFor(async () => await quiet.locator('.w3s-status').count() === 0 && await deleteButton(quiet).isEnabled()))
      const remove = deleteButton(quiet)
      await remove.click()
      check('the first press arms Delete with the words and the label that say what goes', await waitFor(async () => (await remove.textContent()) === ARMED) && (await remove.getAttribute('aria-label'))?.startsWith('Click again to delete the files, browser storage, permissions and offline copy of') === true && (await remove.getAttribute('class'))?.includes('armed') === true)
      check('nothing is deleted by the first press', siteFolders(userData, first.origin).files && await page.locator('li.w3s-site', { hasText: 'Behaviour delete-first' }).count() === 1)
      await remove.click()
      check('the second press deletes: the row leaves the list', await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour delete-first' }).count() === 0, 30_000))
      const notice = page.locator('.w3s-list[data-list="permissions"] .w3s-status')
      check('the list says what was deleted', (await notice.textContent())?.startsWith(`Deleted ${first.origin}: its files, browser storage, permissions and offline copy.`) === true, String(await notice.textContent()))
      check('its files folder is gone from disk', !siteFolders(userData, first.origin).appData)
      check('the other site is still listed with its permission', await page.locator('li.w3s-site', { hasText: 'Behaviour delete-second' }).count() === 1)

      // Its permissions are gone and its storage is empty: it opens as a plain website that stored nothing.
      const reopenedTab = await visitInNewTab(app, chrome, `${first.origin}/`)
      const reopened = reopenedTab.view
      check('its local storage is empty', await reopened.evaluate(() => localStorage.getItem('note')) === null)
      const writes = await reopened.evaluate(async () => {
        const orivon = (window as unknown as { orivon?: { fs?: { writeFile?: (p: string, d: Uint8Array) => Promise<void> } } }).orivon
        if (orivon?.fs?.writeFile === undefined) return 'no fs'
        return await orivon.fs.writeFile('again.txt', new Uint8Array([1])).then(() => 'allowed', () => 'refused')
      })
      check(`it holds no permission any more: it cannot write a file (${writes})`, writes !== 'allowed')

      // A tab that opens after the panel was read is caught by main at the delete.
      await closeSiteTab(app, chrome, reopenedTab.tabId, first.origin)
      const stale = await openSettings(app, chrome, '/apps')
      const staleRow = await openWeb3site(stale, 'Behaviour delete-second')
      await staleRow.locator('.w3s-actions').waitFor()
      await waitFor(async () => await deleteButton(staleRow).isEnabled())
      await visitInNewTab(app, chrome, `${second.origin}/`)
      const press = async (): Promise<void> => { await deleteButton(staleRow).evaluate((button) => { (button as HTMLElement).click() }) }
      await press()
      await waitFor(async () => (await deleteButton(staleRow).textContent()) === ARMED)
      await press()
      check('main refuses the delete of a site that has a tab: the note shows, and the site is kept', await waitFor(async () => (await staleRow.locator('.w3s-status').textContent().catch(() => null)) === NOTE) && await stale.locator('li.w3s-site', { hasText: 'Behaviour delete-second' }).count() === 1)
      check('the shell logged no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      await closeElectron(app)
      await first.close()
      await second.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('disarms Delete after four seconds, and offers no folder to a site that keeps no files', async () => {
  await runPhase('web3sites-delete-arm-and-no-files', async (check) => {
    const gateway = await startFixtureGateway({ silent: await withDeclaredTree(keptSiteFiles('web3sites.delete.silent', 'Delete silent site', '1.0.0', {})) })
    let app: ElectronApplication | undefined
    try {
      const started = await launchShell({ env: gatewayEnv(gateway.url) })
      app = started.app
      const userData = await startVerifierHost(app)
      await keepOffline(app, started.chrome, userData, gateway.roots['silent'] as string, { asks: false })
      await closeSiteTab(app, started.chrome, await activeTabId(started.chrome), `https://${gateway.roots['silent'] as string}.ipfs.orivon`)
      const page = await openSettings(app, started.chrome, '/apps')
      const row = await openWeb3site(page, 'Delete silent site')
      const folder = folderButton(row)
      check('a site that keeps no files has Open folder disabled, with the reason as its title', await waitFor(async () => await folder.isDisabled()) && await folder.getAttribute('title') === 'This site keeps no files')
      const remove = deleteButton(row)
      await remove.click()
      check('Delete is armed after one press', await waitFor(async () => (await remove.textContent()) === ARMED))
      check('it disarms by itself', await waitFor(async () => (await remove.textContent())?.includes('Delete') === true && (await remove.getAttribute('class'))?.includes('armed') === false, 8_000))
      check('the site is still there after the window ended', await page.locator('li.w3s-site', { hasText: 'Delete silent site' }).count() === 1)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)

/** The CID of a raw block holding `text`: a pin the fixture node can be told it holds. */
async function pinnableCid (text: string): Promise<string> {
  return CID.createV1(0x55, await sha256.digest(new TextEncoder().encode(text))).toString()
}

it('lets go of the pins a site kept in the shared partition and in each profile\'s, and of no other site\'s', async () => {
  await runPhase('web3sites-delete-pins-in-profiles', async (check) => {
    const first = await startAppServer()
    const second = await startAppServer()
    const node = await startFixtureGateway({}, { features: 'add,pin' })
    const salt = 'cd'.repeat(32)
    const profiles = [undefined, ...PROFILES]
    const keyOf = (origin: string, profile: (typeof profiles)[number]): string => partitionStoreKey(salt, codePartition(origin, 0, profile))
    let app: ElectronApplication | undefined
    try {
      // The pins an earlier run left, as the browser would have recorded them: the node holds them under the key of each partition, and the verifier's record names both sites as having asked it to keep something.
      for (const profile of profiles) {
        node.holdPins(keyOf(first.origin, profile), [await pinnableCid(`first ${String(profile)} a`), await pinnableCid(`first ${String(profile)} b`)])
        node.holdPins(keyOf(second.origin, profile), [await pinnableCid(`second ${String(profile)}`)])
      }
      const started = await launchShell({
        env: { ...gatewayEnv(node.url), ORIVON_TEST_IPFS_NODE: node.url },
        seedProfile: (userDataDir) => {
          const dir = join(userDataDir, 'verifier')
          mkdirSync(dir, { recursive: true })
          writeFileSync(join(dir, 'ipfs-node-partition-salt.json'), JSON.stringify({ salt }))
          writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ generations: {}, kept: [first.origin, second.origin] }))
        }
      })
      app = started.app
      const { chrome } = started
      const userData = await startVerifierHost(app)
      const manifest = (id: string) => appManifest(id, { fs: { quotaBytes: 1_048_576 } })
      await grantApp(app, first.origin, manifest('delete-pins-first'), [{ capability: 'fs', patterns: [] }])
      await grantApp(app, second.origin, manifest('delete-pins-second'), [{ capability: 'fs', patterns: [] }])
      const held = (origin: string): number => profiles.reduce((count, profile) => count + node.pinsOf(keyOf(origin, profile)).length, 0)
      check('the node holds the seeded pins: two in each partition for one site and one for the other', held(first.origin) === 2 * profiles.length && held(second.origin) === profiles.length, `${String(held(first.origin))} ${String(held(second.origin))}`)

      const page = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(page, 'Behaviour delete-pins-first')
      await row.locator('.w3s-actions').waitFor()
      await deleteButton(row).click()
      await waitFor(async () => (await deleteButton(row).textContent()) === ARMED)
      await deleteButton(row).click()
      const left = await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour delete-pins-first' }).count() === 0, 30_000)
      check('the second press deletes: the row leaves the list', left)
      const notice = page.locator('.w3s-list[data-list="permissions"] .w3s-status')
      check('the list says what was deleted, with no step failing', (await notice.textContent())?.startsWith(`Deleted ${first.origin}: its files, browser storage, permissions and offline copy.`) === true, String(await notice.textContent()))
      for (const profile of profiles) check(`the node holds no pin of the site in ${profile === undefined ? 'the shared partition' : `the ${profile} profile's partition`}`, node.pinsOf(keyOf(first.origin, profile)).length === 0, JSON.stringify(node.pinsOf(keyOf(first.origin, profile))))
      for (const profile of profiles) check(`the other site's pin in ${profile === undefined ? 'the shared partition' : `the ${profile} profile's partition`} is still held`, node.pinsOf(keyOf(second.origin, profile)).length === 1)
      const recorded = JSON.parse(readFileSync(join(userData, 'verifier', 'code-partitions.json'), 'utf8')) as { kept?: string[] }
      check('the verifier no longer records the deleted site as keeping anything, and still records the other', JSON.stringify(recorded.kept) === JSON.stringify([second.origin]), JSON.stringify(recorded.kept))
      check('the shell logged no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await node.close()
      await first.close()
      await second.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('removes the Swarm chunk files an earlier build kept when the verifier starts, and a Delete of a site read through the package leaves none', async () => {
  await runPhase('web3sites-delete-swarm-chunks', async (check) => {
    const node = await startSwarmNode()
    const listing = await listSwarmNode()
    const salt = 'cd'.repeat(32)
    const pad = (letter: string): string => `const pad = '${letter.repeat(60_000)}'; document.body.dataset.app = String(pad.length)`
    const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}<script src="app.js"></script></body>`
    const first = node.addSite({ 'index.html': page('swarm delete first'), 'app.js': pad('a') })
    const second = node.addSite({ 'index.html': page('swarm delete second'), 'app.js': pad('b') })
    const originOf = (reference: string): string => `https://${referenceCid(reference)}.bzz.orivon`
    // What an earlier build left in the profile's verifier folder for the sites it read: the database of kept chunks of one salt, and its side files.
    const database = swarmChunkFile(salt)
    const leftovers = [database, `${database}-wal`, `${database}-shm`, `${database}-journal`]
    const neighbour = 'ipfs-node-partition-salt.json'
    let app: ElectronApplication | undefined
    try {
      const started = await launchShell({
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...listing.env },
        seedProfile: (userDataDir) => {
          const dir = join(userDataDir, 'verifier')
          mkdirSync(dir, { recursive: true })
          writeFileSync(join(dir, neighbour), JSON.stringify({ salt }))
          for (const name of leftovers) writeFileSync(join(dir, name), 'kept chunks of a site an earlier build read')
        }
      })
      app = started.app
      const { chrome } = started
      const userData = await startVerifierHost(app)
      const dir = join(userData, 'verifier')
      const chunkFiles = (): string[] => readdirSync(dir).filter((name) => name.startsWith('swarm-chunks-'))
      check('every leftover chunk file is gone once the verifier has started', await waitFor(() => chunkFiles().length === 0, 30_000), JSON.stringify(chunkFiles()))
      check('and the file beside them stays', existsSync(join(dir, neighbour)))
      const manifest = (id: string) => appManifest(id, { fs: { quotaBytes: 1_048_576 } })
      await grantApp(app, originOf(first), manifest('delete-swarm-first'), [{ capability: 'fs', patterns: [] }])
      await grantApp(app, originOf(second), manifest('delete-swarm-second'), [{ capability: 'fs', patterns: [] }])

      // What the reader's page verified is kept in its own storage under the space of the site that was read, a moment after the load: what the storage holds after each site was opened says which spaces are its.
      const keptAfterEach: Array<Record<string, number>> = []
      for (const [reference, title] of [[first, 'swarm delete first'], [second, 'swarm delete second']] as const) {
        await clickAddressBarRetrying(chrome, `bzz://${referenceCid(reference)}`)
        const opened = await waitForTab(chrome, { address: `bzz://${referenceCid(reference)}/`, title })
        check(`${title} loaded from the fixture node (${JSON.stringify(opened.info)})`, opened.ok)
        await new Promise((resolve) => setTimeout(resolve, 2_000))
        keptAfterEach.push(await keptChunksBySpace(started.app))
      }
      check('reading the two sites left no chunk file in the verifier folder', chunkFiles().length === 0, JSON.stringify(chunkFiles()))
      const keptBefore = keptAfterEach[1] ?? {}
      const firstSpaces = Object.keys(keptAfterEach[0] ?? {})
      const secondSpaces = Object.keys(keptBefore).filter((space) => !firstSpaces.includes(space))
      check(`the reader's page kept the chunks of each site under a space of its own (${JSON.stringify(keptBefore)})`, firstSpaces.length > 0 && secondSpaces.length > 0)

      // The second site is the page in front, so the first has no tab: Delete waits for none.
      const settings = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(settings, 'Behaviour delete-swarm-first')
      await row.locator('.w3s-actions').waitFor()
      await deleteButton(row).click()
      await waitFor(async () => (await deleteButton(row).textContent()) === ARMED)
      await deleteButton(row).click()
      check('the second press deletes: the row leaves the list', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Behaviour delete-swarm-first' }).count() === 0, 30_000))
      check('the verifier folder holds no chunk of the deleted site, or of any site', chunkFiles().length === 0, JSON.stringify(chunkFiles()))
      // The deleted site's space is retired: it has no row left in the reader's storage, and the other site's space holds every row it held.
      const goneFirst = await waitFor(async () => { const rows = await keptChunksBySpace(started.app); return firstSpaces.every((space) => rows[space] === undefined) }, 30_000)
      const keptAfter = await keptChunksBySpace(started.app)
      check(`Delete dropped every kept chunk of the deleted site's space (${JSON.stringify(keptAfter)})`, firstSpaces.length > 0 && goneFirst)
      check(`and left the other site's rows as they were (${JSON.stringify(keptAfter)} against ${JSON.stringify(keptBefore)})`, secondSpaces.length > 0 && secondSpaces.every((space) => keptAfter[space] === keptBefore[space]))
      const queued = JSON.parse(readFileSync(join(userData, 'verifier', 'code-partitions.json'), 'utf8')) as { chunks?: string[] }
      check('what Delete queued for the verifier is handed over: nothing waits', (queued.chunks ?? []).length === 0, JSON.stringify(queued.chunks))
      check('the shell logged no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await node.close()
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

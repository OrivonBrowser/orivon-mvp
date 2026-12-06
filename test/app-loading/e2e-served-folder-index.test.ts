// An installed multi-page site (a static export, or folders written by hand) is opened at a folder's address and shows
// that folder's own index.html, as its first visit over IPFS did: `/about/` answers with `about/index.html`, and `/about`
// is sent to `/about/` so the page's relative URLs resolve against its folder. A single-page site, which pins no such
// file, still gets its entry for a navigation to an unknown route and a denial for a request that is not a navigation.
// Only pinned files are answered: a folder with no pinned index.html and a file on disk that is not pinned stay 404.
//
// RUN THIS WITH: npm run test:e2e, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-loading/e2e-served-folder-index.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { clickAddressBarRetrying, closeElectronApp, runPhase, shownOnIpfs, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { nodeLoaderStorage } from '../../src/loader/cache/node-storage.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import type { Manifest } from '../../src/contracts/index.js'

const MULTI = 'https://served-folder-index-e2e.orivon.test'
const SINGLE = 'https://served-folder-index-spa-e2e.orivon.test'
const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const manifestOf = (name: string): Manifest => ({ orivonApiVersion: 0, id: `app.orivon.${name}`, name, version: '1.0.0', entry: 'index.html', capabilities: {} })

const page = (title: string, body: string): Uint8Array => encode(`<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`)
/** Names the path it was fetched from: only the folder's own address makes a relative `page.js` read this one. */
const FOLDER_SCRIPT = encode("document.getElementById('h').dataset.ran = new URL(document.currentScript.src).pathname")
const MULTI_FILES: Record<string, Uint8Array> = {
  '/index.html': page('folder index home', '<h1>home</h1>'),
  '/about/index.html': page('folder index about', '<h1 id="h">about</h1><script src="page.js"></script>'),
  '/about/page.js': FOLDER_SCRIPT,
  '/about/team/index.html': page('folder index team', '<h1 id="h">team</h1><script src="page.js"></script>'),
  '/about/team/page.js': FOLDER_SCRIPT,
  '/docs/readme.txt': encode('a folder that pins files and no index.html')
}
const SINGLE_FILES: Record<string, Uint8Array> = {
  '/index.html': page('single page fixture', '<p id="route"></p><script src="/app.js"></script>'),
  '/app.js': encode("document.getElementById('route').textContent = location.pathname")
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Types `typed` into the address bar and waits for the tab to land on `landed` with `title`; the view that shows it. */
async function openAt (app: ElectronApplication, typed: string, landed: string, title: string): Promise<ReturnType<typeof findChrome>> {
  await waitFor(async () => await shellWindowCount(app) === 2)
  const chrome = findChrome(app)
  await waitForAddressBarStable(chrome)
  await clickAddressBarRetrying(chrome, typed)
  const tab = await waitForTab(chrome, { address: shownOnIpfs(landed), title })
  if (!tab.ok) throw new Error(`typing ${typed} did not land on ${landed} titled "${title}": ${JSON.stringify(tab.info)}`)
  expect(await waitFor(() => findViewShowing(app, chrome, landed) !== undefined)).toBe(true)
  return findViewShowing(app, chrome, landed) as ReturnType<typeof findChrome>
}

/** What this document's served policy refuses: an image from a host the site was not granted, as the CSP reports it. */
async function refusedImages (view: ReturnType<typeof findChrome>): Promise<string[]> {
  return await evaluateRetrying(view, async () => {
    const seen: string[] = []
    document.addEventListener('securitypolicyviolation', (event) => { seen.push(`${event.violatedDirective} <- ${event.blockedURI}`) })
    await new Promise<void>((resolve) => { const img = new Image(); img.onload = () => { resolve() }; img.onerror = () => { resolve() }; img.src = 'https://elsewhere.orivon.test/x.png' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    return seen
  })
}

/** Where the folder's page stands and the path its relative `page.js` named, read once that script ran: a tab shows the page's title before the body's script is fetched. */
async function folderPage (view: ReturnType<typeof findChrome>): Promise<{ path: string, search: string, ran: string | undefined }> {
  const read = async (): Promise<{ path: string, search: string, ran: string | undefined }> => await evaluateRetrying(view, () => ({ path: location.pathname, search: location.search, ran: document.getElementById('h')?.dataset['ran'] }))
  await waitFor(async () => (await read()).ran !== undefined)
  return await read()
}

/** What a `fetch` of `path` from the open page sees: its final status, whether a redirect led there, and the body's first words. */
async function fetched (view: ReturnType<typeof findChrome>, path: string): Promise<{ status: number, redirected: boolean, text: string }> {
  return await view.evaluate(async (target: string) => {
    const response = await fetch(target)
    return { status: response.status, redirected: response.redirected, text: (await response.text()).slice(0, 200) }
  }, path)
}

it('[app:installed-site-folder-answers-with-its-index] [app:installed-single-page-site-answers-an-unknown-route-with-its-entry] an installed site answers a folder with that folder\'s own index.html, a folder without the slash is sent to its slash form, and a single-page site still gets its entry for an unknown route', async () => {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  try {
    await runPhase('installed site folders', async (check) => {
      for (const [origin, name, files] of [[MULTI, 'served-folder-index-e2e', MULTI_FILES], [SINGLE, 'served-folder-index-spa-e2e', SINGLE_FILES]] as const) {
        const served = await serveApp(app, origin, manifestOf(name), null, files)
        check(`the fixture at ${origin} is pinned and registered for serving (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)`, served.granted && served.registered, JSON.stringify(served))
        if (!served.registered) throw new Error('dev hooks missing -- was this built via scripts/build/build-e2e.mjs?')
      }
      // On disk under the site's own folder and not pinned: nothing may answer for it.
      const userDataDir = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      await nodeLoaderStorage(userDataDir).writeAsset(MULTI, '/draft/index.html', page('folder index draft', '<h1>never pinned</h1>'))

      const about = await openAt(app, `${MULTI}/about/`, `${MULTI}/about/`, 'folder index about')
      const folder = await folderPage(about)
      check('/about/ shows about/index.html, and its relative page.js was read from the folder', folder.path === '/about/' && folder.ran === '/about/page.js', JSON.stringify(folder))

      const direct = await refusedImages(about)
      check('CONTROL: the folder\'s page opened at its own address refuses an image from a host the site was not granted', direct.some((entry) => entry.startsWith('img-src')), JSON.stringify(direct))

      const bare = await openAt(app, `${MULTI}/about`, `${MULTI}/about/`, 'folder index about')
      const sent = await folderPage(bare)
      check('/about is sent to /about/, shows the same page, and its relative page.js was read from the folder', sent.path === '/about/' && sent.ran === '/about/page.js', JSON.stringify(sent))
      const viaRedirect = await refusedImages(bare)
      check('the page reached through the /about redirect refuses the same image under the same served CSP', JSON.stringify(viaRedirect) === JSON.stringify(direct), JSON.stringify({ direct, viaRedirect }))

      const team = await openAt(app, `${MULTI}/about/team?from=bar`, `${MULTI}/about/team/?from=bar`, 'folder index team')
      const nested = await folderPage(team)
      check('a nested folder without its slash is sent to its slash form with the query kept', nested.path === '/about/team/' && nested.search === '?from=bar' && nested.ran === '/about/team/page.js', JSON.stringify(nested))

      const viaFetch = await fetched(team, '/about')
      // The status of a fetch that followed a redirect reads 302 here, as for the root's redirect (the loader's own notes say why); the body is the page.
      check('a fetch of /about follows the same redirect and reads the folder\'s page', viaFetch.redirected && viaFetch.text.includes('folder index about'), JSON.stringify(viaFetch))
      const pinnedFile = await fetched(team, '/about/index.html')
      check('the exact path of the same file still answers as itself', pinnedFile.status === 200 && !pinnedFile.redirected && pinnedFile.text.includes('folder index about'), JSON.stringify(pinnedFile))
      for (const path of ['/docs/', '/docs', '/draft/', '/draft', '/about/missing/']) {
        const answer = await fetched(team, path)
        check(`${path} is refused: no pinned index.html answers for it`, answer.status === 404 && !answer.text.includes('never pinned'), JSON.stringify(answer))
      }

      const home = await openAt(app, `${MULTI}/`, `${MULTI}/`, 'folder index home')
      check('the root is still the entry', (await evaluateRetrying(home, () => location.pathname)) === '/', '')

      const route = await openAt(app, `${SINGLE}/inbox/42`, `${SINGLE}/inbox/42`, 'single page fixture')
      const shown = await evaluateRetrying(route, () => document.getElementById('route')?.textContent)
      check('a single-page site answers a navigation to an unknown route with its entry', shown === '/inbox/42', String(shown))
      const slash = await openAt(app, `${SINGLE}/inbox/`, `${SINGLE}/inbox/`, 'single page fixture')
      check('and one to an unknown folder', (await evaluateRetrying(slash, () => document.getElementById('route')?.textContent)) === '/inbox/', '')
      for (const path of ['/inbox/42', '/inbox/', '/inbox']) {
        const answer = await fetched(slash, path)
        check(`a fetch of ${path} is still refused, as it is not a navigation`, answer.status === 404 && !answer.text.includes('single page fixture'), JSON.stringify(answer))
      }
    })
  } finally {
    await closeElectronApp(app)
  }
}, 240_000)

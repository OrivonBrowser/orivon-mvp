// What a spec that reads a page by its address reads when the page's own script has moved that address: the page whose document was loaded from the address, and no
// other. built-site-support.ts is what e2e-built-site-folder.test.ts and e2e-dev-site.test.ts read their pages with; a client-side router replaces the address after
// the document loaded (`history.replaceState`), and the page is still the one that was loaded from the address the spec typed. A document committed at another address
// (a typed address, a script's own `location.replace`) is another page, and the first address then reads no page, however the tab's address came to be.
//
// Four fixture pages in test/fixtures/moved-address/, one tab, each step a check of its own:
//   (a) typed /moves.html: its script replaces the tab's address with /other.html. The page loaded from /moves.html reads its title and marker, the tab is at /other.html, the
//       browser's page of that tab is found by /moves.html, a message about the read names both addresses, and /other.html reads no page: no document was loaded from there.
//   (b) typed /other.html: a new document at the address the first page had moved to reads as itself, and /moves.html reads no page, which a message says.
//   (c) typed /leaves.html: its script loads /third.html. /third.html reads as itself, and /leaves.html reads no page.
//
// RUN THIS WITH: npm run test:e2e, or directly:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-loading/e2e-page-read-moved-address.test.ts
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { launchShell } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { readPage, serveFolder, startConsoleCapture, tabAddressOf, viewOfPage, waitForPage, whereRead } from './built-site-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'moved-address')
const TEST_TIMEOUT_MS = 180_000
const PAGE_WAIT_MS = 15_000

it('reads the page whose document was loaded from an address after its own script moved the address, and reads no page there once another document replaced it', async () => {
  const server = await serveFolder({ dir: FIXTURES, withManifest: false })
  const at = (file: string): string => `${server.origin}/${file}`
  const { app, chrome } = await launchShell()
  try {
    await startConsoleCapture(app)

    await runPhase('a page whose own script moved its address', async (check) => {
      const typed = async (file: string, marker: string, from = file): Promise<Awaited<ReturnType<typeof waitForPage>>> => {
        await clickAddressBarRetrying(chrome, at(file))
        return await waitForPage(app, at(from), (state) => state.marker === marker, PAGE_WAIT_MS)
      }
      const reads = async (file: string): Promise<string | undefined> => {
        const state = await readPage(app, at(file))
        return state === undefined ? undefined : JSON.stringify({ title: state.title, marker: state.marker })
      }
      const shown = (read: string | undefined): string => read ?? 'no page'

      const moves = await typed('moves.html', 'moved')
      check(`(a) the page loaded from /moves.html is titled "Moves its own address" (read ${JSON.stringify(moves?.title)})`, moves?.title === 'Moves its own address')
      check(`(a) it shows its marker "moved" (read ${JSON.stringify(moves?.marker)})`, moves?.marker === 'moved')
      const moved = await waitFor(async () => await tabAddressOf(app, at('moves.html')) === at('other.html'))
      check(`(a) its script replaced the tab's address with /other.html (the tab is at ${String(await tabAddressOf(app, at('moves.html')))})`, moved)
      const said = await whereRead(app, at('moves.html'), true)
      check(`(a) a message about the read names the address the document was loaded from and the one the tab is at now (${JSON.stringify(said)})`, said === `; the document was loaded from ${at('moves.html')} and the tab is now at ${at('other.html')}`)
      const view = await viewOfPage(app, chrome, at('moves.html')).then((page) => page.url(), (error: unknown) => String(error))
      check(`(a) the page of the browser that shows the tab is found by the address its document was loaded from (${view})`, view === at('other.html'))
      const there = await reads('other.html')
      check(`(a) /other.html reads no page, since no document was loaded from there (read ${shown(there)})`, there === undefined)

      const other = await typed('other.html', 'another')
      check(`(b) a new document at /other.html is the page titled "Another page" with its marker "another" (read ${JSON.stringify({ title: other?.title, marker: other?.marker })})`, other?.title === 'Another page' && other.marker === 'another')
      const first = await reads('moves.html')
      check(`(b) /moves.html reads no page: its document was replaced by another one (read ${shown(first)})`, first === undefined)
      const gone = await whereRead(app, at('moves.html'), false)
      check(`(b) a message about that read says no tab's document was loaded from there (${JSON.stringify(gone)})`, gone === `; no tab's document was loaded from ${at('moves.html')}`)

      const third = await typed('leaves.html', 'third', 'third.html')
      check(`(c) the document loaded from /third.html is titled "A third page" with its marker "third" (read ${JSON.stringify({ title: third?.title, marker: third?.marker })})`, third?.title === 'A third page' && third.marker === 'third')
      const left = await reads('leaves.html')
      check(`(c) /leaves.html reads no page: its script loaded another document (read ${shown(left)})`, left === undefined)
    })
  } finally {
    await closeElectronApp(app)
    await server.close()
  }
}, TEST_TIMEOUT_MS)

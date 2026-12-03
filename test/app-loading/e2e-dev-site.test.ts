// A site under development, opened in the real shell: an address on this computer where a dev server answers the way a developer's own tooling makes it answer (pages that
// announce the site's manifest, the manifest, the hot-reload socket), typed into the bar as a developer types it. This proves from the outside that the pages the tooling
// serves run once the person has accepted the site, where the same pages go dead under the policy of a registered site if their scripts were written into them, and that
// the developer's edit-and-see loop keeps working afterwards.
//
// Two phases, each failing on its own:
//   1. The address is typed into the bar. The page runs while the question is open (nothing is enforced before the answer), the real question is answered with its accepting
//      button, the tab becomes a registered site's, every page shows its title and its full marker again (every script of the page ran under that policy), the console
//      holds no policy refusal, and one granted call of the manifest's capability answers.
//   2. With the page open, the project's source is changed by the command given for it. The page shows the new text without the spec opening an address, is still a
//      registered site's page with its marker, the console holds no policy refusal after the change, and the document is the one it was (a hot update) or a new one
//      (the dev server reloaded the page), as the expectation says.
//
// A page is read as the one whose document was loaded from the address the spec opened (built-site-support.ts, proven by e2e-page-read-moved-address.test.ts): a page
// whose own script replaced its address afterwards, as a router does, is still that page, and a message names both addresses when they differ.
//
// Opt-in, since the address and the project behind it are made outside this repository: it runs only when the first two are set, and is reported as skipped, with the reason
// in its name, otherwise.
//   ORIVON_DEV_SITE_URL     an address on this computer that serves a site under development (`http://127.0.0.1:<port>`); it must answer `/.well-known/orivon.json`
//   ORIVON_DEV_SITE_EXPECT  a JSON file { "pages": [{ "path": "/", "title": "...", "marker": "..." }, ...], "hot": { "before": "...", "after": "...", "document": "kept" } }; `hot`
//                           is for phase 2: a text the page shows, and the text it shows once the change is made
//   ORIVON_DEV_SITE_EDIT    optional: a shell command that makes that change in the project's source; with `hot` in the expectation it runs in phase 2, and neither alone is accepted
//   ORIVON_DEV_SITE_UNDO    optional: a shell command that puts the source back; it runs after phase 2 whatever came of it
// The loopback origin must ask as in an ordinary run, so the launch sets `ORIVON_DEV_ORIGINS=0`. A tab "runs under the policy of a registered site" when an inline script
// written into its document is refused, which the spec tries in the page: a dev server may replace `window.fetch` itself, so the routed fetch does not tell the two apart.
//
//   node scripts/build/build-e2e.mjs && ORIVON_DEV_SITE_URL=<address> ORIVON_DEV_SITE_EXPECT=<file> node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-loading/e2e-dev-site.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { launchShell } from '../support/qa-helpers.js'
import { answerAccepting, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { MANIFEST_PATH, callOnSite, consoleOf, setPhase, startConsoleCapture, viewOfPage, violationsIn, whereRead } from './built-site-support.js'
import { developmentSiteAt, devExpectationAt, keepOnWindow, readShown, runShell, waitForDevPage, waitForText, withoutProbe } from './dev-site-support.js'
import type { DevPage } from './dev-site-support.js'

const ADDRESS = process.env['ORIVON_DEV_SITE_URL'] ?? ''
const EXPECT = process.env['ORIVON_DEV_SITE_EXPECT'] ?? ''
const EDIT = process.env['ORIVON_DEV_SITE_EDIT'] ?? ''
const UNDO = process.env['ORIVON_DEV_SITE_UNDO'] ?? ''
const NOT_RUN = ADDRESS === '' || EXPECT === ''
  ? 'set ORIVON_DEV_SITE_URL to the address where the site under development answers and ORIVON_DEV_SITE_EXPECT to the JSON of what its pages should show'
  : undefined

afterAll(async () => {
  if (NOT_RUN === undefined) expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = 600_000
const PAGE_WAIT_MS = 45_000
const CHANGE_WAIT_MS = 60_000
const COMMAND_WAIT_MS = 120_000

type Check = (name: string, pass: boolean, detail?: string) => void
type Page = ReturnType<typeof devExpectationAt>['pages'][number]

/** The `fs` call a granted page makes: one write and the read of it, as a script the page loaded itself (`window.orivon` answers no other). */
const FS_CALL = async (): Promise<string> => {
  const orivon = (globalThis as unknown as { orivon: { fs: { writeFile: (path: string, data: Uint8Array) => Promise<void>, readFile: (path: string) => Promise<Uint8Array> } } }).orivon
  await orivon.fs.writeFile('dev-site-proof.txt', new TextEncoder().encode('proof'))
  return new TextDecoder().decode(await orivon.fs.readFile('dev-site-proof.txt'))
}

const title = NOT_RUN === undefined
  ? 'opens a site under development the way a developer does, runs its pages under the policy of a registered site, answers a granted call, and shows a change made to the source without a new address'
  : `skipped: ${NOT_RUN}`
const test = NOT_RUN === undefined ? it : it.skip

test(title, async () => {
  const expected = devExpectationAt(EXPECT)
  const hot = expected.hot
  if ((hot === undefined) !== (EDIT === '')) throw new Error('ORIVON_DEV_SITE_EDIT and the "hot" of the expectation go together: set both or neither')
  const server = developmentSiteAt(ADDRESS)
  const first = expected.pages[0] as Page
  const at = (page: Page): string => `${server.origin}${page.path}`
  const stopped: string[] = []
  const { app, chrome } = await launchShell({ env: { ORIVON_DEV_ORIGINS: '0' } })

  /** A phase that fails is named and the next one still runs, so a run that fails on one thing says it fails on that and nothing else. */
  const phase = async (label: string, work: (check: Check) => Promise<void>): Promise<void> => {
    try {
      await runPhase(label, work)
    } catch (error) {
      stopped.push(label)
      console.error(`PHASE STOPPED: ${label}: ${error instanceof Error ? error.message.split('\n')[0] ?? '' : String(error)}`)
    }
  }

  /** Checks the title and marker of the page loaded from `at(page)`; a message says where the tab is when the page's own script moved the address. */
  const shows = async (check: Check, label: string, page: Page, state: DevPage | undefined): Promise<void> => {
    const where = await whereRead(app, at(page), state !== undefined)
    check(`${label} ${page.path} runs under the policy of a registered site and is titled "${page.title}" (read ${JSON.stringify({ policy: state?.policy, title: state?.title })}${where})`, state?.policy === true && state.title === page.title)
    check(`${label} ${page.path} shows its full marker "${page.marker}": every script of the page ran (read ${JSON.stringify(state?.marker)}${where})`, state?.marker === page.marker)
  }

  try {
    await stubNativeDialogs(app)
    await startConsoleCapture(app)

    await phase('a site under development opened the way a developer does', async (check) => {
      let manifest: { capabilities?: Record<string, unknown> } | undefined
      let answered = ''
      try {
        const reply = await fetch(`${server.origin}${MANIFEST_PATH}`)
        answered = `${String(reply.status)} ${reply.headers.get('content-type') ?? ''}`
        manifest = reply.status === 200 ? await reply.json() as { capabilities?: Record<string, unknown> } : undefined
      } catch (error) {
        answered = error instanceof Error ? error.message : String(error)
      }
      check(`(a) the address answers ${MANIFEST_PATH} with a manifest that asks for the fs capability the call below makes (${answered}; ${JSON.stringify(Object.keys(manifest?.capabilities ?? {}))})`, typeof manifest?.capabilities?.['fs'] === 'object')
      await setPhase(app, 'asking')
      await clickAddressBarRetrying(chrome, at(first))
      const asked = await readQuestion(await waitQuestion(app, PAGE_WAIT_MS))
      check(`(b) the real question is asked for the loopback origin (${asked.origin})`, asked.origin.includes(new URL(server.origin).host))
      const before = await waitForDevPage(app, at(first), (state) => state.marker === first.marker, PAGE_WAIT_MS)
      check(`(b) while the question is open the page runs, so ${first.path} shows its full marker "${first.marker}" (read ${JSON.stringify(before?.marker)})`, before?.marker === first.marker)
      check(`(b) while the question is open the tab does not yet run under a registered site's policy (read ${JSON.stringify(before?.policy)})`, before?.policy === false)
      await setPhase(app, 'granted')
      await answerAccepting(app, PAGE_WAIT_MS)
      const registered = await waitForDevPage(app, at(first), (state) => state.policy && state.marker === first.marker, PAGE_WAIT_MS)
      check(`(b) answering it turns the tab into a registered site's: an inline script written into the page is now refused (read ${JSON.stringify(registered?.policy)})`, registered?.policy === true)
      for (const page of expected.pages) {
        if (page !== first) await clickAddressBarRetrying(chrome, at(page))
        await shows(check, '(c)', page, await waitForDevPage(app, at(page), (state) => state.policy && state.title === page.title && state.marker === page.marker, PAGE_WAIT_MS))
      }
      const violations = violationsIn(withoutProbe(await consoleOf(app, server.origin)))
      check(`(d) the console holds no policy violation (${JSON.stringify(violations)})`, violations.length === 0)
      const last = expected.pages[expected.pages.length - 1] as Page
      let called: unknown
      try {
        called = await callOnSite(await viewOfPage(app, chrome, at(last)), server, FS_CALL)
      } catch (error) {
        called = `the call did not answer: ${error instanceof Error ? error.message : String(error)}`
      }
      check(`(e) one granted call of the manifest's capability answers: fs wrote a file and read it back (${JSON.stringify(called)})`, called === 'proof')
      check(`(f) no native message box was opened (${JSON.stringify(await noNativeDialogs(app))})`, (await noNativeDialogs(app)).length === 0)
    })

    if (hot !== undefined) {
      await phase('a change made to the source while the page is open reaches the page', async (check) => {
        const url = at(first)
        const opened = await waitForText(app, url, (text) => text.includes(hot.before) && !text.includes(hot.after), PAGE_WAIT_MS)
        check(`(a) the page shows "${hot.before}" and not "${hot.after}" before the change (read ${JSON.stringify(opened.shown?.text.slice(0, 120))})`, opened.ok)
        check('(a) the spec could put a value on the page\'s window for the change to leave alone', await keepOnWindow(app, url))
        const origin = (await readShown(app, url))?.origin
        await setPhase(app, 'changed')
        try {
          const edited = await runShell(EDIT, COMMAND_WAIT_MS)
          check(`(b) the command that changes the source ended with 0 (${String(edited.code)}: ${edited.said})`, edited.code === 0)
          const changed = await waitForText(app, url, (text) => text.includes(hot.after), CHANGE_WAIT_MS)
          check(`(c) the page shows "${hot.after}" within ${String(CHANGE_WAIT_MS / 1000)} s, with no address opened by the spec (${changed.ok ? `after ${String(changed.ms)} ms` : `read ${JSON.stringify(changed.shown?.text.slice(0, 120))}`})`, changed.ok)
          const state = await waitForDevPage(app, url, (page) => page.policy && page.marker === first.marker, PAGE_WAIT_MS)
          check(`(d) after the change ${first.path} still runs under the policy of a registered site with its full marker "${first.marker}" (read ${JSON.stringify({ policy: state?.policy, marker: state?.marker })})`, state?.policy === true && state.marker === first.marker)
          const sameDocument = changed.shown !== undefined && changed.shown.origin === origin
          const kept = changed.shown?.kept === 'kept'
          const wanted = hot.document ?? 'either'
          check(`(e) the document is ${wanted === 'kept' ? 'the one the page had (a hot update: the value on its window and its start time are still there)' : wanted === 'reloaded' ? 'a new one (the dev server reloaded the page)' : 'either the one it had or a new one'} (kept value ${String(kept)}, same start time ${String(sameDocument)})`,
            wanted === 'either' || (wanted === 'kept' ? kept && sameDocument : !kept && !sameDocument))
          const violations = violationsIn(withoutProbe((await consoleOf(app, server.origin)).filter((entry) => entry.phase === 'changed')))
          check(`(f) the console holds no policy violation after the change (${JSON.stringify(violations)})`, violations.length === 0)
        } finally {
          if (UNDO !== '') {
            const undone = await runShell(UNDO, COMMAND_WAIT_MS)
            check(`(g) the command that puts the source back ended with 0 (${String(undone.code)}: ${undone.said})`, undone.code === 0)
          }
        }
      })
    }

    expect(stopped).toEqual([])
  } finally {
    await closeElectronApp(app)
  }
}, TEST_TIMEOUT_MS)

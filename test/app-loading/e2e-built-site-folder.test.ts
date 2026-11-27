// A site folder `orivon-sdk build` wrote, opened in the real shell: the two halves were built apart, and this proves from the outside that the pages the build fitted
// run once the person has accepted the site, where the same pages as the framework wrote them go dead.
//
// The project is any whose pages hold scripts of each kind (an inline classic script, an inline module that imports a relative module, an `onclick` and a stylesheet
// `onload` attribute, `document.currentScript`, a script file in a folder's page), each adding its own letter to the marker, the `data-marker` attribute of `<html>`.
// The expectation says what the marker reads when every script ran. Four parts, each a phase of its own:
//   1. Opened the way a developer does: a static server on loopback over the folder, the address typed into the bar, the real question answered with its accepting button,
//      then every page shows its title and full marker, the console holds no policy violation and one granted call of the manifest's capability answers.
//   2. CONTROL: the same route over the framework's own output (the server adds the manifest and its link): the marker is full before the answer and is not after it, and the
//      console holds the `script-src` refusals. Without it a spec that read nothing would pass.
//   3. Installed: the folder's files pinned from their own bytes at an `https` origin, the bundle hash the profile recorded equals the one the build printed, every page
//      (a page in a folder at `/<folder>/` included) shows its title and full marker, and the console holds no policy violation.
//   4. The visitor page of a built site (`orivon-gate/`, when the build placed one) answers 200, is linked by every page, and shows nothing inside Orivon, in both routes.
//
// A page is read as the one whose document was loaded from the address the spec opened (built-site-support.ts, proven by e2e-page-read-moved-address.test.ts): a page
// whose own script replaced its address afterwards, as a router does, is still that page, and a message names both addresses when they differ.
//
// Opt-in, since its inputs are made outside this repository: it runs only when the first three are set, and is reported as skipped, with the reason in its name, otherwise.
//   ORIVON_BUILT_SITE         the site folder a build wrote (`<project>/out/site`)
//   ORIVON_BUILT_SITE_RAW     the same project's output as the framework wrote it (`<project>/dist`), for the control
//   ORIVON_BUILT_SITE_EXPECT  a JSON file { "bundleHash": "sha256:...", "pages": [{ "path": "/", "title": "...", "marker": "..." }, ...], "control": "dead" | "alive" } written from what the
//                             build printed; `control` says whether the framework's own output goes dead after the answer (the default) or, carrying no script written into its pages, runs on
//   ORIVON_BUILT_SITE_URL     optional: an address on this computer that already serves the folder (`http://127.0.0.1:<port>`). The first phase then opens that address and starts no
//                             server of its own; the call of the first phase is answered through the page's own request interception, since the address serves nothing but the folder.
//                             The spec first asks that address for the folder's manifest and entry page and fails unless both are the folder's own bytes.
// The loopback origin must ask as in an ordinary run, so the launch sets `ORIVON_DEV_ORIGINS=0`. Nothing is written to either folder.
//
//   node scripts/build-e2e.mjs && ORIVON_BUILT_SITE=<dir> ORIVON_BUILT_SITE_RAW=<dir> ORIVON_BUILT_SITE_EXPECT=<file> node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-loading/e2e-built-site-folder.test.ts
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { launchShell } from '../support/qa-helpers.js'
import { answerAccepting, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { GATE_FILES, GATE_FOLDER, GATE_TRACES, MANIFEST_PATH, callOnSite, consoleOf, differencesFromFolder, evaluateAt, expectationAt, gateTagsOf, holdsGate, installFolder, recordedBundleHash, serveFolder, setPhase, settledPage, siteAt, startConsoleCapture, viewOfPage, violationsIn, waitForPage, whereRead } from './built-site-support.js'
import type { Expectation, SiteServer } from './built-site-support.js'

const FOLDER = process.env['ORIVON_BUILT_SITE'] ?? ''
const RAW = process.env['ORIVON_BUILT_SITE_RAW'] ?? ''
const EXPECT = process.env['ORIVON_BUILT_SITE_EXPECT'] ?? ''
const ADDRESS = process.env['ORIVON_BUILT_SITE_URL'] ?? ''
const NOT_RUN = FOLDER === '' || RAW === '' || EXPECT === ''
  ? 'set ORIVON_BUILT_SITE to the site folder orivon-sdk build wrote, ORIVON_BUILT_SITE_RAW to the output of the project\'s own build, and ORIVON_BUILT_SITE_EXPECT to the JSON of what the build printed'
  : undefined

afterAll(async () => {
  if (NOT_RUN === undefined) expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = 600_000
const INSTALLED_ORIGIN = 'https://built-site-folder-e2e.orivon.test'
const PAGE_WAIT_MS = 30_000

type Check = (name: string, pass: boolean, detail?: string) => void
type Page = Expectation['pages'][number]

/** Whether every letter of `part` is in `whole`, as many times as it stands there. */
function isPartOf (part: string, whole: string): boolean {
  const left = whole.split('')
  return part.split('').every((letter) => { const at = left.indexOf(letter); if (at < 0) return false; left.splice(at, 1); return true })
}

/** The file of the folder that answers the page at `path`. */
const fileOfPage = (path: string): string => `${path.slice(1)}${path.endsWith('/') ? 'index.html' : ''}`

/** The `fs` call a granted page makes: one write and the read of it, as a script the page loaded itself (`window.orivon` answers no other). */
const FS_CALL = async (): Promise<string> => {
  const orivon = (globalThis as unknown as { orivon: { fs: { writeFile: (path: string, data: Uint8Array) => Promise<void>, readFile: (path: string) => Promise<Uint8Array> } } }).orivon
  await orivon.fs.writeFile('built-site-proof.txt', new TextEncoder().encode('proof'))
  return new TextDecoder().decode(await orivon.fs.readFile('built-site-proof.txt'))
}

const title = NOT_RUN === undefined
  ? 'opens the site folder a build wrote the way a developer does, shows the same pages from the framework\'s output go dead, installs it with the hash the build printed, and keeps the visitor page out of the way'
  : `skipped: ${NOT_RUN}`
const test = NOT_RUN === undefined ? it : it.skip

test(title, async () => {
  const expected = expectationAt(EXPECT)
  const fitted = realpathSync(FOLDER)
  const raw = realpathSync(RAW)
  const manifest = JSON.parse(readFileSync(join(fitted, MANIFEST_PATH), 'utf8')) as { entry?: string, capabilities?: Record<string, unknown> }
  const first = expected.pages[0] as Page
  const servers: SiteServer[] = []
  const stopped: string[] = []
  let developer: SiteServer | undefined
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

  /** Types `url` into the bar and reads the page it lands on once it shows `page`'s title and full marker (the last state read when it does not). */
  const openPage = async (url: string, page: Page, typed = true): Promise<Awaited<ReturnType<typeof waitForPage>>> => {
    if (typed) await clickAddressBarRetrying(chrome, url)
    return await waitForPage(app, url, (state) => state.routed && state.title === page.title && state.marker === page.marker, PAGE_WAIT_MS)
  }

  /** Opens `url` as `openPage` does and checks the title and marker of the page loaded from it; a message says where the tab is when the page's own script moved the address. */
  const showsAt = async (check: Check, label: string, page: Page, url: string, typed = true): Promise<void> => {
    const state = await openPage(url, page, typed)
    const where = await whereRead(app, url, state !== undefined)
    check(`${label} ${page.path} is a registered site's page titled "${page.title}" (read ${JSON.stringify(state?.title)}${where})`, state?.routed === true && state.title === page.title)
    check(`${label} ${page.path} shows its full marker "${page.marker}": every script of the page ran (read ${JSON.stringify(state?.marker)}${where})`, state?.marker === page.marker)
  }

  try {
    await stubNativeDialogs(app)
    await startConsoleCapture(app)

    await phase('a built site opened the way a developer does', async (check) => {
      check(`(a) the folder holds the manifest the build wrote, and it asks for the fs capability the call below makes (${JSON.stringify(Object.keys(manifest.capabilities ?? {}))})`, typeof manifest.capabilities?.['fs'] === 'object')
      const server = ADDRESS === '' ? await serveFolder({ dir: fitted, withManifest: false }) : siteAt(ADDRESS)
      servers.push(server)
      developer = server
      const at = (page: Page): string => `${server.origin}${page.path}`
      if (server.serves === 'given') {
        const different = await differencesFromFolder(server.origin, fitted, manifest.entry ?? 'index.html')
        check(`(a2) the address ${server.origin} serves the folder: its manifest and its entry page are the folder's own bytes (${JSON.stringify(different)})`, different.length === 0)
      }
      await setPhase(app, 'developer-asking')
      await clickAddressBarRetrying(chrome, at(first))
      const asked = await readQuestion(await waitQuestion(app, PAGE_WAIT_MS))
      check(`(b) the real question is asked for the loopback origin (${asked.origin})`, asked.origin.includes(new URL(server.origin).host))
      await setPhase(app, 'developer-granted')
      await answerAccepting(app, PAGE_WAIT_MS)
      const registered = await waitForPage(app, at(first), (state) => state.routed, PAGE_WAIT_MS)
      check('(b) answering it turns the tab into a registered site: the routed fetch replaces the native one', registered?.routed === true)
      for (const page of expected.pages) await showsAt(check, '(c)', page, at(page), page !== first)
      const violations = violationsIn(await consoleOf(app, server.origin))
      check(`(d) the console holds no policy violation (${JSON.stringify(violations)})`, violations.length === 0)
      const last = expected.pages[expected.pages.length - 1] as Page
      let answered: unknown
      try {
        answered = await callOnSite(await viewOfPage(app, chrome, at(last)), server, FS_CALL)
      } catch (error) {
        answered = `the call did not answer: ${error instanceof Error ? error.message : String(error)}`
      }
      check(`(e) one granted call of the manifest's capability answers: fs wrote a file and read it back (${JSON.stringify(answered)})`, answered === 'proof')
      check(`(f) no native message box was opened (${JSON.stringify(await noNativeDialogs(app))})`, (await noNativeDialogs(app)).length === 0)
    })

    const dead = (expected.control ?? 'dead') === 'dead'
    await phase(dead ? 'CONTROL: the same pages as the framework wrote them go dead' : 'CONTROL: the same pages as the framework wrote them keep running', async (check) => {
      const server = await serveFolder({ dir: raw, withManifest: true })
      servers.push(server)
      const at = (page: Page): string => `${server.origin}${page.path}`
      await setPhase(app, 'control-asking')
      await clickAddressBarRetrying(chrome, at(first))
      await waitQuestion(app, PAGE_WAIT_MS)
      const before = await waitForPage(app, at(first), (state) => state.marker === first.marker, PAGE_WAIT_MS)
      check(`CONTROL: before the answer the output runs every script, so ${first.path} shows the full marker "${first.marker}" (read ${JSON.stringify(before?.marker)})`, before?.marker === first.marker)
      await setPhase(app, 'control-granted')
      await answerAccepting(app, PAGE_WAIT_MS)
      for (const page of expected.pages) {
        if (page !== first) await clickAddressBarRetrying(chrome, at(page))
        const after = await settledPage(app, at(page))
        check(`CONTROL: after the answer ${page.path} is a registered site's page titled "${page.title}" and has stopped changing (read ${JSON.stringify(after)})`, after?.routed === true && after.title === page.title)
        if (dead) check(`CONTROL: after the answer ${page.path} does not show its full marker "${page.marker}": the scripts written into the page are refused (read ${JSON.stringify(after?.marker)})`, after !== undefined && after.marker !== page.marker && isPartOf(after.marker ?? '', page.marker))
        else check(`CONTROL: after the answer ${page.path} still shows its full marker "${page.marker}": the output carries no script written into the page, so the policy refuses none (read ${JSON.stringify(after?.marker)})`, after?.marker === page.marker)
      }
      const refused = violationsIn((await consoleOf(app, server.origin)).filter((entry) => entry.phase === 'control-granted')).filter((violation) => violation.directive.startsWith('script-src'))
      if (dead) check(`CONTROL: after the answer the console holds a script-src refusal (${refused.length}: ${JSON.stringify(refused.slice(0, 2))})`, refused.length > 0)
      else check(`CONTROL: after the answer the console holds no script-src refusal (${refused.length}: ${JSON.stringify(refused.slice(0, 2))})`, refused.length === 0)
    })

    await phase('the same files installed', async (check) => {
      const installed = await installFolder(app, INSTALLED_ORIGIN, fitted)
      check(`(a) the folder's own bytes are pinned, ${INSTALLED_ORIGIN} is registered for serving and its capabilities are granted (${JSON.stringify(installed)}; npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)`, installed.pinned && installed.registered && installed.granted)
      if (!installed.registered) throw new Error('dev hooks missing: run this against the e2e build (node scripts/build-e2e.mjs)')
      const recorded = await recordedBundleHash(app, INSTALLED_ORIGIN)
      check(`(b) the bundle hash the browser recorded for the site is the one the build printed (recorded ${String(recorded)}, build ${expected.bundleHash})`, recorded === expected.bundleHash)
      await setPhase(app, 'installed')
      for (const page of expected.pages) await showsAt(check, '(c)', page, `${INSTALLED_ORIGIN}${page.path}`)
      const violations = violationsIn(await consoleOf(app, INSTALLED_ORIGIN))
      check(`(d) the console holds no policy violation (${JSON.stringify(violations)})`, violations.length === 0)
    })

    await phase('the visitor page stays out of the way in Orivon', async (check) => {
      if (!holdsGate(fitted)) {
        check(`the folder holds no ${GATE_FOLDER}/: this build places no visitor page, so there is none to keep out of the way`, true)
        return
      }
      for (const page of expected.pages) {
        const tags = gateTagsOf(readFileSync(join(fitted, fileOfPage(page.path)), 'utf8'), page.path)
        check(`(a) ${page.path} carries the two tags of the gate, core.js first (${JSON.stringify(tags)})`, JSON.stringify(tags) === JSON.stringify([`/${GATE_FOLDER}/core.js`, `/${GATE_FOLDER}/gate.js`]))
      }
      const routes = [
        { label: 'the developer\'s loopback server', at: (page: Page): string => `${developer?.origin ?? ''}${page.path}`, origin: developer?.origin ?? '' },
        { label: 'the installed site', at: (page: Page): string => `${INSTALLED_ORIGIN}${page.path}`, origin: INSTALLED_ORIGIN }
      ]
      for (const route of routes) {
        for (const page of expected.pages) {
          const state = await openPage(route.at(page), page)
          check(`(b) ${route.label}: ${page.path} runs as a registered site (read ${JSON.stringify(state)})`, state?.routed === true && state.marker === page.marker)
          const traces = await evaluateAt<{ host: number, held: number }>(app, route.at(page), GATE_TRACES)
          check(`(b) ${route.label}: nothing of the visitor page shows on ${page.path} (read ${JSON.stringify(traces)})`, traces?.host === 0 && traces.held === 0)
        }
        const last = expected.pages[expected.pages.length - 1] as Page
        for (const file of GATE_FILES) {
          const status = await evaluateAt<number>(app, route.at(last), `fetch('/${GATE_FOLDER}/${file}').then((response) => response.status)`)
          check(`(c) ${route.label}: /${GATE_FOLDER}/${file} answers 200 (read ${String(status)})`, status === 200)
        }
        const violations = violationsIn(await consoleOf(app, route.origin))
        check(`(d) ${route.label}: the console holds no policy violation (${JSON.stringify(violations)})`, violations.length === 0)
      }
    })

    expect(stopped).toEqual([])
  } finally {
    await closeElectronApp(app)
    await Promise.all(servers.map(async (server) => { await server.close() }))
  }
}, TEST_TIMEOUT_MS)

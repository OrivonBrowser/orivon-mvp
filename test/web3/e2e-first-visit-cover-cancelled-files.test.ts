// Grant all, answered while a first visit's page is still fetching its files, reloads the tab as the app and cancels every file the first load was still
// fetching. The loading cover counts what the page asked for, and a file the tab itself cancelled is neither fetched nor failed: no line of the cover
// says a file did not come on a site where every one does. The app is served by the shell's own handler from there on, and the cover goes on telling its files: it never stands on
// what the first load said, nor on words that say nothing of the load. A dozen scripts, three of them held back by the content store until the test lets them go: a page has six calls at
// once to a row (`SPACE_CALLS_AT_ONCE`), beside the first visit's own reads, so the held scripts are as many as can all be in the content store's hands together.
// The app is published under a name in the web3 update rig and visited by it.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, startRig } from './app-update-support.js'
import { pageValue, withDeclaredTree } from './first-visit-support.js'

/** The name the many-files app is published under, and the origin its page runs at. */
const NAME = 'many-files-app.eth'

const SCRIPTS = Array.from({ length: 12 }, (_, index) => `part-${String(index)}.js`)
/** The scripts the content store answers only once the test says so: the ones still on their way when the question is answered. */
const HELD = SCRIPTS.slice(9)
const SERVED = SCRIPTS.length - HELD.length

const files = (): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>Many files app</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>Many files app${SCRIPTS.map((path) => `<script src="${path}"></script>`).join('')}</body>`,
  ...Object.fromEntries(SCRIPTS.map((path, index) => [path, `(window.__ran = window.__ran || []).push(${String(index)})`])),
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'first.visit.cover.cancelled.files', name: 'Many files app', version: '1.0.0', entry: 'index.html', assets: SCRIPTS, capabilities: { fs: { quotaBytes: 1_048_576 } } })
})

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 180_000
afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Where each cover page's list of lines stood at one moment: the lines after it are the ones read since. */
type Mark = ReadonlyMap<Page, number>

/**
 * Notes every line the loading cover's detail reads, in the order it reads them, from the moment the cover's page exists: the cover is a warm overlay, so its page
 * is there from the launch, and an observer inside it sees each change however briefly the line stood. `mark` notes where the lists stand and `since` returns only
 * what was read after a mark, so a check about what followed an answer never reads a line the first load left behind.
 */
async function recordCoverDetails (app: ElectronApplication): Promise<{ details: () => Promise<string[]>, mark: () => Promise<Mark>, since: (mark: Mark) => Promise<string[]>, stop: () => Promise<void> }> {
  const watched = new Set<Page>()
  let watching = true
  const watch = async (): Promise<void> => {
    for (const page of app.windows()) {
      if (page.isClosed() || watched.has(page) || !page.url().includes('overlay=loading-screen')) continue
      watched.add(page)
      await page.evaluate(() => {
        const noted: string[] = []
        ;(window as unknown as { __details: string[] }).__details = noted
        const read = (): void => {
          const detail = document.querySelector('.loading-screen-detail')?.textContent ?? ''
          if (detail !== '' && noted.at(-1) !== detail) noted.push(detail)
        }
        new MutationObserver(read).observe(document, { subtree: true, childList: true, characterData: true })
        read()
      }).catch(() => {})
    }
  }
  const loop = (async () => {
    while (watching) {
      await watch()
      await delay(25)
    }
  })()
  const linesOf = async (page: Page): Promise<string[]> => page.isClosed() ? [] : await page.evaluate(() => (window as unknown as { __details?: string[] }).__details ?? []).catch(() => [] as string[])
  return {
    details: async () => (await Promise.all([...watched].map(linesOf))).flat(),
    mark: async () => new Map(await Promise.all([...watched].map(async (page) => [page, (await linesOf(page)).length] as const))),
    since: async (mark) => (await Promise.all([...watched].map(async (page) => (await linesOf(page)).slice(mark.get(page) ?? 0)))).flat(),
    stop: async () => { watching = false; await loop }
  }
}

it('[app:first-visit-cover-never-counts-a-cancelled-file-failed] says no file failed on the cover after Grant all cancelled the files the first load was still fetching', async () => {
  await runPhase('first-visit-cover-cancelled-files', async (check) => {
    const rig = await startRig({ many: await withDeclaredTree(files()) }, {})
    const store = rig.gateway
    const releases = HELD.map((path) => store.hold('many', path))
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [NAME]: 'many' } })
      const running = app
      await stubNativeDialogs(running)
      const chrome = findChrome(running)

      const origin = `https://${NAME}`
      const asked = (path: string): number => store.countOf(`/ipfs/${store.blockOf('many', path)}`)

      const cover = await recordCoverDetails(running)
      try {
        await clickAddressBarRetrying(chrome, NAME)
        await waitQuestion(running, 60_000)
        // The first load is a plain page under the question: its scripts arrive in order, and the held ones are asked for and not answered, which the cover says as it waits.
        const waiting = `${String(SERVED)} of ${String(SCRIPTS.length)} files in`
        check(`the cover says ${String(SERVED)} of the ${String(SCRIPTS.length)} scripts are in, and names one it waits for`, await waitFor(async () => (await cover.details()).some((detail) => detail.startsWith(waiting) && /; fetching \/part-\d+\.js$/.test(detail)), 60_000))
        check('every held script was asked of the content store, which answers none', await waitFor(() => HELD.every((path) => asked(path) >= 1), 30_000))

        // The answer reloads the tab as the app, and the tab closes the requests it still waits for. Nothing failed: the app's own load asks for every script again, and the held ones hold it as well.
        const answered = await cover.mark()
        await answerQuestion(running, 'Grant all')
        // The app's load starts the cover's words anew: that it is opened, for as long as that takes, or a count below the one the first load had reached.
        const isAnew = (detail: string): boolean => /^(Asking for its page; every file is checked|Reading the copy saved on this computer)$/.test(detail) || Number(/^(\d+) of \d+ files in/.exec(detail)?.[1] ?? SERVED) < SERVED
        const told = await waitFor(async () => { const since = await cover.since(answered); const at = since.findIndex(isAnew); return at >= 0 && since.slice(at + 1).some((detail) => detail.startsWith(waiting)) }, 60_000)
        check(`after the answer the cover starts anew and counts the app's own files (${JSON.stringify(await cover.since(answered))})`, told)
        for (const release of releases) release()
        check('the reloaded app ran every script', await waitFor(async () => (await pageValue(running, `${origin}/`, '(window.__ran || []).length')) === SCRIPTS.length, 90_000))
        const lines = await cover.details()
        check(`no line of the cover says a file did not come, and none says nothing of the load (${JSON.stringify(lines)})`, lines.every((detail) => !/did not come|failed|is checked against/.test(detail)))
      } finally {
        await cover.stop()
      }
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      for (const release of releases) release()
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

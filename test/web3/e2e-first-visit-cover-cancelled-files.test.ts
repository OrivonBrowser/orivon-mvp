// Grant all, answered while a first visit's page is still fetching its files, reloads the tab as the app and cancels every file the first load was still
// fetching. The loading cover counts what the page asked for, and a file the tab itself cancelled is neither fetched nor failed: no line of the cover
// says a file failed on a site where none did. A dozen scripts, three of them held back by the gateway until the test lets them go: a page has six calls at
// once to a row (`SPACE_CALLS_AT_ONCE`), beside the first visit's own reads, so the held scripts are as many as can all be in the gateway's hands together.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { delay, findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { pageValue, withDeclaredTree } from './first-visit-support.js'

const SCRIPTS = Array.from({ length: 12 }, (_, index) => `part-${String(index)}.js`)
/** The scripts the gateway answers only once the test says so: the ones still on their way when the question is answered. */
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
    const gateway = await startNamedGateway({ many: await withDeclaredTree(files()) })
    const releases = HELD.map((path) => gateway.hold('many', path))
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway)}
      })
      const running = app
      await stubNativeDialogs(running)
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)

      const root = gateway.roots['many']!
      const origin = `https://${root}.ipfs.orivon`
      const asked = (path: string): number => gateway.countOf(`/ipfs/${gateway.blockOf('many', path)}`)

      const cover = await recordCoverDetails(running)
      try {
        await clickAddressBarRetrying(chrome, `ipfs://${root}`)
        await waitQuestion(running, 60_000)
        // The first load is a plain page under the question: its scripts arrive in order, and the held ones are asked for and not answered, which the cover says as it waits.
        const waiting = `Waiting for ${String(HELD.length)} of ${String(SCRIPTS.length)} files`
        check(`the cover waits for the ${String(HELD.length)} held scripts of ${String(SCRIPTS.length)}`, await waitFor(async () => (await cover.details()).some((detail) => detail.startsWith(waiting)), 60_000))
        check('every held script was asked of the gateway, which answers none', await waitFor(() => HELD.every((path) => asked(path) >= 1), 30_000))

        // The answer reloads the tab as the app, and the tab closes the requests it still waits for. Nothing failed. The first load's own lines, such as "All 1 file fetched"
        // while the page had asked for one file, were read before the answer: only a line read after it says the tab closed its requests, and the held scripts are let go after that.
        const answered = await cover.mark()
        await answerQuestion(running, 'Grant all')
        check('the cover read how many files were fetched once the tab reloaded', await waitFor(async () => (await cover.since(answered)).some((detail) => /files? fetched/.test(detail)), 60_000))
        for (const release of releases) release()
        check('the reloaded app ran every script', await waitFor(async () => (await pageValue(running, `${origin}/`, '(window.__ran || []).length')) === SCRIPTS.length, 90_000))
        const lines = await cover.details()
        const after = await cover.since(answered)
        check(`the cover read that the ${String(SERVED)} files that arrived were fetched once the tab reloaded, and no line of it says a file failed (${JSON.stringify(lines)})`, after.some((detail) => detail.startsWith(`All ${String(SERVED)} files fetched`)) && lines.every((detail) => !/failed/.test(detail)))
      } finally {
        await cover.stop()
      }
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      for (const release of releases) release()
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)

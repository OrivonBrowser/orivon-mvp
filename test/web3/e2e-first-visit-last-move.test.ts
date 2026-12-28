// A page may write its own address (`history.pushState`, a fragment) at any moment, also as the person's yes replaces it with the
// page that runs as the app: a search sent just then. The app opens at the last address the page wrote. Two sites, each
// published under a name of its own in the web3 update rig: one writes while its script thread is busy, so the write lands
// while the old page is still read from, and one writes as it is being left.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { withDeclaredTree } from './first-visit-support.js'
import { startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { launchPhase, startRig } from './app-update-support.js'

const BUSY = 'visit-move-busy.eth'
const LEFT = 'visit-move-left.eth'
const originOf = (name: string): string => `https://${name}`

/** Run by both pages: what the app's page started from is what the spec reads. */
const START = 'if (typeof process !== "undefined") document.body.dataset.started = location.search || "none"\n'

const WRITES: Record<'busy' | 'left', string> = {
  // The thread is busy most of the time, so the question of the replacing view reaches it during a turn that ends in a write.
  busy: `${START}else { let n = 0; const turn = () => { const end = Date.now() + 150; while (Date.now() < end) {} history.replaceState(null, "", "?q=busy-" + (++n)); console.log("wrote ?q=busy-" + n); setTimeout(turn) }; setTimeout(turn) }`,
  left: `${START}else addEventListener("beforeunload", () => { history.pushState(null, "", "?q=sent"); console.log("wrote ?q=sent") })`
}

const files = (name: 'busy' | 'left'): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${name}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${name}<script src="app.js"></script></body>`,
  'app.js': WRITES[name],
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: `first.visit.move.${name}`, name, version: '1.0.0', entry: 'index.html', assets: ['app.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
})

/** Notes, in the main process and in order, every address any page writes within its own document (`write`) and every document a tab commits (`commit`). */
async function watchWrites (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp, webContents }) => {
    const moves: Array<{ kind: 'write' | 'commit', url: string }> = []
    ;(globalThis as { __moves?: typeof moves }).__moves = moves
    const wire = (contents: Electron.WebContents): void => {
      contents.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame) moves.push({ kind: 'write', url }) })
      contents.on('did-navigate', (_event, url) => { moves.push({ kind: 'commit', url }) })
    }
    for (const contents of webContents.getAllWebContents()) wire(contents)
    electronApp.on('web-contents-created', (_event, contents) => { wire(contents) })
  })
}

/**
 * The query of the last address the replaced page wrote under `origin` before the app's document committed, which is the origin's second: what it writes
 * later, in a view that is off the screen, is not followed. Undefined while there is none.
 */
async function lastWritten (app: ElectronApplication, origin: string): Promise<string | undefined> {
  const moves = await app.evaluate(() => [...((globalThis as { __moves?: Array<{ kind: string, url: string }> }).__moves ?? [])])
  const own = moves.filter((move) => move.url.startsWith(`${origin}/`))
  const appAt = own.findIndex((move, at) => move.kind === 'commit' && own.slice(0, at).some((before) => before.kind === 'commit'))
  const last = own.slice(0, appAt === -1 ? own.length : appAt).filter((move) => move.kind === 'write').at(-1)
  return last === undefined ? undefined : new URL(last.url).search
}

/** What the app's page under `origin` started from; null while no app's page is there. */
async function startedAt (app: ElectronApplication, origin: string): Promise<string | null> {
  return await app.evaluate(async ({ webContents }, prefix) => {
    for (const contents of webContents.getAllWebContents().filter((c) => !c.isDestroyed() && c.getURL().startsWith(prefix)).sort((a, b) => b.id - a.id)) {
      const started = await Promise.race([contents.executeJavaScript('document.body?.dataset.started ?? null').catch(() => null) as Promise<string | null>, new Promise<null>((resolve) => setTimeout(() => { resolve(null) }, 2_500))])
      if (started !== null) return started
    }
    return null
  }, `${origin}/`).catch(() => null)
}

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 180_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:first-visit-keeps-the-last-address] opens the app at the last address the page wrote while it was being replaced, and Back still reaches the page before it', async () => {
  await runPhase('first-visit-last-move', async (check) => {
    const rig = await startRig({ busy: await withDeclaredTree(files('busy')), left: await withDeclaredTree(files('left')) }, {})
    const before = await startAppServer()
    let app: Awaited<ReturnType<typeof launchPhase>> | undefined
    try {
      app = await launchPhase(rig, { names: { [BUSY]: 'busy', [LEFT]: 'left' } })
      const running = app
      await stubNativeDialogs(running)
      await watchWrites(running)
      const chrome = findChrome(running)

      for (const site of [LEFT, BUSY]) {
        const origin = originOf(site)
        await clickAddressBarRetrying(chrome, `${before.origin}/`)
        await waitForTab(chrome, { address: `${before.origin}/`, title: 'app' }, 20_000)
        await clickAddressBarRetrying(chrome, `${origin}/`)
        await waitQuestion(running, 60_000)
        await answerQuestion(running, 'Grant all')
        let started: string | null = null
        let written: string | undefined
        const kept = await waitFor(async () => {
          started = await startedAt(running, origin)
          written = await lastWritten(running, origin)
          return written !== undefined && started === written
        }, 30_000)
        check(`${site}: the app's page opened at the last address the page wrote (${JSON.stringify({ written, started })})`, kept)
        check(`${site}: Back still reaches the page before it`, await waitFor(async () => await chrome.evaluate(() => document.querySelector<HTMLButtonElement>('#back')?.disabled === false), 10_000))
      }
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
      await before.close()
    }
  })
}, TEST_TIMEOUT_MS)

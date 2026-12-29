// A page served from this computer's own address, with developer mode forced off, through the real address bar and the
// real question panel. What it pins is what a developer's local server meets before, beside and after the grant:
//   - a page that links no manifest is not an app: `orivon.app.manifest()` rejects and `orivon.app.grants()` is empty;
//   - a page whose manifest declares nothing is registered with no question;
//   - a grant a person gave lasts until Orivon closes, and the next launch asks again.
// The surface that refuses every call when `contextBridge.executeInMainWorld` is missing (`src/preload/surface/orivon.ts`)
// is not here: no switch makes a real launch lose that function, so `src/preload/surface/tests/orivon-fallback.test.ts`
// is its proof.
// Needs the e2e build: node scripts/build/build-e2e.mjs
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerAccepting, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { appManifest, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Developer mode forced off, whatever the calling shell exports: a loopback origin must ask without it. */
const ORDINARY_ENV = { ORIVON_DEV_ORIGINS: '0' }

const HTML = 'text/html; charset=utf-8'
const page = (title: string, linksManifest: boolean): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>${linksManifest ? '<link rel="orivon-manifest" href="/.well-known/orivon.json">' : ''}<body>${title}</body>`

/** A local server that links no manifest, so its page is no app. */
const plainServer = async (): Promise<AppServer> => await startAppServer({ '/': { type: HTML, body: page('plain page', false) } })

/** A local server whose page links the manifest of an app that declares `capabilities`. */
async function appServer (id: string, capabilities: Parameters<typeof appManifest>[1]): Promise<AppServer> {
  return await startAppServer({
    '/': { type: HTML, body: page(`app ${id}`, true) },
    '/.well-known/orivon.json': { type: 'application/json', body: JSON.stringify(appManifest(id, capabilities)) }
  })
}

/** The tab's own page at `origin`, which is a new page when the tab was rebuilt as an app tab. */
const viewAt = (shell: Shell, origin: string): Page | undefined => findViewShowing(shell.app, shell.chrome, `${origin}/`) as Page | undefined

interface Shell { readonly app: ElectronApplication, readonly chrome: Page }

/** What the page reads of itself, from a script the page loaded: the rejection a call gives (its code as a plain property) or what it answers. */
interface Seen { readonly manifest: { readonly id: string } | { readonly rejected: string, readonly name: string }, readonly grants: readonly string[] | { readonly rejected: string } }

const holds = (seen: Seen | undefined, capability: string): boolean => Array.isArray(seen?.grants) && seen.grants.includes(capability)

async function read (server: AppServer, view: Page): Promise<Seen> {
  return await pageCall(server, view, async () => {
    const orivon = (globalThis as unknown as { orivon: { app: { manifest: () => Promise<{ id: string }>, grants: () => Promise<Array<{ capability: string }>> } } }).orivon
    const failure = (error: unknown): { rejected: string, name: string } => ({ rejected: String((error as { code?: unknown } | null)?.code), name: String((error as { name?: unknown } | null)?.name) })
    const manifest = await orivon.app.manifest().then((answer) => ({ id: answer.id }), failure)
    const grants = await orivon.app.grants().then((answer) => answer.map((grant) => grant.capability).sort(), failure)
    return { manifest, grants }
  })
}

it('[app:unregistered-page-has-no-manifest-and-no-grants] [app:empty-manifest-registers-silently] a local page that links no manifest reads a rejection and no grants, and one whose manifest declares nothing is registered without a question', async () => {
  const plain = await plainServer()
  const empty = await appServer('empty', {})
  const shell = await launchShell({ env: ORDINARY_ENV })
  const { app, chrome } = shell
  try {
    await stubNativeDialogs(app)

    const plainView = await visit(app, chrome, `${plain.origin}/`)
    const unregistered = await read(plain, plainView)
    expect(unregistered.grants, 'an unregistered page holds no grant').toEqual([])
    // `internal` is what the broker gives today for "no manifest registered for this origin"; a dedicated code would replace it
    // (src/contracts/errors.ts marks this case provisional), so this line is the one to change then.
    expect(unregistered.manifest).toEqual({ rejected: 'internal', name: 'OrivonError' })
    await delay(ABSENCE_SETTLE_MS)
    expect(await questionGone(app), 'a page that links no manifest is asked about nothing').toBe(true)

    // The empty manifest: the page becomes an app tab (its fetch is the routed one) and registered, and no question was drawn.
    await visit(app, chrome, `${empty.origin}/`)
    const becameApp = await waitFor(async () => {
      const view = viewAt(shell, empty.origin)
      if (view === undefined) return false
      return await view.evaluate(() => !/\[native code\]/.test(String(globalThis.fetch))).catch(() => false)
    }, 25_000)
    expect(becameApp, 'the page was never made an app tab').toBe(true)
    const registered = await read(empty, viewAt(shell, empty.origin) as Page)
    expect(registered.manifest).toEqual({ id: 'app.orivon.behaviour.empty' })
    expect(registered.grants).toEqual([])
    await delay(ABSENCE_SETTLE_MS)
    expect(await questionGone(app), 'a manifest that declares nothing draws no question').toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
    await plain.close()
    await empty.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:plain-http-grant-is-session-scoped] a grant to a local page lasts until Orivon closes, and the next launch on the same profile asks again', async () => {
  const asking = await appServer('asks', { net: { https: { connect: ['api.example.com:443'] } } })
  const first = await launchShell({ env: ORDINARY_ENV })
  const profile = profileDirOf(first.app)
  if (profile === undefined) throw new Error('the launcher did not report a profile directory')
  let live = first.app
  try {
    await stubNativeDialogs(first.app)
    void visit(first.app, first.chrome, `${asking.origin}/`)
    const asked = await answerAccepting(first.app)
    expect(asked.buttons).toContain('Grant all')
    expect(asked.origin).toContain(asking.origin.replace('http://', ''))
    expect(await waitFor(async () => {
      const view = viewAt(first, asking.origin)
      return view !== undefined && holds(await read(asking, view).catch(() => undefined), 'https.connect')
    }, 25_000), 'the grant was never held').toBe(true)
    await closeElectron(first.app, { keepProfile: true })

    const second = await launchShell({ env: ORDINARY_ENV, reuseProfile: profile })
    live = second.app
    await stubNativeDialogs(second.app)
    void visit(second.app, second.chrome, `${asking.origin}/`)
    const again = await readQuestion(await waitQuestion(second.app))
    expect(again.buttons, 'asked again at the next launch').toContain('Grant all')
    const beforeAnswer = viewAt(second, asking.origin)
    expect(beforeAnswer === undefined ? undefined : (await read(asking, beforeAnswer)).grants, 'the earlier grant is gone before the answer').toEqual([])
    await answerAccepting(second.app)
    expect(await waitFor(async () => {
      const view = viewAt(second, asking.origin)
      return view !== undefined && holds(await read(asking, view).catch(() => undefined), 'https.connect')
    }, 25_000), 'the new grant was never held').toBe(true)
    expect(await noNativeDialogs(second.app)).toEqual([])
  } finally {
    await closeElectron(live)
    await asking.close()
  }
}, QA_TEST_TIMEOUT_MS * 2)

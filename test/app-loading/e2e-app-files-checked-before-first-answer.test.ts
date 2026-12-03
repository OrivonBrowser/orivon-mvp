// An installed app's files are checked against its pin before the app first answers in a run, not at every start: a start
// registers each app from its pin and its manifest alone, a damaged app is refused for that run and never falls through to the
// network, and the next start verifies it in full before serving it (src/loader/electron/deferred-verification.ts).
//
// Both apps are pinned in the profile before the shell starts, so the shell restores them itself, as it restores an installed app.
// Each app's address also answers from a local server with a page of its own, so a page that came from the network and not from
// the pin is told apart.
//
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-loading/e2e-app-files-checked-before-first-answer.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { bundleTree } from '../../src/broker/policy/bundle-hash.js'
import type { BundleEntry } from '../../src/broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../src/broker/policy/pin.js'
import { nodeLoaderStorage } from '../../src/loader/cache/node-storage.js'

const MANIFEST = JSON.stringify({ orivonApiVersion: 0, id: 'app.orivon.first-answer-e2e', name: 'First answer e2e fixture', version: '1.0.0', entry: 'index.html', capabilities: {} })
const APP_JS = 'document.title = document.title + " (script ran)"'
const page = (title: string): string => `<!doctype html><title>${title}</title><body>${title}</body>`
const TEST_TIMEOUT_MS = 150_000

let intact: FixtureServer
let damaged: FixtureServer

beforeAll(async () => {
  const fromTheNetwork = (_request: unknown, response: { writeHead: (status: number, headers: Record<string, string>) => void, end: (body: string) => void }): void => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(page('from the network'))
  }
  intact = await startServer(fromTheNetwork)
  damaged = await startServer(fromTheNetwork)
})

afterAll(async () => {
  await intact.close()
  await damaged.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Pins `origin` in the profile directory `userDataDir`, as an install leaves it. */
async function pinApp (userDataDir: string, origin: string, title: string): Promise<void> {
  const storage = nodeLoaderStorage(userDataDir)
  const entries: BundleEntry[] = [
    { path: '/.well-known/orivon.json', content: new TextEncoder().encode(MANIFEST) },
    { path: '/index.html', content: new TextEncoder().encode(`${page(title)}<script src="/app.js"></script>`) },
    { path: '/app.js', content: new TextEncoder().encode(APP_JS) }
  ]
  const tree = await bundleTree(entries)
  for (const entry of entries) await storage.writeAsset(origin, entry.path, entry.content)
  await storage.writePin(origin, fromBundleTree(origin, tree.root, tree.assets, '1.0.0', 0))
}

it('serves an intact app at its first request, refuses a damaged one for that run, and serves it again at the next start once its files are right', async () => {
  let profile = ''
  const { app, chrome } = await launchShell({
    seedProfile: async (userDataDir: string) => {
      profile = userDataDir
      await pinApp(userDataDir, intact.origin, 'intact app')
      await pinApp(userDataDir, damaged.origin, 'damaged app')
      await nodeLoaderStorage(userDataDir).writeAsset(damaged.origin, '/app.js', new TextEncoder().encode('document.title = "tampered"'))
    }
  })
  const storage = nodeLoaderStorage(profile)
  let second: Awaited<ReturnType<typeof launchShell>> | undefined
  try {
    const intactPage = await visit(app, chrome, `${intact.origin}/`)
    expect(await intactPage.title(), 'the intact app answers from its pin, with its script').toBe('intact app (script ran)')
    expect(await storage.readFullCheckMark(intact.origin)).toBe(false)

    const damagedPage = await visit(app, chrome, `${damaged.origin}/`)
    expect(await damagedPage.textContent('body'), 'the damaged app is refused by Orivon, not answered by the network').toContain('failed re-verification')
    expect(await waitFor(async () => await storage.readFullCheckMark(damaged.origin)), 'the failure leaves the mark for the next start').toBe(true)

    await closeElectron(app, { keepProfile: true })
    await nodeLoaderStorage(profile).writeAsset(damaged.origin, '/app.js', new TextEncoder().encode(APP_JS))

    second = await launchShell({ reuseProfile: profile })
    const repaired = await visit(second.app, second.chrome, `${damaged.origin}/`)
    expect(await repaired.title(), 'the marked app is verified in full at the start and serves its pin again').toBe('damaged app (script ran)')
    expect(await waitFor(async () => !(await storage.readFullCheckMark(damaged.origin))), 'a passing verification clears the mark').toBe(true)
    expect((await waitForTab(second.chrome, { address: `${damaged.origin}/`, title: 'damaged app (script ran)' })).ok).toBe(true)
  } finally {
    await closeElectron(second?.app ?? app)
  }
}, TEST_TIMEOUT_MS)

it('refuses a marked app at the start when its files still do not match, so its address loads as a website', async () => {
  let profile = ''
  const { app, chrome } = await launchShell({
    seedProfile: async (userDataDir: string) => {
      profile = userDataDir
      await pinApp(userDataDir, damaged.origin, 'damaged app')
      await nodeLoaderStorage(userDataDir).writeAsset(damaged.origin, '/app.js', new TextEncoder().encode('document.title = "tampered"'))
      await nodeLoaderStorage(userDataDir).writeFullCheckMark(damaged.origin, true)
    }
  })
  try {
    const shown = await visit(app, chrome, `${damaged.origin}/`)
    expect(await shown.title(), 'nothing is served from the pin, so the address is the site the network answers').toBe('from the network')
    expect(await nodeLoaderStorage(profile).readFullCheckMark(damaged.origin), 'the mark stays until a verification passes or the app is reinstalled').toBe(true)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

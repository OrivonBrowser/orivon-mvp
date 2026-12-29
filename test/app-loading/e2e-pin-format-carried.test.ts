// What a profile an earlier Orivon made carries over: every installed app's stored record, written in the earlier form, is rewritten once at the first start of this version, and each app opens offline as before.
// Three launches on one profile. The first installs two apps (the pins this build writes); the folder is then made to look as an earlier build left it: both pins and a pending consent in the earlier form (one app's
// address a Swarm one, whose pin cannot say whether it is a feed's), a pin of the integrations' bundle store and one of the earlier trees it keeps, and no marker. The second launch rewrites all five files,
// opens each app from its files with no network, and `orivon://report` says the rewrite is done. The third rewrites nothing.
//
// The page is served from the loader's cache, so the e2e build is required:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-loading/e2e-pin-format-carried.test.ts
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { appRootDirectoryName } from '../../src/loader/cache/storage.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visitAfterRelaunch } from '../support/qa-helpers.js'
import { readReportPreview } from '../support/report-preview.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { serveApp } from '../node-runtime/pinned-app.js'
import type { Manifest } from '../../src/contracts/index.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const PLAIN = 'https://pin-format-plain.orivon.test'
const SWARM = 'https://pin-format-swarm.orivon.test'
const WAITING = 'https://pin-format-waiting.orivon.test'
const SITE = 'https://pin-format-site.orivon.test'
const SWARM_CID = `bah5acgza${'a'.repeat(52)}`
const KEPT_DIGEST = 'c'.repeat(64)

const manifestOf = (id: string): Manifest => ({ orivonApiVersion: 0, id, name: 'Pin format fixture', version: '1.0.0', entry: 'index.html', capabilities: {} })
const pageOf = (title: string): Record<string, Uint8Array> => ({ '/index.html': new TextEncoder().encode(`<!doctype html><title>${title}</title><body>${title}</body>`) })

const json = async (path: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>

async function put (path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, JSON.stringify(value))
}

async function everyFile (folder: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) found.push(...await everyFile(path))
    else found.push(path)
  }
  return found.sort()
}

async function reportOf (app: Awaited<ReturnType<typeof launchShell>>['app'], chrome: Page): Promise<{ pinFormat?: Record<string, unknown> }> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const page = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  let browser: { pinFormat?: Record<string, unknown> } | undefined
  expect(await waitFor(async () => {
    const { report } = await readReportPreview<{ diagnostics?: { browser?: { pinFormat?: Record<string, unknown> } } | null }>(page)
    browser = report?.diagnostics?.browser
    return browser !== undefined
  })).toBe(true)
  return browser ?? {}
}

it('every stored pin, pending consent and kept tree of an earlier build is rewritten once at the first start, each app opens offline, the report says so, and a second start rewrites nothing', async () => {
  const first = await launchShell()
  const profile = profileDirOf(first.app)
  if (profile === undefined) throw new Error('the launcher did not report a profile directory')
  let live: typeof first.app | undefined = first.app
  try {
    expect((await serveApp(first.app, PLAIN, manifestOf('app.orivon.pin-format-plain'), null, pageOf('plain app'))).registered, 'the dev-only serve hook (an e2e build)').toBe(true)
    expect((await serveApp(first.app, SWARM, manifestOf('app.orivon.pin-format-swarm'), null, pageOf('swarm app'))).registered).toBe(true)
    await closeElectron(first.app, { keepProfile: true })
    live = undefined

    // The folder as an earlier build left it: no marker, every file of schema 1.
    const apps = join(profile, 'apps')
    const plain = join(apps, appRootDirectoryName(PLAIN), 'pin.json')
    const swarm = join(apps, appRootDirectoryName(SWARM), 'pin.json')
    const waiting = join(apps, appRootDirectoryName(WAITING), 'pending.json')
    const bundle = join(profile, 'integrations', 'bundles', originHash(SITE), 'pin.json')
    const kept = join(profile, 'integrations', 'bundles', originHash(SITE), 'kept', KEPT_DIGEST, 'pin.json')
    await rm(join(apps, 'pin-format.json'), { force: true })
    const plainPin = await json(plain)
    await put(plain, { ...plainPin, schema: 1 })
    await put(swarm, { ...await json(swarm), schema: 1, content: { cid: SWARM_CID, via: 'swarm', pointersVerified: true } })
    await put(waiting, { origin: WAITING, manifestBytes: Buffer.from(JSON.stringify(manifestOf('app.orivon.pin-format-waiting'))).toString('base64'), consentedAt: 1 })
    await put(bundle, { ...plainPin, schema: 1, origin: SITE })
    await put(kept, { ...plainPin, schema: 1, origin: SITE })
    const earlier = [plain, swarm, waiting, bundle, kept]
    for (const path of earlier) expect((await json(path))['schema'] ?? 'none', path).not.toBe(2)

    const second = await launchShell({ reuseProfile: profile })
    live = second.app
    // Each app is served from its own files, with no network: the rewrite ran before any app was served again.
    expect(await (await visitAfterRelaunch(second.app, second.chrome, `${PLAIN}/`)).title(), 'the app with no content address').toBe('plain app')
    expect(await (await visitAfterRelaunch(second.app, second.chrome, `${SWARM}/`)).title(), 'the app of a Swarm address').toBe('swarm app')
    // A consent is resumed once the apps are served again, which may end it; while it is there it is in the current form.
    for (const path of earlier) if (path !== waiting) expect(await json(path), path).toMatchObject({ schema: 2 })
    if (await readFile(waiting, 'utf8').then(() => true, () => false)) expect(await json(waiting), 'the pending consent keeps what it held').toMatchObject({ schema: 2, origin: WAITING, consentedAt: 1 })
    expect(await json(swarm), 'a Swarm pin cannot say whether it is a feed\'s, so it reads as followed content').toMatchObject({ content: { identity: `cid:${SWARM_CID}`, type: 'bzz', via: 'content', followed: true } })
    expect((await json(plain))['content'], 'an app with no content address has none to mark').toBeUndefined()
    expect(await json(join(apps, 'pin-format.json'))).toMatchObject({ state: 'done', format: 2, attempts: 1, files: 5 })
    expect([...await everyFile(apps), ...await everyFile(join(profile, 'integrations'))].filter((path) => path.endsWith('.next')), 'no staged file is left').toEqual([])
    const report = await reportOf(second.app, second.chrome)
    expect(report.pinFormat, 'orivon://report says the rewrite is done and how many files it rewrote, and names no app').toMatchObject({ state: 'done', attempts: 1, rewritten: 5, skipped: 0 })
    expect(Object.keys(report.pinFormat ?? {}).sort()).toEqual(['attempts', 'earlierRead', 'rewritten', 'skipped', 'state'])
    expect(JSON.stringify(report.pinFormat)).not.toMatch(/orivon\.test|pin-format|apps/)

    const stays = [plain, swarm, bundle, kept, join(apps, 'pin-format.json')]
    const written = await Promise.all(stays.map(async (path) => await readFile(path, 'utf8')))
    await closeElectron(second.app, { keepProfile: true })
    live = undefined
    const third = await launchShell({ reuseProfile: profile })
    live = third.app
    expect(await (await visitAfterRelaunch(third.app, third.chrome, `${PLAIN}/`)).title()).toBe('plain app')
    expect(await Promise.all(stays.map(async (path) => await readFile(path, 'utf8'))), 'a second start rewrites nothing').toEqual(written)
    expect((await reportOf(third.app, third.chrome)).pinFormat).toMatchObject({ state: 'done', rewritten: 0 })
  } finally {
    if (live !== undefined) await closeElectron(live)
    await rm(profile, { recursive: true, force: true })
  }
}, QA_TEST_TIMEOUT_MS * 3)

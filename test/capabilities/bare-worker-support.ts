// What the Bare worker spec shares: the bare-echo app served from a loopback address and, under an IPNS key, from the fixture
// gateway; what its page says it saw; the question a worker raises and how a person answers it; and the processes and the
// report of the running shell. A run starts real `bare` processes, so a process is only ever looked at by the pid the report
// names and by the tree under the shell's own pid, never by its name alone: the owner's own programs may run a `bare` too.
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { launchElectron } from '../support/launch-electron.mjs'
import { processesUnder, readProcessTable } from '../support/process-table.mjs'
import { launchShell, startServer } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { answerAccepting, answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { clickAddressBarRetrying, closeElectronApp, shellWindowCount, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { profileThatReadsIpfs } from '../support/private-ipfs-profile.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { pinPath, withDeclaredTree } from '../web3/first-visit-support.js'

const APP_DIR = join(process.cwd(), 'test', 'apps', 'bare-echo')
/** The files of the app a bundle holds: the manifest's own list, plus the page and the manifest. */
const APP_FILES = ['index.html', 'page.js', '.well-known/orivon.json', 'worker/pack.json', 'worker/echo.js']
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' }

export const appFiles = (): Record<string, string> => Object.fromEntries(APP_FILES.map((path) => [path, readFileSync(join(APP_DIR, path), 'utf8')]))

export interface ServedApp extends FixtureServer {
  /** The paths the server was asked for, in order. */
  readonly requests: string[]
}

/** The app on a loopback address, a port the system picks. */
export async function serveBareEcho (): Promise<ServedApp> {
  const files = appFiles()
  const requests: string[] = []
  const server = await startServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    requests.push(path)
    const file = files[path === '/' ? 'index.html' : path.slice(1)]
    if (file === undefined) {
      response.statusCode = 404
      response.end('not found')
      return
    }
    response.setHeader('content-type', MIME[path.slice(path.lastIndexOf('.'))] ?? 'text/html; charset=utf-8')
    response.end(file)
  })
  return { ...server, requests }
}

/** What the page wrote into its data attributes: each value as the JSON it was written as. Null while no page is at `url`. */
export async function pageFacts (app: ElectronApplication, url: string): Promise<Record<string, unknown> | null> {
  const raw = await app.evaluate(async ({ webContents }, address) => {
    const newest = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (newest === undefined) return null
    try {
      // A page that is being replaced never answers: a read that does not come back is no answer, and the caller asks again.
      return await Promise.race([
        newest.executeJavaScript('({ ...document.body?.dataset, __app: typeof process !== "undefined" })') as Promise<Record<string, string | boolean>>,
        new Promise<null>((resolve) => setTimeout(() => { resolve(null) }, 2_500))
      ])
    } catch {
      return null
    }
  }, url).catch(() => null)
  if (raw === null) return null
  return Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, typeof value === 'string' ? JSON.parse(value) as unknown : value]))
}

/** Waits until the page has written `key`, and answers what it wrote. */
export async function waitForFact (app: ElectronApplication, url: string, key: string, timeoutMs = 30_000): Promise<unknown> {
  let seen: Record<string, unknown> | null = null
  const found = await waitFor(async () => { seen = await pageFacts(app, url); return seen !== null && key in seen }, timeoutMs)
  expect(found, `the page never wrote ${key}: ${JSON.stringify(seen)}`).toBe(true)
  return (seen as unknown as Record<string, unknown>)[key]
}

/** A press of the page's button, as a click on it: the page's own handler makes the `orivon` call. */
export async function press (app: ElectronApplication, url: string, id: string): Promise<void> {
  const pressed = await app.evaluate(async ({ webContents }, [address, button]) => {
    const newest = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (newest === undefined) return false
    await newest.executeJavaScript(`document.getElementById(${JSON.stringify(button)}).click()`)
    return true
  }, [url, id] as const)
  expect(pressed, `no page at ${url} to press ${id} on`).toBe(true)
}

export interface RunAnswer {
  readonly ok: boolean
  readonly error?: { readonly name: string | null, readonly code: string | null, readonly message: string }
}

/** Presses Run; answers how many starts the page had answered before, which `waitForRun` waits to pass. */
export async function pressRun (app: ElectronApplication, url: string): Promise<number> {
  const before = ((await pageFacts(app, url))?.['runsDone'] as number | undefined) ?? 0
  await press(app, url, 'run')
  return before
}

/** Waits for the start the page asked for after `before` starts were answered, and answers what it got. */
export async function waitForRun (app: ElectronApplication, url: string, before: number, timeoutMs = 30_000): Promise<RunAnswer> {
  let seen: Record<string, unknown> | null = null
  const answered = await waitFor(async () => { seen = await pageFacts(app, url); return typeof seen?.['runsDone'] === 'number' && seen['runsDone'] > before }, timeoutMs)
  expect(answered, `the page's start was never answered: ${JSON.stringify(seen)}`).toBe(true)
  return (seen as unknown as Record<string, unknown>)['run'] as RunAnswer
}

/** A start that needs no question: pressed, and answered. */
export async function startWorker (app: ElectronApplication, url: string): Promise<RunAnswer> {
  return await waitForRun(app, url, await pressRun(app, url))
}

/** Waits for the page's script and, once the app's own page is up, for it to be the app tab the grant makes of it. */
export async function waitForAppPage (app: ElectronApplication, url: string): Promise<void> {
  const up = await waitFor(async () => { const facts = await pageFacts(app, url); return facts?.['ready'] === true && facts['__app'] === true }, 60_000)
  expect(up, 'the app page never became an app tab').toBe(true)
}

/** Loads the app's page again, and waits for the new document to be up as an app tab. */
export async function reloadPage (app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(async ({ webContents }, address) => {
    const newest = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (newest === undefined) return
    await newest.executeJavaScript('document.body.dataset.stale = "true"')
    newest.reload()
  }, url)
  const fresh = await waitFor(async () => { const facts = await pageFacts(app, url); return facts !== null && facts['ready'] === true && !('stale' in facts) }, 60_000)
  expect(fresh, 'the page was not loaded again').toBe(true)
  await waitForAppPage(app, url)
}

export interface Running {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly userData: string
  readonly url: string
  close (): Promise<void>
}

export interface LoopbackApp extends Running {
  readonly served: ServedApp
}

/** The bare-echo app opened on a loopback address, its install question answered, and the page up as an app tab. */
export async function openLoopbackApp (options: Parameters<typeof launchShell>[0] = {}): Promise<LoopbackApp> {
  const served = await serveBareEcho()
  const { app, chrome } = await launchShell(options)
  await stubNativeDialogs(app)
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  await waitForAddressBarStable(chrome)
  const url = `${served.origin}/`
  await clickAddressBarRetrying(chrome, url)
  await answerAccepting(app)
  await waitForAppPage(app, url)
  return {
    app, chrome, userData, url, served,
    close: async () => { await closeElectronApp(app); await served.close() }
  }
}

export interface IpnsApp extends Running {
  readonly gateway: Awaited<ReturnType<typeof startNamedGateway>>
  /** The IPNS key the app is published under, and another one that is not it. */
  readonly key: string
  readonly otherKey: string
  readonly origin: string
  /** The allow-list file the shell reads. */
  readonly listFile: string
  /** Waits until the app is pinned, which is when its files are in the bundle a worker's pack is read from. */
  waitPinned (): Promise<void>
}

/** Replaces the allow-list file whole, so a read never sees half of one. */
export function writeAllowList (path: string, keys: readonly string[]): void {
  const next = `${path}.next`
  writeFileSync(next, JSON.stringify({ format: 'orivon-bare-allowlist/1', issued: new Date().toISOString(), keys }))
  renameSync(next, path)
}

/** The time the profile's kept copy of the list was last read, in milliseconds: it moves at every read, so it says one happened. */
export function allowListReadAt (userData: string): number | undefined {
  try {
    return (JSON.parse(readFileSync(join(userData, 'bare-allow-list.json'), 'utf8')) as { readAt?: number }).readAt
  } catch {
    return undefined
  }
}

/** The bare-echo app published under an IPNS key to the fixture gateway, the key on the list or not, and opened as a first visit allows it, in a private window when `privateWindow` says so. */
export async function openIpnsApp (options: { listed: boolean, privateWindow?: true }): Promise<IpnsApp> {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-bare-worker-'))
  const gateway = await startNamedGateway({ echo: await withDeclaredTree(appFiles()), other: { 'index.html': 'another site' } }, { ipnsKeys: ['echo', 'other'] })
  const key = gateway.keys['echo'] as string
  const otherKey = gateway.keys['other'] as string
  const listFile = join(dir, 'allowlist.json')
  writeAllowList(listFile, [options.listed ? key : otherKey])
  const origin = `https://${key}.ipns.orivon`
  const url = `${origin}/`
  const env = {
    ORIVON_TEST_ETH_FIXTURES: '{}',
    ...ipfsGatewayEnv(gateway),
    ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '500',
    ORIVON_TEST_BARE_ALLOW_LIST: listFile,
    ORIVON_TEST_BARE_ALLOW_LIST_REFRESH_MS: '400'
  }
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER, ...(options.privateWindow === true ? ['--orivon-private'] : [])],
    ...(options.privateWindow === true ? { reuseProfile: await profileThatReadsIpfs(env) } : {}),
    env
  })
  const close = async (): Promise<void> => {
    await closeElectronApp(app)
    await gateway.close()
    rmSync(dir, { recursive: true, force: true })
  }
  try {
    await stubNativeDialogs(app)
    const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 30_000)
    if (!listening) throw new Error('the verifier host never reported listening')
    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    await waitFor(async () => await shellWindowCount(app) === 2)
    const chrome = findChrome(app)
    await waitForAddressBarStable(chrome)
    await clickAddressBarRetrying(chrome, `ipns://${key}`)
    await waitQuestion(app, 60_000)
    await answerQuestion(app, 'Grant all')
    const entered = await waitForTab(chrome, { address: `ipns://${key}/`, title: 'Bare echo' }, 60_000)
    expect(entered.ok, JSON.stringify(entered.info)).toBe(true)
    await waitForAppPage(app, url)
    return {
      app, chrome, userData, url, gateway, key, otherKey, origin, listFile, close,
      waitPinned: async () => { expect(await waitFor(() => existsSync(pinPath(userData, origin)), 60_000), 'the app was never pinned').toBe(true) }
    }
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
}

// ---- The question ----

/** Waits for the question a worker's start raises, past its guard, and answers what it says. */
export async function waitForWorkerQuestion (app: ElectronApplication): Promise<Page> {
  const panel = await waitQuestion(app, 30_000)
  await panel.waitForSelector('.q:not(.arming)')
  return panel
}

const allowButton = (panel: Page): ReturnType<Page['locator']> => panel.locator('.q .btn-row .btn[data-button="1"]')

/** Moves the pointer onto Allow, which is what arms it after the guard, and returns where it is. */
export async function pointAtAllow (panel: Page): Promise<{ x: number, y: number }> {
  const box = await allowButton(panel).boundingBox()
  if (box === null) throw new Error('Allow is not on screen')
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await panel.mouse.move(at.x, at.y)
  return at
}

/** Presses where the pointer is, `times` in a row, as fast as a person's double press can be; the panel may close under the last one. */
export async function pressAt (panel: Page, at: { x: number, y: number }, times: number): Promise<void> {
  try {
    for (let press = 0; press < times; press += 1) await panel.mouse.click(at.x, at.y)
  } catch (error) {
    if (!/closed|destroyed/.test(String(error))) throw error
  }
}

/** The label on Allow now. */
export const allowLabel = async (panel: Page): Promise<string> => (await allowButton(panel).textContent({ timeout: 2_000 }).catch(() => null)) ?? ''

/** Allows the question that is up, the way a person does: the pointer onto Allow, then two presses. */
export async function allowWithTwoPresses (app: ElectronApplication): Promise<void> {
  const panel = await waitForWorkerQuestion(app)
  await pressAt(panel, await pointAtAllow(panel), 2)
}

/** Answers the question with the way out. */
export async function declineWorker (app: ElectronApplication): Promise<void> {
  await answerQuestion(app, "Don't allow")
}

// ---- Processes ----

/** Whether this executable is a Bare runtime. */
export const isBareExecutable = (exe: string | undefined): boolean => exe !== undefined && /(^|[\\/])bare(\.exe)?$/.test(exe)

/** The pids of the Bare processes under `rootPid`, the shell's own pid: what a shell that runs no worker has none of. */
export async function bareUnder (rootPid: number): Promise<number[]> {
  const table = await readProcessTable()
  if (table === undefined) throw new Error('the process table could not be read')
  return processesUnder(table, rootPid).filter((pid) => pid !== rootPid && isBareExecutable(table.get(pid)?.exe))
}

/** Whether `pid` is a running Bare process, wherever it sits in the tree. */
export async function bareRunning (pid: number): Promise<boolean> {
  const table = await readProcessTable()
  if (table === undefined) throw new Error('the process table could not be read')
  return isBareExecutable(table.get(pid)?.exe)
}

/** Waits for `pid` to be gone. */
export async function goneWithin (pid: number, timeoutMs: number): Promise<boolean> {
  return await waitFor(async () => !(await bareRunning(pid)), timeoutMs)
}

// ---- The report ----

export interface BareReading {
  readonly state: string
  readonly workers: ReadonlyArray<{ kind: string, key: string | null, entry: string, pid: number | null, startedAt: string }>
  readonly runtime: { state: string, version: string | null, detail: string }
  readonly allowList: { state: string, readAt: string | null, keys: number, lastError: string | null }
  readonly handles: { held: number, exitedAwaitingPage: number }
  readonly refusals: ReadonlyArray<{ at: string, kind: string, gate: string, code: string }>
}

let reportReads = 0

/**
 * What `orivon://report` says of the Bare workers now: the report is opened in a tab of its own, a fresh description makes it
 * build its preview again, and the tab is closed once read, which brings the app's own tab back in front.
 */
export async function readBareReport (app: ElectronApplication, chrome: Page): Promise<BareReading> {
  const runCommand = async (id: string): Promise<void> => { await chrome.evaluate((command) => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand(command) }, id) }
  await runCommand('report.open')
  expect(await waitFor(() => app.windows().some((page) => page.url().startsWith('orivon://report') && !page.isClosed()))).toBe(true)
  const page = app.windows().find((candidate) => candidate.url().startsWith('orivon://report') && !candidate.isClosed()) as Page
  await page.waitForSelector('#report-what')
  reportReads += 1
  const stamp = `bare-worker-spec-${String(reportReads)}`
  await page.fill('#report-what', stamp)
  let report: { description?: string, diagnostics: { browser?: { bareWorkers?: BareReading } } | null } = { diagnostics: null }
  expect(await waitFor(async () => {
    // The preview is empty until main has built it once.
    const text = await page.locator('#report-preview').textContent() ?? ''
    report = text === '' ? { diagnostics: null } : JSON.parse(text) as typeof report
    return report.description === stamp && report.diagnostics !== null
  }, 20_000), `the report never carried its diagnostics: ${JSON.stringify(report).slice(0, 300)}`).toBe(true)
  await runCommand('tab.close')
  expect(await waitFor(() => !app.windows().some((candidate) => candidate.url().startsWith('orivon://report') && !candidate.isClosed()))).toBe(true)
  const reading = report.diagnostics?.browser?.bareWorkers
  if (reading === undefined) throw new Error(`the report has no Bare group: ${JSON.stringify(report.diagnostics).slice(0, 300)}`)
  return reading
}

/** The pid of the one worker the report names, or a failure that says what it names instead. */
export function onlyWorker (reading: BareReading): { kind: string, key: string | null, entry: string, pid: number } {
  const [worker] = reading.workers
  if (reading.workers.length !== 1 || worker === undefined || worker.pid === null) throw new Error(`the report does not name exactly one worker with a pid: ${JSON.stringify(reading.workers)}`)
  return { ...worker, pid: worker.pid }
}

// ---- The permissions ----

/** Opens Settings, Web3sites, and answers the app's row there with its panel open, once it lists the app. */
export async function openAppCard (app: ElectronApplication, chrome: Page, origin: string): Promise<{ settings: Page, card: ReturnType<Page['locator']> }> {
  const settings = await openSettings(app, chrome, '/apps')
  const card = settings.locator(`.w3s-site[data-origin="${origin}"]`)
  await card.waitFor({ timeout: 20_000 })
  await card.locator('.w3s-toggle').click()
  await card.locator('.w3s-panel').waitFor({ timeout: 20_000 })
  return { settings, card }
}

/** The switch of the card's Bare worker row, and what the row says under it. */
export async function bareRow (card: ReturnType<Page['locator']>): Promise<{ on: boolean, note: string }> {
  const row = card.locator('.perm[data-capability="bare.worker"]')
  await row.waitFor({ timeout: 20_000 })
  return { on: await row.locator('input').isChecked(), note: (await row.locator('.perm-note').allTextContents()).join(' ') }
}

/** Presses the card's Bare worker switch from the keyboard, as other specs do: the input is drawn as a track. */
export async function flipBareRow (card: ReturnType<Page['locator']>, on: boolean): Promise<void> {
  const input = card.locator('.perm[data-capability="bare.worker"] input')
  await input.focus()
  await input.press('Space')
  expect(await waitFor(async () => (await input.isChecked()) === on, 10_000)).toBe(true)
}

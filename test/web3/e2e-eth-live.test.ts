// Real `.eth` sites, live and opt-in (ORIVON_ETH_LIVE=1; the PR suite never sets it): a fresh profile with the
// product's own defaults (secure DNS, the light client, the default profile, the default Web3 Score provider, the IPFS
// node), no fixture and no seam. Each name is typed in the address bar and waited for until the site's own page shows.
// A name that does not show is tried once more on another fresh profile, and both tries are reported. The result,
// a screenshot and the words of the page go to ORIVON_ETH_LIVE_OUT. It needs the network, the e2e build and the
// local nodes' files (scripts/build/fetch-local-nodes.mjs); .github/workflows/eth-canary.yml runs it every night
// under a wrong clock, another time zone or language, and awkward profile paths (scripts/ci/eth-canary.mjs), and on
// bad networks, one named site and one try (scripts/ci/eth-canary-network.mjs).
//
//   node scripts/build/build-e2e.mjs && ORIVON_ETH_LIVE=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-live.test.ts
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import type { ElectronApplication, Page, Request, Response } from 'playwright'
import { OTHER_SITES, SITES } from '../../scripts/ci/eth-canary-sites.mjs'
import { DEFAULT_SCORE_PROVIDER } from '../../src/main/settings/schema.js'
import { CUT_SHORT_PAGE, PROXY_ASKS_PAGE, renderErrorPage } from '../../src/protocols/verifier-host/serve/error-pages.js'
import type { ErrorPage } from '../../src/protocols/verifier-host/serve/error-pages.js'
import { overlayShown, safely, waitOverlay } from '../support/auth-support.js'
import { launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { activeTabInfo, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, waitForAddressBarStable } from '../support/e2e-helpers.js'

const LIVE = process.env['ORIVON_ETH_LIVE'] === '1'
const SETTING = process.env['ORIVON_ETH_LIVE_SETTING'] ?? 'default'
const PROFILE_PARENT = process.env['ORIVON_ETH_LIVE_PROFILE_PARENT']
const LANG = process.env['ORIVON_ETH_LIVE_LANG']
const OUT = resolve(process.env['ORIVON_ETH_LIVE_OUT'] ?? join('qa-artifacts', 'eth-canary', SETTING))

/** The longest one try waits for a site. A first visit syncs the light client and reads the site from IPFS; a row on a slow line sets it longer. */
const WATCH_MS = Number(process.env['ORIVON_ETH_LIVE_WATCH_MS'] ?? 120_000)
/** An error page unchanged this long is what the person is left with: the try ends. A network that is away for a while sets it past its return. */
const ERROR_SETTLED_MS = Number(process.env['ORIVON_ETH_LIVE_ERROR_SETTLED_MS'] ?? 30_000)
/** Read Settings' light client rows after every try, not only a failed or slow one. */
const ALWAYS_SETTINGS = process.env['ORIVON_ETH_LIVE_SETTINGS'] === '1'
const ATTEMPTS = Number(process.env['ORIVON_ETH_LIVE_ATTEMPTS'] ?? 2)
/** A row that puts the computer to sleep after, or during, the first load (scripts/ci/eth-canary-sleep.mjs). */
const SLEEP = process.env['ORIVON_ETH_LIVE_SLEEP'] === undefined ? undefined : JSON.parse(process.env['ORIVON_ETH_LIVE_SLEEP']) as { forS: number, duringLoad?: boolean }
const WAKE_FILE = process.env['ORIVON_ETH_LIVE_WAKE_FILE'] ?? ''
/** A site that took longer than this keeps its log lines and its slowest files, although it opened. */
const SLOW_MS = 30_000
const POLL_MS = 250

/** The username and password of a proxy that asks for them, `name:password`: typed once, into the sheet that asks. */
const PROXY_SIGN_IN = process.env['ORIVON_ETH_LIVE_PROXY_SIGN_IN']

const FAILURE_TITLES = new Set([PROXY_ASKS_PAGE.title, CUT_SHORT_PAGE.title, ...(['not-synced', 'unverifiable', 'unavailable', 'not-found', 'invalid-name', 'unsupported'] as const satisfies readonly ErrorPage[])
  .map((failure) => /<title>(.*?)<\/title>/.exec(renderErrorPage(failure, '', '').html)?.[1] ?? '')])

type Site = (typeof SITES | typeof OTHER_SITES)[number]

const NAMED = process.env['ORIVON_ETH_LIVE_SITES']?.split(',')
const CHOSEN: readonly Site[] = NAMED === undefined
  ? SITES
  : NAMED.map((name) => {
    const found = [...SITES, ...OTHER_SITES].find((site) => site.name === name)
    if (found === undefined) throw new Error(`no site ${name} in scripts/ci/eth-canary-sites.mjs`)
    return found
  })

interface Attempt {
  readonly ok: boolean
  readonly ms: number
  /** Milliseconds from Enter to each step, when it was seen. */
  readonly steps: { proxyAskedMs?: number, syncedMs?: number, errorPageMs?: number, titleMs?: number, readableMs?: number, shownMs?: number }
  /** The page's own files: what was asked for and what had arrived when the try ended. */
  readonly files: Files
  /** The site's files that took longest, when it opened slowly. */
  readonly slowest?: readonly string[]
  readonly title: string
  /** What the page said, when the site did not show. */
  readonly words: string
  readonly screenshot?: string
  /** What a try that did not open left behind. */
  readonly evidence?: Evidence
}

interface Evidence {
  /** What the address bar says. */
  readonly address: string
  /** Every page but the shell's own: during a load that hangs, the tab may still show the page before. */
  readonly pages: ReadonlyArray<{ url: string, title: string, loading: boolean, words: string }>
  readonly screenshots: readonly string[]
  /** The last lines of the main process's log. */
  readonly log: readonly string[]
}

interface Files {
  readonly asked: number
  readonly arrived: number
  /** Bytes of the files that arrived. */
  readonly arrivedBytes: number
  /** Bytes of every file that said its size, arrived or not. */
  readonly neededBytes: number
  /** Files that never said a size, so `neededBytes` leaves them out. */
  readonly unsized: number
  readonly missing: readonly string[]
}

interface Result {
  readonly setting: string
  seen?: Record<string, unknown>
  /** Orivon's own names for its processes, for what measures them from outside (eth-canary-weak.mjs). */
  processes?: Array<{ pid: number, name: string }>
  readonly sites: Array<{ name: string, attempts: Attempt[] }>
  readonly settings: Array<{ state: string, checkpoint: string }>
  readonly log: string[]
  /** Times are milliseconds from the network coming back after waking (negative: before it); `first` is from Enter unless the sleep interrupted it. */
  sleep?: { first: Attempt, second: Attempt, reload?: Reload, afterWake: string[] }
}

interface Reload { readonly ok: boolean, readonly ms: number, readonly title: string, readonly words: string }

const result: Result = { setting: SETTING, sites: CHOSEN.map(({ name }) => ({ name, attempts: [] })), settings: [], log: [] }

async function save (): Promise<void> {
  await mkdir(OUT, { recursive: true })
  await writeFile(join(OUT, 'result.json'), JSON.stringify(result, null, 2))
}

/** The product's own score provider, which a test launch otherwise empties (test/support/profile-seeds.mjs). */
async function seedProductDefaults (profile: string): Promise<void> {
  const file = join(profile, 'settings.json')
  const stored = await readFile(file, 'utf8').then((text) => JSON.parse(text) as { values?: Record<string, unknown> }, () => ({ values: {} }))
  await writeFile(file, JSON.stringify({ version: 1, values: { ...stored.values, 'web3.scoreProvider': DEFAULT_SCORE_PROVIDER } }))
}

async function launch (): Promise<ElectronApplication> {
  if (PROFILE_PARENT !== undefined) await mkdir(PROFILE_PARENT, { recursive: true })
  const app = await launchElectron({
    appPath: '.',
    // Every value but `off` leaves the product's default in place.
    env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_SECURE_DNS: 'on', ORIVON_DEFAULT_PROFILE: 'on' },
    seedProfile: seedProductDefaults,
    ...(LANG === undefined ? {} : { args: [`--lang=${LANG}`] }),
    ...(PROFILE_PARENT === undefined ? {} : { profileParent: PROFILE_PARENT })
  })
  await waitForAddressBarStable(findChrome(app))
  result.seen = await app.evaluate(({ app: electronApp }) => {
    const { timeZone, calendar, numberingSystem } = Intl.DateTimeFormat().resolvedOptions()
    return {
      appLocale: electronApp.getLocale(),
      systemLocale: electronApp.getSystemLocale(),
      timeZone,
      calendar,
      numberingSystem,
      mainClock: new Date().toISOString(),
      profile: electronApp.getPath('userData')
    }
  })
  return app
}

async function tabAt (app: ElectronApplication, host: string): Promise<{ title: string, loading: boolean } | undefined> {
  return await app.evaluate(({ webContents }, wanted) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed()) continue
      let hostname = ''
      try { hostname = new URL(contents.getURL()).hostname } catch { continue }
      if (hostname === wanted) return { title: contents.getTitle(), loading: contents.isLoading() }
    }
    return undefined
  }, host)
}

/** Whether a picture or a video on the site's page has loaded: such a page has no title, and a video never stops loading. */
async function mediaShown (app: ElectronApplication, host: string): Promise<boolean> {
  return await app.evaluate(async ({ webContents }, wanted) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed()) continue
      let hostname = ''
      try { hostname = new URL(contents.getURL()).hostname } catch { continue }
      if (hostname === wanted) return await contents.executeJavaScript('[...document.images].some((i) => i.complete && i.naturalWidth > 0) || [...document.querySelectorAll("video")].some((v) => v.readyState >= 2)') as boolean
    }
    return false
  }, host).catch(() => false)
}

/** Follows every file the site's pages ask for; `end` says what had arrived, and `onFile` hears the first one beyond the page itself. */
function followFiles (app: ElectronApplication, host: string, onFile: () => void): { end: () => Promise<Files> } {
  const files = new Map<Request, { size?: number, arrived?: number }>()
  const sizes: Array<Promise<void>> = []
  let asked = false
  const own = (request: Request): boolean => request.url().startsWith(`https://${host}/`)
  const onRequest = (request: Request): void => {
    if (!own(request)) return
    files.set(request, {})
    if (asked || request.resourceType() === 'document') return
    asked = true
    onFile()
  }
  const onResponse = (response: Response): void => {
    const length = Number(response.headers()['content-length'])
    const file = files.get(response.request())
    if (file !== undefined && Number.isFinite(length)) file.size = length
  }
  const onFinished = (request: Request): void => {
    const file = files.get(request)
    if (file === undefined) return
    file.arrived = file.size ?? 0
    sizes.push(request.sizes().then(({ responseBodySize }) => { file.arrived = responseBodySize }, () => {}))
  }
  const context = app.context()
  context.on('request', onRequest)
  context.on('response', onResponse)
  context.on('requestfinished', onFinished)
  return {
    end: async () => {
      context.off('request', onRequest)
      context.off('response', onResponse)
      context.off('requestfinished', onFinished)
      await Promise.race([Promise.all(sizes), new Promise((done) => setTimeout(done, 5_000))])
      const all = [...files]
      const arrived = all.filter(([, file]) => file.arrived !== undefined)
      return {
        asked: all.length,
        arrived: arrived.length,
        arrivedBytes: arrived.reduce((sum, [, file]) => sum + (file.arrived ?? 0), 0),
        neededBytes: all.reduce((sum, [, file]) => sum + (file.arrived ?? file.size ?? 0), 0),
        unsized: all.filter(([, file]) => file.arrived === undefined && file.size === undefined).length,
        missing: all.filter(([, file]) => file.arrived === undefined)
          .map(([request, file]) => `${request.url().slice(0, 160)}${file.size === undefined ? '' : ` (${String(file.size)} bytes)`}`).slice(0, 20)
      }
    }
  }
}

/** Whether the page has its title and some text to read, asked in a way that answers while files are still coming. */
async function readable (app: ElectronApplication, host: string): Promise<boolean> {
  const page = app.windows().find((candidate) => {
    try { return new URL(candidate.url()).hostname === host } catch { return false }
  })
  if (page === undefined) return false
  const asked = page.evaluate(() => (document.body?.innerText.trim().length ?? 0) > 0).catch(() => false)
  return await Promise.race([asked, new Promise<boolean>((done) => setTimeout(done, 1_000, false))])
}

async function pageWords (app: ElectronApplication, host: string): Promise<string> {
  const asked = app.evaluate(async ({ webContents }, wanted) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed()) continue
      let hostname = ''
      try { hostname = new URL(contents.getURL()).hostname } catch { continue }
      if (hostname === wanted) return await contents.executeJavaScript('document.body === null ? "" : document.body.innerText') as string
    }
    return ''
  }, host).catch(() => '')
  // A page still loading may never answer, and the result must be written all the same.
  const text = await Promise.race([asked, new Promise<string>((done) => setTimeout(done, 10_000, 'the page did not answer'))])
  return text.replace(/\s+/g, ' ').trim().slice(0, 600)
}

/** The page's own files that took longest to come: address, when each was asked for and how long it took. */
async function slowestFiles (app: ElectronApplication, host: string): Promise<string[]> {
  return await app.evaluate(async ({ webContents }, wanted) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed()) continue
      let hostname = ''
      try { hostname = new URL(contents.getURL()).hostname } catch { continue }
      if (hostname !== wanted) continue
      return await contents.executeJavaScript(`[...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
        .sort((a, b) => b.duration - a.duration).slice(0, 8)
        .map((e) => e.name.slice(0, 160) + ' asked at ' + Math.round(e.startTime) + ' ms, took ' + Math.round(e.duration) + ' ms')`) as string[]
    }
    return []
  }, host).catch(() => [])
}

async function screenshot (app: ElectronApplication, host: string, file: string): Promise<string | undefined> {
  const page = app.windows().find((candidate) => {
    try { return new URL(candidate.url()).hostname === host } catch { return false }
  })
  if (page === undefined) return undefined
  await mkdir(OUT, { recursive: true })
  return await page.screenshot({ path: join(OUT, file), timeout: 10_000 }).then(() => file, () => undefined)
}

async function signInToProxy (app: ElectronApplication, signIn: string): Promise<void> {
  const sheet = await waitOverlay(app, 'auth-sheet')
  await sheet.waitForSelector('#auth-username')
  const [username = '', password = ''] = signIn.split(':')
  await sheet.fill('#auth-username', username)
  await sheet.fill('#auth-password', password)
  await safely(sheet.click('button[type=submit]'))
}

async function visit (app: ElectronApplication, site: Site, attempt: number): Promise<Attempt> {
  const chrome = findChrome(app)
  const logFrom = mainOutput(app).length
  const steps: Attempt['steps'] = {}
  const started = performance.now()
  const since = (): number => Math.round(performance.now() - started)
  await clickAddressBarRetrying(chrome, site.name)
  let title = ''
  let errorSince: { title: string, at: number } | undefined
  let ok = false
  // Said once, for whoever is watching from outside: a row takes the network away at this moment.
  const followed = followFiles(app, site.name, () => { process.stderr.write(`[eth live] ${site.name}: the page's files are being asked for\n`) })
  while (since() < WATCH_MS) {
    // Once: a proxy that asked again would leave its sheet over the page, and the try fails.
    if (PROXY_SIGN_IN !== undefined && steps.proxyAskedMs === undefined && await overlayShown(app, 'auth-sheet')) {
      steps.proxyAskedMs = since()
      await signInToProxy(app, PROXY_SIGN_IN)
    }
    const view = await tabAt(app, site.name)
    title = view?.title ?? title
    if (steps.syncedMs === undefined && /light client synced at block \d+/.test(mainOutput(app).slice(logFrom))) steps.syncedMs = since()
    if (FAILURE_TITLES.has(title)) {
      steps.errorPageMs ??= since()
      if (errorSince?.title !== title) errorSince = { title, at: since() }
      if (since() - errorSince.at >= ERROR_SETTLED_MS) break
    } else {
      errorSince = undefined
      if (steps.titleMs === undefined && view !== undefined && site.title.test(view.title)) steps.titleMs = since()
      if (steps.readableMs === undefined && steps.titleMs !== undefined && !('media' in site) && await readable(app, site.name)) steps.readableMs = since()
      const done = view !== undefined && ('media' in site ? await mediaShown(app, site.name) : !view.loading)
      const address = done ? (await activeTabInfo(chrome)).address ?? '' : ''
      if (view !== undefined && done && site.title.test(view.title) && [`ipfs://${site.name}`, `bzz://${site.name}`].some((start) => address.startsWith(start))) {
        ok = true
        steps.shownMs = since()
        steps.readableMs ??= steps.shownMs
        break
      }
    }
    await new Promise((done) => setTimeout(done, POLL_MS))
  }
  const ms = since()
  // The last file's end is reported a moment after the page stops loading.
  if (ok) await new Promise((done) => setTimeout(done, 1_000))
  const files = await followed.end()
  const words = ok ? '' : await pageWords(app, site.name)
  const shot = await screenshot(app, site.name, `${site.name}-${String(attempt)}${ok ? '' : '-failed'}.png`)
  const evidence = ok ? undefined : await keepEvidence(app, `${site.name}-${String(attempt)}-failed`)
  const slowest = ok && ms > SLOW_MS ? await slowestFiles(app, site.name) : undefined
  return { ok, ms, steps, title, words, files, ...(slowest === undefined ? {} : { slowest }), ...(shot === undefined ? {} : { screenshot: shot }), ...(evidence === undefined ? {} : { evidence }) }
}

/** Everything that says why a try did not open, each part bounded in time: a hung page must not take the rest with it. */
async function keepEvidence (app: ElectronApplication, name: string): Promise<Evidence> {
  const within = async <T>(work: Promise<T>, otherwise: T): Promise<T> => await Promise.race([work.catch(() => otherwise), new Promise<T>((done) => setTimeout(done, 10_000, otherwise))])
  const address = await within(activeTabInfo(findChrome(app)).then((tab) => tab.address ?? ''), '')
  const pages = await within(app.evaluate(async ({ webContents }) => await Promise.all(webContents.getAllWebContents()
    .filter((contents) => !contents.isDestroyed() && !contents.getURL().startsWith('orivon-shell:'))
    .map(async (contents) => {
      const read = contents.executeJavaScript('document.body === null ? "" : document.body.innerText') as Promise<string>
      const words = await Promise.race([read.catch(() => ''), new Promise<string>((done) => setTimeout(done, 3_000, 'the page did not answer'))])
      return { url: contents.getURL(), title: contents.getTitle(), loading: contents.isLoading(), words: words.replace(/\s+/g, ' ').trim().slice(0, 600) }
    }))), [])
  const screenshots: string[] = []
  await mkdir(OUT, { recursive: true })
  for (const [index, page] of app.windows().filter((candidate) => !candidate.url().startsWith('orivon-shell:')).entries()) {
    const file = `${name}-page-${String(index + 1)}.png`
    if (await page.screenshot({ path: join(OUT, file), timeout: 10_000 }).then(() => true, () => false)) screenshots.push(file)
  }
  return { address, pages, screenshots, log: mainOutput(app).split('\n').slice(-200) }
}

/** The light client's state and checkpoint, as Settings > Web3 says them. */
async function settingsRows (app: ElectronApplication): Promise<{ state: string, checkpoint: string }> {
  await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3') })
  let settings: Page | undefined
  await waitFor(() => { settings = app.windows().find((w) => w.url().startsWith('orivon://settings')); return settings !== undefined })
  const row = async (id: string): Promise<string> => (await settings?.locator(`#row-${id} .value`).textContent({ timeout: 10_000 }).catch(() => '')) ?? ''
  return { state: await row('web3-state'), checkpoint: await row('web3-checkpoint') }
}

/** When the network was back after waking, once the row's runner has said so. */
async function woken (): Promise<{ networkBack: number }> {
  for (;;) {
    const said = await readFile(WAKE_FILE, 'utf8').then((text) => JSON.parse(text) as { networkBack: number }, () => undefined)
    if (said !== undefined) return said
    await new Promise((done) => setTimeout(done, POLL_MS))
  }
}

/** The main process's lines from here on, each with the seconds since `from`: where the time after waking went. */
function followLog (app: ElectronApplication, from: number): { lines: string[], stop: () => void } {
  let read = mainOutput(app).length
  const lines: string[] = []
  const take = (): void => {
    const all = mainOutput(app)
    const end = all.lastIndexOf('\n') + 1
    if (end <= read) return
    const at = ((Date.now() - from) / 1000).toFixed(1)
    for (const line of all.slice(read, end).split('\n')) {
      if (/\[(verifier|ipfs-node|swarm-node|route|main)\]|light client|checkpoint|clock|resume/i.test(line) && lines.length < 300) lines.push(`${at}s ${line.slice(0, 300)}`)
    }
    read = end
  }
  const timer = setInterval(take, 500)
  return { lines, stop: () => { take(); clearInterval(timer) } }
}

/** Reloads the tab at the site and waits for its own page again. */
async function reload (app: ElectronApplication, site: Site, from: number): Promise<Reload> {
  await app.evaluate(({ webContents }, wanted) => {
    const found = webContents.getAllWebContents().find((contents) => contents.getURL().includes(`//${wanted}`))
    const state = globalThis as unknown as { ethReload: { done: boolean, id: number } }
    state.ethReload = { done: false, id: found?.id ?? -1 }
    found?.once('did-finish-load', () => { state.ethReload.done = true })
    found?.reload()
  }, site.name)
  let title = ''
  let errorSince: number | undefined
  while (Date.now() - from < WATCH_MS) {
    const view = await app.evaluate(({ webContents }) => {
      const state = (globalThis as unknown as { ethReload: { done: boolean, id: number } }).ethReload
      const contents = webContents.fromId(state.id)
      return contents === undefined ? undefined : { done: state.done && !contents.isLoading(), title: contents.getTitle() }
    })
    title = view?.title ?? title
    if (view?.done === true && site.title.test(view.title)) return { ok: true, ms: Date.now() - from, title, words: '' }
    errorSince = FAILURE_TITLES.has(title) ? errorSince ?? Date.now() : undefined
    if (errorSince !== undefined && Date.now() - errorSince >= ERROR_SETTLED_MS) break
    await new Promise((done) => setTimeout(done, POLL_MS))
  }
  return { ok: false, ms: Date.now() - from, title, words: await pageWords(app, site.name) }
}

/** `tried`, started at `at`, with its times counted from `from` instead. */
function since (tried: Attempt, at: number, from: number): Attempt {
  const { readableMs } = tried.steps
  return { ...tried, ms: at + tried.ms - from, steps: { ...tried.steps, ...(readableMs === undefined ? {} : { readableMs: at + readableMs - from }) } }
}

/** The first site, then a sleep, then at once a second name in a new tab and a reload of the first. */
async function sleepOver (app: ElectronApplication, during: boolean): Promise<boolean> {
  const [site, other] = SITES
  if (site === undefined || other === undefined) throw new Error('the sleep rows need two sites')
  const started = Date.now()
  let first = await visit(app, site, 1)
  result.sites[0]?.attempts.push(first)
  console.log(`[eth live] ${SETTING} ${site.name} before the rest: ${JSON.stringify({ ...first, evidence: undefined })}`)
  if (!first.ok && !during) return false
  if (!during) process.stderr.write('[eth live] ready to sleep\n')
  const { networkBack } = await woken()
  const log = followLog(app, networkBack)
  if (during) first = since(first, started, networkBack)
  const again = during ? undefined : reload(app, site, networkBack)
  await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { newTab: () => void } }).orivonShell.newTab() })
  const asked = Date.now()
  const tried = await visit(app, other, 1)
  const second = since(tried, asked, networkBack)
  const reloaded = await again
  log.stop()
  result.sleep = { first, second, ...(reloaded === undefined ? {} : { reload: reloaded }), afterWake: log.lines }
  await save()
  console.log(`[eth live] after waking: ${JSON.stringify({ first: first.ms, second: { ok: second.ok, ms: second.ms, words: second.words }, reload: reloaded })}\n${log.lines.join('\n')}`)
  return second.ok && (reloaded?.ok ?? first.ok)
}

it.skipIf(!LIVE)(`opens real .eth sites from a fresh profile (${SETTING})`, async () => {
  let waiting: readonly Site[] = CHOSEN
  for (let attempt = 1; attempt <= ATTEMPTS && waiting.length > 0; attempt++) {
    const app = await launch()
    try {
      const failed: Site[] = []
      if (SLEEP !== undefined && !await sleepOver(app, SLEEP.duringLoad === true)) failed.push(...waiting)
      for (const site of SLEEP === undefined ? waiting : []) {
        const tried = await visit(app, site, attempt)
        result.sites.find((entry) => entry.name === site.name)?.attempts.push(tried)
        // The evidence's log lines were printed as they came.
        console.log(`[eth live] ${SETTING} ${site.name} try ${String(attempt)}: ${JSON.stringify({ ...tried, evidence: tried.evidence && { ...tried.evidence, log: undefined } })}`)
        if (!tried.ok) failed.push(site)
        result.processes = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().flatMap(({ pid, serviceName, name }) => {
          const known = name ?? serviceName
          return known === undefined ? [] : [{ pid, name: known }]
        })).catch(() => [])
        await save()
      }
      waiting = failed
      if (ALWAYS_SETTINGS || failed.length > 0 || result.sites.some((entry) => entry.attempts.some((tried) => tried.slowest !== undefined))) {
        const rows = await settingsRows(app).catch((error: unknown) => ({ state: `unreadable: ${String(error)}`, checkpoint: '' }))
        const lines = mainOutput(app).split('\n').filter((line) => /\[verifier\]|\[ipfs-node\]|\[privacy\]|light client|checkpoint|secure dns|clock/i.test(line)).slice(-60)
        result.settings.push(rows)
        result.log.push(...lines)
        console.log(`[eth live] settings: ${JSON.stringify(rows)}\n${lines.join('\n')}`)
      }
    } finally {
      await save()
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    }
  }
  console.log(`[eth live] seen: ${JSON.stringify(result.seen)}`)
  expect(waiting.map((site) => site.name), `${SETTING}: sites that did not show; ${join(OUT, 'result.json')} says what did`).toEqual([])
}, ATTEMPTS * (CHOSEN.length * WATCH_MS + 180_000) + (SLEEP === undefined ? 0 : SLEEP.forS * 1000 + 3 * WATCH_MS))

// A name resolver for a namespace installed while the browser runs serves its names with no restart, on a computer with no proxy, with a
// manual proxy and with a proxy script its desktop names; where the computer has a proxy the sessions follow the one script Orivon
// composes from that setting (the report says so), and the name never reaches the computer's proxy (the harness's fake proxy logs every request and tunnel). Moving
// the resolver below Chromium, the built-in engine, changes the next load of the same name with no restart. The proxy carries an
// ordinary site all the while, so a proxy that never saw the name is a proxy that was in use. A second case installs the same resolver into a
// launch that did not map its namespace: every session kind's script answers the name front, and the load is what the switch for the launch's names
// says (held for a restart, or opened through the front), with neither the computer's proxy nor its resolver ever asked.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-resolver-live.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { FIXTURE_NAMESPACE, fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { LAUNCH_NAMES_ON_FRONT } from '../../src/main/route/proxy-mirror/name-feed.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { readNetLog, startNetLog, stopNetLog } from '../web3/root-dot-support.js'
import { gnomeProxy, gnomeScriptProxy, launchWithoutDesktop, report, reportedMirror, resolved, startLoggingProxy, startScriptServer, visitReporting, waitForAnswer } from '../web3/system-proxy-support.js'
import type { LoggingProxy, ScriptServer, SystemProxyDetail } from '../web3/system-proxy-support.js'
import { installResolver, resolvedServer, resolverRulesFor, RESTART_WORDS, sheetOnceShown } from './held-namespace-support.js'

const LINUX = process.platform === 'linux'
const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const NAME = 'site.fixturens'
const PAGE_TITLE = 'live namespaces fixture'
const PAGE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${PAGE_TITLE}</title><body>opened from a resolver installed while the browser ran</body>` }
const ORDINARY = 'http://ordinary.test:8080/'
const ORDINARY_TITLE = 'ordinary via the proxy'
const OWN = 'Own names'
const ENGINE = 'Chromium'
const HEADING = `Names ending ${FIXTURE_NAMESPACE}`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 3 + 420_000

let scratch = ''

beforeAll(() => { scratch = mkdtempSync(join(tmpdir(), 'orivon-name-resolver-live-')) })

afterAll(async () => {
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The content identifier the fixture gateway gives `PAGE`: the same for the same files, so the resolver's table can name it before the rig that serves both exists. */
async function pageIdentifier (): Promise<string> {
  const probe = await startFixtureGateway({ page: PAGE }, {})
  try {
    return probe.roots['page']!
  } finally {
    await probe.close()
  }
}

/** Installs the resolver offered at `ORIGIN` as a person adds it from a site: the one question, and no restart, since the launch mapped the namespace. */
async function install (app: ElectronApplication): Promise<string> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `${ORIGIN}/`)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  let outcome = ''
  const done = await waitFor(async () => {
    const hook = await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall?: { outcomes: Array<{ outcome: string, restartFor?: readonly string[] }> } }).__orivonDevIntegrationInstall?.outcomes ?? [])
    if (hook.length === 0) return false
    outcome = `${hook[0]!.outcome} restartFor=${JSON.stringify(hook[0]!.restartFor ?? [])}`
    return true
  }, 90_000)
  return done ? outcome : 'no outcome'
}

/** Moves the resolver of the namespace below Chromium on the name-resolution page, with the keys a person without a mouse uses. */
async function moveBelowEngine (app: ElectronApplication, chrome: Page): Promise<boolean> {
  const page = await openIntegrations(app, chrome, '/type/name-resolution')
  const row = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: HEADING }) }).locator('.irow', { hasText: OWN })
  await row.locator('.drag-grip').focus()
  await page.keyboard.press('Alt+ArrowDown')
  return await waitFor(async () => JSON.stringify(await namesUnder(page, HEADING)) === JSON.stringify([ENGINE, OWN]), 30_000)
}

interface Computer {
  readonly name: string
  /** The environment that gives the launch this computer's proxy, and what to start for it. */
  readonly settings: (proxy: LoggingProxy, scripts: ScriptServer) => Record<string, string>
  /** What the mirror's report says the sessions follow, where the computer has a proxy. */
  readonly composedFrom: 'direct' | 'manual' | 'script'
  /** The log line that says the mirror took the setting. */
  readonly mirrored: string | undefined
}

const COMPUTERS: readonly Computer[] = [
  { name: 'no proxy', settings: () => ({}), composedFrom: 'direct', mirrored: undefined },
  { name: 'a manual proxy', settings: (proxy) => gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port).env, composedFrom: 'manual', mirrored: 'system proxy: copied (gnome, manual, copied)' },
  { name: 'a proxy script the desktop names', settings: (proxy, scripts) => {
    scripts.serve(`function FindProxyForURL(url, host) { return "PROXY 127.0.0.1:${String(proxy.port)}" }`)
    return gnomeScriptProxy(mkdtempSync(join(scratch, 'desktop-')), scripts.url).env
  }, composedFrom: 'script', mirrored: 'system proxy: copied (gnome, script, copied)' }
]

/** Every session kind's answer for `url`, as one list of distinct answers. */
async function answersFor (app: ElectronApplication, url: string): Promise<string[]> {
  return [...new Set(Object.values(await resolved(app, url)))]
}

describe.each(COMPUTERS)('on a computer with $name', (computer) => {
  const gated = computer.mirrored !== undefined && !LINUX
  it.skipIf(gated)('serves a resolver installed while the browser runs with no restart, never puts its names to the computer\'s proxy, and follows the resolver below Chromium', async () => {
    await runPhase(`name-resolver-live-${computer.name.replaceAll(' ', '-')}`, async (check) => {
      const cid = await pageIdentifier()
      const resolver = await withDeclaredTree(fixturensResolverFiles({ title: OWN, names: { [NAME]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } } } }))
      const rig = await startRig({ resolver, page: PAGE }, {})
      const proxy = await startLoggingProxy()
      proxy.serve('ordinary.test:8080', ORDINARY_TITLE)
      const scripts = await startScriptServer()
      let running: ElectronApplication | undefined
      try {
        const env = computer.settings(proxy, scripts)
        const app = await launchWithoutDesktop(async () => await launchPhase(rig, { names: { [SITE]: 'resolver' }, env: { ORIVON_TEST_KNOWN_NAMESPACES: FIXTURE_NAMESPACE, ...env } }))
        running = app
        await stubNativeDialogs(app)
        const chrome = findChrome(app)
        if (computer.mirrored !== undefined) {
          check('the mirror took the computer\'s setting', await waitFor(() => mainOutput(app).includes(computer.mirrored!), 90_000))
          await waitForAnswer(app, ORDINARY, /^PROXY 127\.0\.0\.1:\d+$/, 45_000)
        }
        const opens = async (address: string, title: string): Promise<boolean> => {
          await clickAddressBarRetrying(chrome, address)
          const shown = await waitForTab(chrome, { title }, 60_000)
          if (!shown.ok) console.warn(`[name-resolver-live] expected ${title}: ${JSON.stringify(shown.info)}`)
          return shown.ok
        }

        // Only a computer with a proxy has one to carry the ordinary site: with none, the site is a name nothing resolves.
        const ordinary = computer.mirrored === undefined ? undefined : await visitReporting(app, chrome, ORDINARY, ORDINARY_TITLE)
        if (ordinary !== undefined) check(`an ordinary site opens through the computer's proxy (${JSON.stringify(ordinary)})`, ordinary.result === 'page' && proxy.seen.some((line) => line.includes('ordinary.test')))
        if (ordinary !== undefined) {
          // The runtime's own requests (no session) follow the same script, and not the dead end the launch pointed them at until it was set.
          const fromMain = await app.evaluate(async ({ net }, url) => { try { return `status ${String((await net.fetch(url)).status)}` } catch (error) { return String(error) } }, ORDINARY)
          check(`a request of the runtime's own is carried by the proxy too (${fromMain})`, fromMain === 'status 200' && proxy.seen.filter((line) => line === 'GET http://ordinary.test:8080/').length >= 2)
        }
        const reported = await reportedMirror(app, chrome)
        const detail: SystemProxyDetail | undefined = reported.detail
        if (computer.mirrored !== undefined) {
          check(`the report says the sessions follow the composed script, made from the computer's setting, checked, with its size and the count of sessions on it (${JSON.stringify(detail)})`,
            detail?.config === 'composed' && detail.composedFrom === computer.composedFrom && detail.check === 'agrees' && (detail.bytes ?? 0) > 0 && (detail.sessions?.composed ?? 0) > 0)
          check('and no script text is in the report', !JSON.stringify(reported.text).includes('FindProxyForURL'))
        }

        const added = await install(app)
        check(`the resolver is added with no restart named (${added})`, added === 'installed restartFor=[]')
        check('the name opens from what the resolver named, with no restart', await opens(`https://${NAME}/`, PAGE_TITLE))
        check('every session kind answers the name DIRECT, as the launch rules carry it', JSON.stringify(await answersFor(app, `https://${NAME}/`)) === JSON.stringify(['DIRECT']))

        check('the name moved below Chromium on the page, with no question', await moveBelowEngine(app, chrome))
        // Chromium is first now, and its path finds no such name: the verifier answers that nothing is here, where the resolver's page was.
        const nothing = await opens(`https://${NAME}/`, 'Nothing here')
        report(`name resolver live, ${computer.name}`, { ordinary, detail, afterMove: nothing, proxySaw: proxy.seen.filter((line) => !line.includes('gvt1.com')), lines: reported.lines })
        check('the next load of the same name goes Chromium\'s path and finds nothing, with no restart', nothing)

        check(`the computer's proxy was never asked about the name (${JSON.stringify(proxy.seen.filter((line) => line.includes('fixturens')))})`, proxy.seen.filter((line) => line.includes('fixturens')).length === 0)
        check('no native dialog on the way', (await noNativeDialogs(app)).length === 0)
      } finally {
        if (running !== undefined) await closeElectronApp(running)
        await proxy.close()
        await scripts.close()
        await rig.close()
      }
    })
  }, TEST_TIMEOUT_MS)
})

/** The port the name front listens on, from the test seam. */
async function frontPort (app: ElectronApplication): Promise<number | undefined> {
  return await app.evaluate(() => (globalThis as unknown as { __orivonDevFrontEndpoints?: { name: () => { port: number } | undefined } }).__orivonDevFrontEndpoints?.name()?.port)
}

describe.each(COMPUTERS)('on a computer with $name, for a namespace the launch did not map', (computer) => {
  const gated = computer.mirrored !== undefined && !LINUX
  it.skipIf(gated)('answers the name front in every session kind, and holds or opens the load as the launch names do, without the computer\'s proxy or resolver ever being asked', async () => {
    await runPhase(`name-resolver-unmapped-${computer.name.replaceAll(' ', '-')}`, async (check) => {
      const cid = await pageIdentifier()
      const resolver = await withDeclaredTree(fixturensResolverFiles({ title: OWN, names: { [NAME]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } } } }))
      const rig = await startRig({ resolver, page: PAGE }, {})
      const proxy = await startLoggingProxy()
      proxy.serve('ordinary.test:8080', ORDINARY_TITLE)
      const scripts = await startScriptServer()
      const dns = await resolvedServer()
      let running: ElectronApplication | undefined
      try {
        const env = computer.settings(proxy, scripts)
        const app = await launchWithoutDesktop(async () => await launchPhase(rig, { names: { [SITE]: 'resolver' }, args: [resolverRulesFor(dns)], env }))
        running = app
        await stubNativeDialogs(app)
        const chrome = findChrome(app)
        if (computer.mirrored !== undefined) {
          check('the mirror took the computer\'s setting', await waitFor(() => mainOutput(app).includes(computer.mirrored!), 90_000))
          await waitForAnswer(app, ORDINARY, /^PROXY 127\.0\.0\.1:\d+$/, 45_000)
        }
        check('the launch maps no namespace for the resolver: the install asks for a restart for it', JSON.stringify(await installResolver(app, 1)) === JSON.stringify([FIXTURE_NAMESPACE]))

        const port = await frontPort(app)
        check(`the name front listens (${String(port)})`, port !== undefined)
        const front = `PROXY 127.0.0.1:${String(port)}`
        const url = `https://${NAME}/`
        // The router moved with the install, and the mirror makes the script again: every session kind then sends the name to the front, and nowhere else.
        let answers: Record<string, string> = {}
        const settled = await waitFor(async () => {
          answers = await resolved(app, url)
          return Object.values(answers).every((answer) => answer === front)
        }, 60_000)
        check(`every session kind's script answers the name front for the name (${JSON.stringify(answers)})`, settled)
        const other = await resolved(app, 'https://ordinary.test/')
        check(`and none sends an ordinary host there (${JSON.stringify(other)})`, Object.values(other).every((answer) => answer !== front))

        const seenBefore = proxy.seen.length
        const dialledBefore = dns.connections()
        const logPath = join(scratch, `unmapped-${computer.name.replaceAll(' ', '-')}.json`)
        await startNetLog(app, logPath)
        await clickAddressBarRetrying(chrome, url)
        if (LAUNCH_NAMES_ON_FRONT) {
          const shown = await waitForTab(chrome, { title: PAGE_TITLE }, 60_000)
          check(`the name front carries the load and the resolver's page opens (${JSON.stringify(shown.info)})`, shown.ok)
        } else {
          const sheet = await sheetOnceShown(app, 60_000, (text) => text.includes(RESTART_WORDS))
          check(`the load is held, and the sheet says to restart (${sheet.slice(0, 120)})`, sheet.includes(RESTART_WORDS))
        }
        await new Promise((resolve) => { setTimeout(resolve, 2_000) })
        await stopNetLog(app)

        const logged = await readNetLog(logPath, 'fixturens')
        check(`the computer's proxy is never asked for the name (${JSON.stringify(proxy.seen.slice(seenBefore).filter((line) => line.includes('fixturens')))})`, proxy.seen.slice(seenBefore).every((line) => !line.includes('fixturens')))
        check(`nothing is looked up or dialled for it (${String(dns.connections() - dialledBefore)} connections, lookups ${JSON.stringify(logged.lookups)})`, dns.connections() === dialledBefore && logged.lookups.length === 0)
        if (LAUNCH_NAMES_ON_FRONT) check(`its only tunnel is the front's (${JSON.stringify(logged.proxies)})`, logged.tunnelled.length > 0 && logged.proxies.every((proxies) => proxies.includes(`127.0.0.1:${String(port)}`) && !proxies.includes(String(proxy.port))))
        else check(`no tunnel or proxy list is made for it (${JSON.stringify(logged)})`, logged.tunnelled.length === 0 && logged.proxies.length === 0)
        report(`name resolver, namespace the launch did not map, ${computer.name}`, { answers, held: !LAUNCH_NAMES_ON_FRONT, proxySaw: proxy.seen.slice(seenBefore) })
        check('no native dialog on the way', (await noNativeDialogs(app)).length === 0)
      } finally {
        if (running !== undefined) await closeElectronApp(running)
        await proxy.close()
        await scripts.close()
        await dns.close()
        await rig.close()
      }
    })
  }, TEST_TIMEOUT_MS)
})

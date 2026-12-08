// A name resolver for a namespace of its own (`.fixturens`) installed while the browser runs serves its names at once, on every kind of computer
// Orivon runs on: one with no proxy, a manual proxy, a proxy script its desktop names, a proxy of the environment (the bridge carries it), the whole
// browser on a SOCKS5 tunnel, and the name relay on a manual proxy. Nothing is mapped at launch and no session sends the name direct, so the one proof
// is the same everywhere: while the resolver answers, every session kind sends the name to the listener that carries it, and neither the computer's
// proxy, a tunnel's exit nor Chromium's resolver (the net log, and the gateway's DNS-over-HTTPS observer) ever hears of it. Moving the resolver
// below Orivon (the built-in engine) is Chromium's path from the next load, and moving it back is the resolver's again, with no restart and no
// question; the connections a session kept for the earlier road do not serve the next load. A root-dot spelling of the name is refused by the
// listener, and the sheet names why instead of a tunnel that is not there. A host under the protocols' own `.orivon` suffix reaches the verifier on
// each of them. The proxy carries an ordinary site all the while, so a proxy that never saw the name is a proxy that was in use. A last case runs a
// name no one answers above Orivon, with Orivon on and off.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-resolver-live.test.ts
import { createServer as createHttpServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, tabViews, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { namesUnder, openIntegrations, rowWhoseNameIs } from '../support/integrations-page-support.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { FIXTURE_NAMESPACE, fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { READER_HOST, tunnelGatewayNames } from '../support/ipfs-gateway-names.js'
import { launchPhase, startRig, ownedByPublisher } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { readNetLog, startNetLog, stopNetLog } from '../web3/root-dot-support.js'
import { reportedRelay, setRelaySwitch } from '../web3/name-relay-support.js'
import { bridgePort, exactly, gnomeProxy, gnomeScriptProxy, launchWithoutDesktop, nameFrontAnswer, ORDINARY, proxyEnvironment, recordLoadFailures, report, reportedMirror, resolved, startLoggingProxy, startScriptServer, visitReporting, waitForAnswer } from '../web3/system-proxy-support.js'
import type { LoggingProxy, ScriptServer, SystemProxyDetail } from '../web3/system-proxy-support.js'
import { installResolver, removeResolver } from './resolver-install-support.js'

const LINUX = process.platform === 'linux'
const SITE = 'fixturens-resolver.eth'
const NAME = 'site.fixturens'
const PAGE_TITLE = 'live namespaces fixture'
const PAGE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${PAGE_TITLE}</title><body>opened from a resolver installed while the browser ran</body>` }
const ORDINARY_TITLE = 'ordinary via the computer'
const OWN = 'Own names'
const ENGINE = 'Orivon'
const HEADING = `Names ending ${FIXTURE_NAMESPACE}`
const NOTHING_HERE = 'Nothing here'
/** A title no page of this spec has: a visit that is to fail waits for the sheet that says why. */
const NO_PAGE = 'no page is shown'
/** What the verifier says, as plain text, to a host it does not serve: the proof that a host under `.orivon` reached it. */
const VERIFIER_ANSWER = 'No integration serves nothing:// addresses'
/** The words a front's refusal of a root-dot spelling says, and the ones it must not: there is no tunnel in most of these computers. */
const SPELLING_SENTENCE = 'Orivon opens this name itself'
const TUNNEL_WORDS = 'The tunnel did not carry this page'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 600_000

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

const group = (page: Page): ReturnType<Page['locator']> => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: HEADING }) })

/** Nudges the resolver's row one place with the keys a person without a mouse uses, answering the sheet a move above Orivon may ask, and waits for the order. */
async function moveResolver (app: ElectronApplication, chrome: Page, direction: 'below' | 'above'): Promise<boolean> {
  const page = await openIntegrations(app, chrome, '/type/name-resolution')
  await group(page).locator('.irow', { hasText: OWN }).locator('.drag-grip').focus()
  await page.keyboard.press(direction === 'below' ? 'Alt+ArrowDown' : 'Alt+ArrowUp')
  const sheet = page.locator('.engine-sheet')
  if (direction === 'above' && await sheet.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false)) await sheet.getByRole('button', { name: 'Move above the built-in engine' }).click()
  const wanted = direction === 'below' ? [ENGINE, OWN] : [OWN, ENGINE]
  return await waitFor(async () => JSON.stringify(await namesUnder(page, HEADING)) === JSON.stringify(wanted), 30_000)
}

/** The profile's settings with `values` added, written before the shell starts. */
const withSettings = (values: Record<string, unknown>) => (dir: string): void => {
  const file = join(dir, 'settings.json')
  const current = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
  writeFileSync(file, JSON.stringify({ ...current, values: { ...current.values, ...values } }))
}

/** What stands behind the computer and sees every host it is asked about: the proxy's log, and a tunnel's record. */
interface Behind {
  readonly proxy: LoggingProxy
  readonly scripts: ScriptServer
  readonly socks: Socks5Fixture | undefined
  /** What the computer's own side was asked for a host that holds `word`, from every place that records. */
  readonly heard: (word: string) => string[]
}

type Carrier = 'name front' | 'bridge' | 'route front' | 'relay'

interface Computer {
  readonly name: string
  readonly applies: boolean
  readonly carrier: Carrier
  /** The environment and profile this computer's launch gets. */
  readonly settings: (behind: Behind) => { env: Record<string, string>, seed?: (dir: string) => void }
  /** The log line that says the mirror took the setting, where the computer has one to copy; the tunnel and the relay have none. */
  readonly mirrored?: string
  readonly composedFrom?: 'direct' | 'manual' | 'script'
  /** Whether a tunnel carries the ordinary site, and so a SOCKS5 fixture is made. */
  readonly tunnel?: boolean
  /** Whether the name relay is switched on once the shell is up. */
  readonly relay?: boolean
  /** What every session kind answers for a name Chromium's own path carries, where that is not the carrier. */
  readonly enginePath?: (behind: Behind) => string
}

const manual = (behind: Behind): { env: Record<string, string> } => ({ env: gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), behind.proxy.port).env })

const COMPUTERS: readonly Computer[] = [
  { name: 'no proxy', applies: true, carrier: 'name front', settings: () => ({ env: {} }), composedFrom: 'direct', enginePath: () => 'DIRECT' },
  { name: 'a manual proxy', applies: LINUX, carrier: 'name front', settings: manual, composedFrom: 'manual', mirrored: 'system proxy: copied (gnome, manual, copied)', enginePath: (behind) => `PROXY 127.0.0.1:${String(behind.proxy.port)}` },
  { name: 'a proxy script the desktop names', applies: LINUX, carrier: 'name front', composedFrom: 'script', mirrored: 'system proxy: copied (gnome, script, copied)',
    settings: (behind) => {
      behind.scripts.serve(`function FindProxyForURL(url, host) { return "PROXY 127.0.0.1:${String(behind.proxy.port)}" }`)
      return { env: gnomeScriptProxy(mkdtempSync(join(scratch, 'desktop-')), behind.scripts.url).env }
    },
    enginePath: (behind) => `PROXY 127.0.0.1:${String(behind.proxy.port)}` },
  { name: 'a proxy of the environment, which the bridge carries', applies: LINUX, carrier: 'bridge', mirrored: 'system proxy: carried by the bridge (environment, unsupported, unsupported)',
    settings: (behind) => ({ env: { XDG_CURRENT_DESKTOP: 'XFCE', ...proxyEnvironment(behind.proxy.url) } }) },
  { name: 'the whole browser on a SOCKS5 tunnel', applies: true, carrier: 'route front', tunnel: true,
    settings: (behind) => ({ env: {}, seed: withSettings({ 'network.route.proxy': `127.0.0.1:${String(behind.socks!.port)}`, 'network.tunnel.everywhere': true }) }) },
  { name: 'the name relay on a manual proxy', applies: LINUX, carrier: 'relay', settings: manual, mirrored: 'system proxy: copied (gnome, manual, copied)', relay: true }
]

/** Every session kind's answer for `url`, as one list of distinct answers; the default session's alone behind a tunnel, whose other profiles are not all on it. */
async function answersFor (app: ElectronApplication, url: string, onlyDefault: boolean): Promise<string[]> {
  const answers = await resolved(app, url)
  return [...new Set(onlyDefault ? [answers['default'] ?? ''] : Object.values(answers))]
}

/** Whether `answered` is what the computer's carrier gives a name on the integration path, and never a way out. */
async function carriedBy (app: ElectronApplication, computer: Computer, answered: readonly string[], behind: Behind): Promise<boolean> {
  if (answered.length !== 1 || /DIRECT/.test(answered[0]!)) return false
  const expected = computer.carrier === 'name front' ? await nameFrontAnswer(app) : computer.carrier === 'bridge' ? `PROXY 127.0.0.1:${String(await bridgePort(app))}` : undefined
  if (expected !== undefined) return answered[0] === expected
  const own = /^PROXY 127\.0\.0\.1:(\d+)$/.exec(answered[0]!)?.[1]
  return own !== undefined && Number(own) !== behind.proxy.port && Number(own) !== behind.socks?.port
}

/** The text of the newest page whose address starts with `address`, or an empty string while there is none: the tabs opened before it and the resolver's own page are not read. */
async function tabText (app: ElectronApplication, chrome: Page, address: string): Promise<string> {
  const view = tabViews(app, chrome).filter((candidate: Page) => candidate.url().startsWith(address)).at(-1)
  return view === undefined ? '' : await evaluateRetrying(view, () => document.body.innerText).catch(() => '')
}

/** Opens `url` in a tab of its own, so the sheet of an earlier failure is not read for this one. */
async function visitFresh (app: ElectronApplication, chrome: Page, url: string, title: string): Promise<Awaited<ReturnType<typeof visitReporting>>> {
  await chrome.click('#new-tab')
  return await visitReporting(app, chrome, url, title, 45_000)
}

/** The ordinary site on a tunnel's far side: a local server the SOCKS5 fixture maps one name to. */
async function startOrdinary (): Promise<Server> {
  const server = createHttpServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${ORDINARY_TITLE}</title><body>tunnel</body>`) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return server
}

async function resolverRig (extra: Record<string, unknown> = {}): Promise<Rig> {
  const cid = await pageIdentifier()
  const resolver = await withDeclaredTree(fixturensResolverFiles({ title: OWN, names: { [NAME]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } }, ...extra } }))
  return await startRig({ resolver, page: PAGE }, {})
}

describe.each(COMPUTERS.filter((computer) => computer.applies))('on a computer with $name', (computer) => {
  it('[app:integration-namespace-live] serves a resolver installed while the browser runs at once, never puts the name to the computer, and follows the order of its group on every load', async () => {
    await runPhase(`name-resolver-live-${computer.name.replaceAll(' ', '-')}`, async (check) => {
      const rig = await resolverRig()
      const proxy = await startLoggingProxy({ tunnelPorts: [443] })
      proxy.serve('ordinary.test:8080', ORDINARY_TITLE)
      const scripts = await startScriptServer()
      const ordinaryServer = computer.tunnel === true ? await startOrdinary() : undefined
      const socks = computer.tunnel === true ? await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { ...tunnelGatewayNames(rig.gateway), 'ordinary.test:8080': { host: '127.0.0.1', port: (ordinaryServer!.address() as AddressInfo).port } } }) : undefined
      const behind: Behind = {
        proxy, scripts, socks,
        heard: (word) => [...proxy.seen.filter((line) => line.includes(word)), ...(socks?.requests.filter((request) => request.destination.includes(word)).map((request) => request.destination) ?? []), ...(socks?.datagrams.filter((line) => line.includes(word)) ?? [])]
      }
      const dohAsked = (): string[] => rig.gateway.requests.filter((request) => request.startsWith('/dns-query') && request.includes('fixturens'))
      let running: ElectronApplication | undefined
      try {
        const { env, seed } = computer.settings(behind)
        const app = await launchWithoutDesktop(async () => await launchPhase(rig, { names: { [SITE]: 'resolver' }, owners: ownedByPublisher(SITE), env, ...(seed === undefined ? {} : { seed }) }))
        running = app
        await recordLoadFailures(app)
        await stubNativeDialogs(app)
        const chrome = findChrome(app)
        const url = `https://${NAME}/`
        const onlyDefault = computer.tunnel === true
        // The name relay looks names up through the proxy's tunnel to a DNS host, so what the computer's side hears of Chromium's path is no name there.
        const askedOnEnginePath = (computer.mirrored !== undefined || computer.tunnel === true) && computer.relay !== true
        if (computer.mirrored !== undefined) {
          check('the mirror took the computer\'s setting', await waitFor(() => mainOutput(app).includes(computer.mirrored!), 90_000))
          await waitForAnswer(app, ORDINARY, /^PROXY 127\.0\.0\.1:\d+$/, 45_000)
        }
        if (computer.relay === true) {
          await setRelaySwitch(app, chrome, true)
          check('the name relay is on', (await reportedRelay(app, chrome, (fact) => fact.state === 'relaying')).fact?.state === 'relaying')
        }
        // The computer's side carries an ordinary site where it has a side to carry it: that is what makes "never heard of the name" mean something.
        const ordinaryCarried = (computer.mirrored !== undefined || computer.tunnel === true) && computer.relay !== true
        if (ordinaryCarried) {
          const ordinary = await visitFresh(app, chrome, ORDINARY, ORDINARY_TITLE)
          check(`an ordinary site opens through the computer's side (${JSON.stringify(ordinary)})`, ordinary.result === 'page' && behind.heard('ordinary.test').length > 0)
        }
        const mirror: SystemProxyDetail | undefined = (computer.composedFrom === 'manual' || computer.composedFrom === 'script') && computer.relay !== true ? (await reportedMirror(app, chrome)).detail : undefined
        if (mirror !== undefined) {
          check(`the report says the sessions follow the composed script made from the computer's setting (${JSON.stringify(mirror)})`, mirror.config === 'composed' && mirror.composedFrom === computer.composedFrom && mirror.check === 'agrees')
        }

        const logPath = join(scratch, `live-${computer.name.replaceAll(' ', '-')}.json`)
        await startNetLog(app, logPath)
        const added = await installResolver(app)
        check(`the resolver is added, and no question follows it (${added})`, added === 'installed')
        if (socks !== undefined) check(`the IPFS reader asked its gateway through the tunnel (${JSON.stringify(socks.requests.map((request) => request.destination))})`, socks.requests.some((request) => request.destination === READER_HOST))
        const opened = await visitFresh(app, chrome, url, PAGE_TITLE)
        check(`the name opens from what the resolver named, with no restart (${JSON.stringify(opened)})`, opened.result === 'page')
        const answered = await answersFor(app, url, onlyDefault)
        check(`every session kind sends the name to what carries it, never a way out (${JSON.stringify(answered)})`, await carriedBy(app, computer, answered, behind))
        const ordinaryAnswers = await answersFor(app, 'https://ordinary.test/', onlyDefault)
        check(`and an ordinary host is not sent to the name front (${JSON.stringify(ordinaryAnswers)})`, computer.carrier !== 'name front' || !ordinaryAnswers.includes(await nameFrontAnswer(app)))
        await stopNetLog(app)
        const logged = await readNetLog(logPath, 'fixturens')
        check(`Chromium's resolver was never asked about the name (${JSON.stringify(logged)})`, logged.requests > 0 && logged.lookups.length === 0)
        check(`the computer's side never heard of the name, and nor did the DNS-over-HTTPS observer (${JSON.stringify([behind.heard('fixturens'), dohAsked()])})`, behind.heard('fixturens').length === 0 && dohAsked().length === 0)

        // A host under the protocols' own suffix goes to the verifier by the same road: it is answered by it, never looked up or sent out.
        const orivon = await visitFresh(app, chrome, 'https://nothing.orivon/', NO_PAGE)
        const orivonSaid = await waitFor(async () => (await tabText(app, chrome, 'https://nothing.orivon')).includes(VERIFIER_ANSWER), 20_000)
        check(`a host under .orivon reaches the verifier, which says no integration serves that scheme (${JSON.stringify(orivon)})`, orivonSaid)
        check(`and the computer's side never heard of it (${JSON.stringify(behind.heard('orivon'))})`, behind.heard('orivon').length === 0)

        // The listener refuses a root-dot spelling, and the sheet says so: no tunnel is involved, and none is named.
        const rootDot = await visitFresh(app, chrome, `https://${NAME}./`, NO_PAGE)
        check(`the root-dot spelling is refused and the sheet does not blame a tunnel (${JSON.stringify(rootDot)})`, rootDot.result === 'error' && !rootDot.sheet.includes(TUNNEL_WORDS) && (computer.carrier === 'relay' || rootDot.sheet.includes(SPELLING_SENTENCE)))
        check(`and the computer's side never heard of it (${JSON.stringify(behind.heard('fixturens'))})`, behind.heard('fixturens').length === 0)

        // Below Orivon the name is Chromium's: the next load takes the computer's own way, and the connection kept for the resolver's page does not serve it.
        check('the resolver moves below Orivon on the page, with no question', await moveResolver(app, chrome, 'below'))
        if (computer.enginePath !== undefined) {
          const wanted = computer.enginePath(behind)
          check(`every session kind sends the name Chromium's way at once (${wanted})`, await waitForAnswer(app, url, exactly(wanted), 45_000).then(() => true, () => false))
        }
        const below = await visitFresh(app, chrome, url, PAGE_TITLE)
        check(`the next load of the same name is Chromium's and shows no page of the resolver's (${JSON.stringify(below)})`, below.result !== 'page')
        if (askedOnEnginePath) check(`the computer's side was asked for the name now, as for any name Chromium carries (${JSON.stringify(behind.heard('fixturens'))})`, behind.heard('fixturens').length > 0)

        // Above Orivon again, the same session answers from the resolver again.
        check('the resolver moves above Orivon again', await moveResolver(app, chrome, 'above'))
        const above = await visitFresh(app, chrome, url, PAGE_TITLE)
        check(`the next load opens from the resolver again (${JSON.stringify(above)})`, above.result === 'page')
        check('and the sessions answer as before', await carriedBy(app, computer, await answersFor(app, url, onlyDefault), behind))

        // Removed, the namespace has no group: its names are the engine's from the next load, and no session sends them to a front.
        await removeResolver(app, 1)
        const removed = await visitFresh(app, chrome, url, PAGE_TITLE)
        check(`once the resolver is removed the name is Chromium's and shows no page of the resolver's (${JSON.stringify(removed)})`, removed.result !== 'page')
        if (computer.enginePath !== undefined) check('and every session kind sends it Chromium\'s way', await waitForAnswer(app, url, exactly(computer.enginePath(behind)), 45_000).then(() => true, () => false))

        report(`name resolver live, ${computer.name}`, { opened, answered, mirror, orivon, rootDot, below, above, removed, doh: dohAsked() })
        check('no native dialog on the way', (await noNativeDialogs(app)).length === 0)
      } finally {
        if (running !== undefined) await closeElectronApp(running)
        await proxy.close()
        await scripts.close()
        await socks?.close()
        if (ordinaryServer !== undefined) await new Promise<void>((resolve) => { ordinaryServer.close(() => { resolve() }); ordinaryServer.closeAllConnections() })
        await rig.close()
      }
    })
  }, TEST_TIMEOUT_MS)
})

describe('a name no resolver answers, above Orivon', () => {
  it('[app:integration-namespace-live] ends in "Nothing here" whether Orivon is on or off, and with Orivon off nothing is looked up', async () => {
    await runPhase('name-resolver-live-nothing', async (check) => {
      const rig = await resolverRig()
      let running: ElectronApplication | undefined
      try {
        const app = await launchWithoutDesktop(async () => await launchPhase(rig, { names: { [SITE]: 'resolver' }, owners: ownedByPublisher(SITE) }))
        running = app
        await recordLoadFailures(app)
        await stubNativeDialogs(app)
        const chrome = findChrome(app)
        const unknown = `unknown.${FIXTURE_NAMESPACE.replace(/^\./, '')}`
        check('the resolver is installed, and no question follows it', (await installResolver(app)) === 'installed')
        const withEngine = await visitFresh(app, chrome, `https://${unknown}/`, NOTHING_HERE)
        check(`with Orivon on, a name no DNS has and no resolver answers reads "${NOTHING_HERE}", never a tunnel error (${JSON.stringify(withEngine)})`, withEngine.result === 'page')

        const page = await openIntegrations(app, chrome, '/type/name-resolution')
        const engineRow = rowWhoseNameIs(page, HEADING, ENGINE)
        check('Orivon\'s switch can be moved once the resolver above it is on', await waitFor(async () => await engineRow.locator('.switch input').isEnabled()))
        await engineRow.locator('.switch').click()
        check('Orivon is then off', await waitFor(async () => await engineRow.evaluate((row) => row.classList.contains('off'))))
        const logPath = join(scratch, 'live-nothing.json')
        await startNetLog(app, logPath)
        const withoutEngine = await visitFresh(app, chrome, `https://${unknown}/`, NOTHING_HERE)
        await stopNetLog(app)
        const logged = await readNetLog(logPath, 'unknown.')
        check(`with Orivon off the same name reads "${NOTHING_HERE}" (${JSON.stringify(withoutEngine)})`, withoutEngine.result === 'page')
        check(`and nothing was looked up for it (${JSON.stringify(logged)})`, logged.requests > 0 && logged.lookups.length === 0)
        check('no native dialog on the way', (await noNativeDialogs(app)).length === 0)
      } finally {
        if (running !== undefined) await closeElectronApp(running)
        await rig.close()
      }
    })
  }, TEST_TIMEOUT_MS)
})

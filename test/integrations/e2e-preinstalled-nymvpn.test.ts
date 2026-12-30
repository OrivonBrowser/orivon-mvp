// NymVPN, a site this build carries (src/packages/preinstalled.ts), in a new profile and in one an earlier version left: it is added with nobody asked and its Background execution off, so
// nothing of it runs until the person uses it; the tunnel button lists it switched off, first of the tunnels, with a way to its own page, and the default tunnel is what it was; Integrations
// shows its card; and once removed it stays removed. Its page, opened signed out, is Nym's payment page (`nym-checkout-fixture.ts`) with Orivon's code, and an account made there is taken over by NymVPN.
// Every connection that leaves this computer is refused and written down, so no request reaches Nym's servers from this spec.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-preinstalled-nymvpn.test.ts
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { PREINSTALLED_SITES } from '../../src/packages/preinstalled.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { openIntegrations, rowNamed } from '../support/integrations-page-support.js'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { openTunnelList } from '../support/tunnel-popup.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { answerPublicly, startNymCheckout } from './nym-checkout-fixture.js'
import { listFixtureSite, recordedOutcome, siteRows, writeListing } from './preinstalled-support.js'

const TEST_TIMEOUT_MS = 600_000
const SHOTS = fileURLToPath(new URL('../../qa-artifacts/latest/', import.meta.url))
const nym = PREINSTALLED_SITES.find((site) => site.folder === 'nymvpn')!
const ORIGIN = originOf(nym)
const ROW = `${ORIGIN}#nymvpn`
const BUILD = { ORIVON_TEST_PREINSTALLED_SITES: 'list' }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Refuses every connection, datagram and name look-up of the main process that leaves this computer, and writes each down. */
async function guardNetwork (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ net: chromium }) => {
    const net = process.getBuiltinModule('node:net')
    const dgram = process.getBuiltinModule('node:dgram')
    const dns = process.getBuiltinModule('node:dns')
    const asked: string[] = []
    ;(globalThis as { __asked?: string[] }).__asked = asked
    const local = (host: unknown): boolean => host === undefined || host === 'localhost' || host === '::1' || (typeof host === 'string' && host.startsWith('127.'))
    const connect = net.Socket.prototype.connect
    net.Socket.prototype.connect = function (this: import('node:net').Socket, ...args: unknown[]) {
      const first = Array.isArray(args[0]) ? args[0][0] : args[0]
      const host = typeof first === 'object' && first !== null ? (first as { host?: string, path?: string }).host : typeof args[1] === 'string' ? args[1] : undefined
      if (!local(host)) {
        asked.push(`tcp ${String(host)}`)
        process.nextTick(() => { this.destroy(new Error('refused by the spec')) })
        return this
      }
      return Reflect.apply(connect, this, args) as import('node:net').Socket
    } as typeof connect
    const send = dgram.Socket.prototype.send
    dgram.Socket.prototype.send = function (this: import('node:dgram').Socket, ...args: unknown[]) {
      const host = args.find((each) => typeof each === 'string' && /[.:]/.test(each))
      if (!local(host)) { asked.push(`udp ${String(host)}`); return }
      Reflect.apply(send, this, args)
    } as typeof send
    // The look-up a package's connection makes is Chromium's, which the launch closes to every name: written down as it is asked.
    const resolveHost = chromium.resolveHost.bind(chromium)
    chromium.resolveHost = (async (host: string, options: never) => { asked.push(`lookup ${host}`); return await resolveHost(host, options) }) as typeof chromium.resolveHost
    const lookup = dns.promises.lookup
    dns.promises.lookup = (async (host: string, options: never) => {
      if (/nym|streaming-gateway/.test(host)) { asked.push(`lookup ${host}`); throw Object.assign(new Error('refused by the spec'), { code: 'ENOTFOUND' }) }
      return await lookup(host, options)
    }) as typeof lookup
  })
}

const askedOutside = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(() => [...(globalThis as { __asked?: string[] }).__asked ?? []])

/** The addresses of the integration pages running now. */
const hostsRunning = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationHosting: { hosts: () => Array<{ url: string }> } }).__orivonDevIntegrationHosting.hosts().map((host) => host.url))

const nymHosts = async (app: ElectronApplication): Promise<string[]> => (await hostsRunning(app)).filter((url) => url.startsWith(ORIGIN))

const background = (userData: string): boolean | undefined => readStoredGrants(userData).find((record) => record.origin === ORIGIN)?.grants.find((item) => item.id === 'background')?.on

/** What the settings file holds as the default tunnel; undefined while the person never chose one. */
function defaultTunnel (userData: string): unknown {
  try {
    return (JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as { values?: Record<string, unknown> }).values?.['network.route.kind']
  } catch {
    return undefined
  }
}

const added = async (userData: string): Promise<boolean> => await waitFor(() => recordedOutcome(userData, ORIGIN) === 'installed', 180_000)

/** The row of NymVPN in the tunnel list, once the list draws it: the list is opened again until it does. */
async function nymInList (app: ElectronApplication, chrome: Page): Promise<{ list: Page, names: string[], id: string }> {
  let list: Page | undefined
  await expect.poll(async () => {
    list = await openTunnelList(app, chrome, 'socks5')
    return await list.locator('.tunnel-row', { hasText: 'NymVPN' }).count()
  }, { timeout: 120_000, interval: 1_000 }).toBe(1)
  const rows = list!.locator('.tunnel-row')
  const names = await rows.locator('.tunnel-label').allTextContents()
  const id = await list!.locator('.tunnel-row', { hasText: 'NymVPN' }).getAttribute('data-tunnel')
  return { list: list!, names, id: id! }
}

it('a new profile has NymVPN added with nothing of it running, listed in the tunnel button switched off with its page to open, which is the payment page of Nym with the code of Orivon and takes over the account made there, shown in Integrations, and gone for good once removed', async () => {
  mkdirSync(SHOTS, { recursive: true })
  const rig = await startRig({}, {})
  const checkout = await startNymCheckout()
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: {}, env: BUILD })
    await guardNetwork(app)
    await stubNativeDialogs(app)
    const userData = profileOf(app)
    expect(await added(userData), String(recordedOutcome(userData, ORIGIN))).toBe(true)
    expect(await questionGone(app), 'nobody was asked').toBe(true)
    expect(siteRows(userData, ORIGIN).map((row) => [row.id, row.state])).toEqual([[ROW, 'on']])
    expect(background(userData), 'Background execution').toBe(false)
    await closeElectron(app, { keepProfile: true })
    app = undefined

    // The start every computer makes from now on: the browser starts what runs in the background, and NymVPN is not among it.
    app = await launchPhase(rig, { names: {}, reuse: userData, env: BUILD, args: checkout.args })
    await guardNetwork(app)
    await answerPublicly(app, integrationPrincipal(ORIGIN, 'nymvpn')!)
    await stubNativeDialogs(app)
    await delay(ABSENCE_SETTLE_MS * 8)
    expect(await nymHosts(app), 'no page of NymVPN runs before the person uses it').toEqual([])

    const chrome = findChrome(app)
    const { list, names, id } = await nymInList(app, chrome)
    // An installed tunnel lands on top of the order the tunnels are offered in, and this one is added after the Nym mixnet's package.
    expect(names, 'the order the tunnels are offered in').toEqual(['NymVPN', 'Nym mixnet', 'Your proxy'])
    expect(await list.locator(`#tunnel-switch-${id}`).getAttribute('aria-checked')).toBe('false')
    const logo = list.locator(`.tunnel-row[data-tunnel="${id}"] img.tunnel-logo`)
    await expect.poll(async () => await logo.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    expect(defaultTunnel(userData), 'the default tunnel').toBeUndefined()
    await list.screenshot({ path: `${SHOTS}nymvpn-tunnel-list.png` })
    expect(await nymHosts(app), 'listing it starts nothing').toEqual([])

    await list.locator(`#tunnel-open-${id}`).click()
    let page: Page | undefined
    expect(await waitFor(() => { page = app!.windows().find((window) => !window.isClosed() && window.url() === `${ORIGIN}/gui.html`); return page !== undefined }, 60_000), JSON.stringify(app.windows().map((window) => window.url()))).toBe(true)
    expect(await nymHosts(app), 'opening its page starts it').toContain(`${ORIGIN}/host.html`)

    // Its page is Nym's payment page, with Orivon's code and nothing that takes the code off.
    const shown = page!.locator('#pay-frame > webview')
    await shown.waitFor({ state: 'attached', timeout: 60_000 })
    await expect.poll(async () => await page!.locator('#pay-cover').isHidden(), { timeout: 60_000 }).toBe(true)
    expect(checkout.asked).toContain('/checkout-v2/purchase?planId=kwxf39nnr9a9gue&ref=orivon')
    const inNym = async <T>(source: string): Promise<T> => await shown.evaluate(async (element, script) => await (element as unknown as { executeJavaScript: (source: string, gesture: boolean) => Promise<never> }).executeJavaScript(script, true), source)
    expect(await inNym<string>('document.querySelector("h1").textContent')).toBe('How do you want to pay?')
    expect(await inNym<string>('[typeof orivon, typeof orivonIntegration].join()'), 'Nym\'s page holds nothing of Orivon').toBe('undefined,undefined')
    expect(await page!.locator('body').innerText()).toContain('Orivon\'s code')
    expect(await page!.locator('input[type=checkbox]').count(), 'no switch takes the code off').toBe(0)
    const box = (await shown.boundingBox())!
    expect(box.height, 'the payment is the screen').toBeGreaterThan(400)
    // The window's own picture: a page shown inside another is not in that page's screenshot.
    await page!.screenshot({ path: `${SHOTS}nymvpn-page.png` })
    expect((await askedOutside(app)).filter((each) => /nymvpn|nymtech|streaming-gateway/.test(each)), 'the program asked Nym nothing yet').toEqual([])

    // Paying makes an account on Nym's page. NymVPN takes it over by itself: the program is asked to sign in, finds Nym out of reach (this spec refuses the connection), and the page says so.
    await inNym('document.getElementById("pay").click(); true')
    await expect.poll(async () => await page!.locator('#pay-problem').innerText(), { timeout: 180_000 }).toContain('Keep the 24 words Nym shows you.')
    expect((await askedOutside(app)).some((each) => /nymvpn|nymtech|streaming-gateway/.test(each)), 'the program asked Nym for that account').toBe(true)
    expect(await shown.count(), 'Nym\'s page stays').toBe(1)
    expect(JSON.stringify(await page!.evaluate(() => ({ ...localStorage })))).not.toContain('abandon')
    expect(await page!.content(), 'the words are nowhere in the page').not.toContain('abandon')

    // A person with an account signs in beside it.
    await page!.locator('#have-account').click()
    await page!.locator('#passphrase').waitFor()

    const integrations = await openIntegrations(app, chrome, '/type/tunnel')
    const card = rowNamed(integrations, 'NymVPN')
    await card.waitFor()
    expect(await card.textContent()).toContain('nymvpn.orivonstack.eth')
    await integrations.screenshot({ path: `${SHOTS}nymvpn-integrations.png`, fullPage: true })

    await app.evaluate((_, row) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(row) }, ROW)
    expect(await waitFor(() => siteRows(userData, ORIGIN).length === 0, 90_000), 'Remove removes it').toBe(true)
    expect((await noNativeDialogs(app)).length).toBe(0)
    await closeElectron(app, { keepProfile: true })
    app = undefined

    app = await launchPhase(rig, { names: {}, reuse: userData, env: BUILD })
    await stubNativeDialogs(app)
    await delay(ABSENCE_SETTLE_MS * 8)
    expect(siteRows(userData, ORIGIN), 'a removed NymVPN never comes back').toEqual([])
  } finally {
    if (app !== undefined) await closeElectron(app)
    checkout.close()
    await rig.close()
  }
}, TEST_TIMEOUT_MS)

/** The files of the vendored site `folder`, by their path, as text. */
function carriedFiles (folder: string): Record<string, string> {
  const root = fileURLToPath(new URL(`../../resources/preinstalled-sites/${folder}/`, import.meta.url))
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)])
  return Object.fromEntries(walk(root).map((path) => [relative(root, path).split(sep).join('/'), readFileSync(path, 'utf8')]))
}

it('a profile an earlier version left, which carried QR Wallet and no NymVPN, has NymVPN added with nobody asked', async () => {
  const [wallet] = PREINSTALLED_SITES
  const earlier = writeListing([await listFixtureSite(wallet!.address, wallet!.ids, carriedFiles(wallet!.folder), wallet!.publisher, wallet!.folder)])
  const rig = await startRig({}, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: {}, env: earlier.env })
    const userData = profileOf(app)
    const walletOrigin = originOf(wallet!)
    expect(await waitFor(() => recordedOutcome(userData, walletOrigin) !== undefined, 180_000)).toBe(true)
    expect(recordedOutcome(userData, ORIGIN)).toBeUndefined()
    await closeElectron(app, { keepProfile: true })
    app = undefined

    app = await launchPhase(rig, { names: {}, reuse: userData, env: BUILD })
    await stubNativeDialogs(app)
    expect(await added(userData), String(recordedOutcome(userData, ORIGIN))).toBe(true)
    expect(await questionGone(app), 'nobody was asked').toBe(true)
    expect(siteRows(userData, ORIGIN).map((row) => [row.id, row.state])).toEqual([[ROW, 'on']])
    expect(background(userData)).toBe(false)
    expect(defaultTunnel(userData)).toBeUndefined()
  } finally {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    earlier.dispose()
  }
}, TEST_TIMEOUT_MS)

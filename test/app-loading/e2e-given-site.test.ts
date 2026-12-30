// A site the default profile gives permissions to is asked nothing: not at its first visit, not by `orivon.use`, not by `requestGrant`, in a new profile
// and in one where the person had already let it in for less. What they then switch off is asked about again, and any other site is asked as ever.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-loading/e2e-given-site.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import type { SitePermissions } from '../../src/main/default-profile/site-permissions.js'
import { NOTICE_VERSION, SITES_NOTICE_VERSION } from '../../src/telemetry/consent.js'
import { SystemStore } from '../../src/telemetry/system-store.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shellWindowCount, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, launchElectron } from '../support/launch-electron.mjs'
import { answerQuestion, pressLabelled, questionGone, readQuestion, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { pageAt, savedGrants, withDeclaredTree } from '../web3/first-visit-support.js'
import { closeSiteInfo, openSiteInfo, readUses } from '../integrations/use-support.js'
import { tracing } from '../web3/reask-support.js'

const LISTED = (JSON.parse(readFileSync('resources/default-profile/site-permissions.json', 'utf8')) as { sites: SitePermissions[] }).sites[0] as SitePermissions
const NAME = LISTED.address
const ORIGIN = `https://${NAME}`
/** A name of the same shape, with the same manifest, that no list holds. */
const OTHER = 'unlisted.eth'
const CODES = Object.keys(LISTED.standards)
const ROWS = Object.entries(LISTED.standards).flatMap(([code, groups]) => groups.map((group) => `${code}/${group}`)).sort()
const KINDS = ['https.connect', 'id', 'install.id', 'trust.score']
/** The standard the person switches off. */
const SWITCHED_OFF = 'NAMES_0_1'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 3 + 300_000

const site = async (title: string): Promise<Record<string, string>> => await withDeclaredTree({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${title}<script src="app.js"></script></body>`,
  // Every ask the page makes, one after another, as a page that needs them does.
  'app.js': `document.body.dataset.app = 'ran'
window.askAll = async (only) => {
  const said = {}
  for (const [code, groups] of ${JSON.stringify(Object.entries(LISTED.standards))}) if (only === undefined || only.includes(code)) said[code] = await orivon.use(code, { groups }).then(() => 'answered', (e) => e.code)
  said.requestGrant = await orivon.app.requestGrant({ capability: 'install.id' })
  said.clientId = await orivon.app.clientId().then(() => 'an id', (e) => e.code)
  said.notice = orivon.app.telemetryNotice
  return said
}`,
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'org.example.given', name: title, version: '1.0.0', entry: 'index.html', assets: ['app.js'], capabilities: LISTED.capabilities, standards: CODES.slice(0, 2) })
})

function savedCodes (profile: string, origin: string): string[] {
  const file = join(profile, 'grants', originHash(origin), 'codes.json')
  if (!existsSync(file)) return []
  return ((JSON.parse(readFileSync(file, 'utf8')) as { grants?: Array<{ code: string, group: string }> }).grants ?? []).map(({ code, group }) => `${code}/${group}`).sort()
}

const inPage = async <T>(app: ElectronApplication, script: string): Promise<T> => await app.evaluate(async ({ webContents }, [address, run]) => {
  const page = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL().startsWith(address as string)).sort((a, b) => b.id - a.id)[0]
  return await page?.executeJavaScript(run as string)
}, [ORIGIN, script]) as T

/**
 * The title of every permission question drawn from now on, left unanswered. The sheet that offers to look for a provider, which follows an Allow for a standard
 * this offline profile has none of, asks for no permission: it is closed.
 */
function watchQuestions (app: ElectronApplication): { asked: string[], stop: () => void } {
  const asked: string[] = []
  let stopped = false
  void (async () => {
    while (!stopped) {
      await delay(100)
      try {
        if (await questionGone(app)) continue
        const panel = await waitQuestion(app, 2_000)
        const { title } = await readQuestion(panel)
        if (title.endsWith('Your browser has none yet.')) await pressLabelled(panel, 'Cancel')
        else if (!asked.includes(title)) asked.push(title)
      } catch {
        // The panel closed under the read, or the app is closing.
      }
    }
  })()
  return { asked, stop: () => { stopped = true } }
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:given-site-is-asked-nothing] [app:client-id-follows-the-notice] a site the default profile gives permissions to holds them with no question, new profile or not, until the person switches one off', async () =>
  await runPhase('given-site', async (record) => {
    const check = tracing(record)
    const gateway = await startNamedGateway({ listed: await site('Listed'), other: await site('Unlisted') }, { ipnsKeys: ['listed', 'other'] })
    const names = { [NAME]: `ipns://${gateway.keys['listed'] as string}`, [OTHER]: `ipns://${gateway.keys['other'] as string}` }
    let app: ElectronApplication | undefined
    const profiles: string[] = []

    /** The computer's telemetry choice, which every launch reads; reports go to a port nothing listens on. */
    const home = await mkdtemp(join(tmpdir(), 'given-site-telemetry-'))
    const accept = async (noticeVersion: number): Promise<void> => { await new SystemStore(home).writeConsent({ state: 'accepted', atMs: Date.now(), noticeVersion, source: 'settings', everAccepted: true, refusedNotice: NOTICE_VERSION }) }

    const launch = async (given: 'on' | 'off', reuse?: string): Promise<{ running: ElectronApplication, chrome: Page, profile: string }> => {
      const running = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        ...(reuse === undefined ? {} : { reuseProfile: reuse }),
        env: { ...ipfsGatewayEnv(gateway), ORIVON_DEFAULT_PROFILE: given, ORIVON_TEST_ETH_FIXTURES: JSON.stringify(names), ORIVON_TEST_DOH: `${gateway.url}/dns-query`, ORIVON_TELEMETRY: 'on', ORIVON_TELEMETRY_HOME: home, ORIVON_TELEMETRY_URL: 'http://127.0.0.1:9' }
      })
      app = running
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      const profile = profileOf(running)
      if (!profiles.includes(profile)) profiles.push(profile)
      return { running, chrome, profile }
    }
    const runsAsApp = async (running: ElectronApplication): Promise<boolean> => await waitFor(async () => (await pageAt(running, `${ORIGIN}/`))?.hasProcess === true, 60_000)
    const close = async (running: ElectronApplication): Promise<void> => { app = undefined; await closeElectronApp(running, APP_CLOSE_RACE_MS, { keepProfile: true }) }

    try {
      // A new profile.
      const fresh = await launch('on')
      const first = watchQuestions(fresh.running)
      await clickAddressBarRetrying(fresh.chrome, NAME)
      check('the site is let in with no question', await runsAsApp(fresh.running))
      check(`every capability is granted (${savedGrants(fresh.profile, ORIGIN).join(' ')})`, await waitFor(() => JSON.stringify([...savedGrants(fresh.profile, ORIGIN)].sort()) === JSON.stringify(KINDS), 20_000))
      const said = await inPage<Record<string, unknown>>(fresh.running, 'window.askAll()')
      check(`every ask is answered, and the id is refused only because usage statistics are off (${JSON.stringify(said)})`, CODES.every((code) => said[code] === 'answered') && said['requestGrant'] === true && said['clientId'] === 'unavailable' && said['notice'] === NOTICE_VERSION)
      check(`every standard is granted (${savedCodes(fresh.profile, ORIGIN).join(' ')})`, JSON.stringify(savedCodes(fresh.profile, ORIGIN)) === JSON.stringify(ROWS))
      const idUnder = async (noticeVersion: number): Promise<unknown> => { await accept(noticeVersion); return (await inPage<Record<string, unknown>>(fresh.running, 'window.askAll([])'))['clientId'] }
      check('[app:client-id-follows-the-notice] an acceptance of the notice before the one that names the site gives it no id, and one of this notice does',
        await idUnder(SITES_NOTICE_VERSION - 1) === 'unavailable' && await idUnder(SITES_NOTICE_VERSION) === 'an id')
      await delay(ABSENCE_SETTLE_MS)
      check(`no permission question was drawn (${first.asked.join(' | ')})`, first.asked.length === 0)
      first.stop()

      // Switched off in the key popup and asked for again: the question is the person's.
      const popup = await openSiteInfo(fresh.running, fresh.chrome)
      await popup.click('#uses-summary')
      await popup.waitForSelector('#uses-list')
      check('the popup shows what was given, switched on', (await readUses(popup)).filter((use) => CODES.includes(use.code) && use.on).length > 0)
      await popup.locator(`#uses-list .use-row[data-code="${SWITCHED_OFF}"] .switch`).click()
      check('the standard is taken back', await waitFor(() => !savedCodes(fresh.profile, ORIGIN).some((row) => row.startsWith(`${SWITCHED_OFF}/`)), 20_000))
      await closeSiteInfo(fresh.running, popup)
      const again = inPage<Record<string, unknown>>(fresh.running, `window.askAll(['${SWITCHED_OFF}'])`)
      await waitQuestion(fresh.running, 30_000)
      await answerQuestion(fresh.running, 'Not now')
      check('a standard the person switched off is asked about, and stays off', (await again)[SWITCHED_OFF] === 'denied' && !savedCodes(fresh.profile, ORIGIN).some((row) => row.startsWith(`${SWITCHED_OFF}/`)))
      await close(fresh.running)

      // A person who let the site in under a build that gave nothing.
      const earlier = await launch('off')
      await clickAddressBarRetrying(earlier.chrome, NAME)
      await waitQuestion(earlier.running, 60_000)
      await answerQuestion(earlier.running, 'Grant all')
      check('the earlier build lets it in once answered', await runsAsApp(earlier.running))
      // Grant all lets in every group of the codes the manifest declares, and nothing of the two it does not.
      const before = savedCodes(earlier.profile, ORIGIN)
      check(`and holds only the codes the manifest declared (${before.join(' ')})`, before.length > 0 && before.every((row) => CODES.slice(0, 2).some((code) => row.startsWith(`${code}/`))))
      await close(earlier.running)

      const updated = await launch('on', earlier.profile)
      const second = watchQuestions(updated.running)
      await clickAddressBarRetrying(updated.chrome, NAME)
      check('the same profile opens it after the update', await runsAsApp(updated.running))
      const later = await inPage<Record<string, unknown>>(updated.running, 'window.askAll()')
      check(`and the rest is given with no question (${JSON.stringify(later)})`, CODES.every((code) => later[code] === 'answered') && JSON.stringify(savedCodes(updated.profile, ORIGIN)) === JSON.stringify([...new Set([...before, ...ROWS])].sort()))
      await delay(ABSENCE_SETTLE_MS)
      check(`none was drawn (${second.asked.join(' | ')})`, second.asked.length === 0)
      second.stop()

      // The same site under a name no list holds.
      await clickAddressBarRetrying(updated.chrome, OTHER)
      await waitQuestion(updated.running, 60_000)
      check('a site no list holds is asked', savedGrants(updated.profile, `https://${OTHER}`).length === 0)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
      await rm(home, { recursive: true, force: true })
      for (const profile of profiles) { if (existsSync(profile)) await rm(profile, { recursive: true, force: true }) }
    }
  }), TEST_TIMEOUT_MS)

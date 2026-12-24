// A page that names many slow names of one namespace does not leave the person's own navigation to a name of that namespace without room:
// a bare page embeds 24 images whose names an installed resolver answers only after a long wait, and while they wait a tab opened at
// another name of the namespace loads at once. The resolver is handed the same context keys for the page the person opened and for
// the names the page embedded, so it cannot tell which is which.
//
// And a resolver that answers one call at a time is asked for the page the person opens before the lookups a site made that are still waiting:
// a site the person let use names starts 16 lookups the resolver holds, the person then opens a name of the namespace, and the resolver has been
// handed the page's call before the ninth lookup, because the browser hands it eight of the site's calls at once and keeps the rest in main.
//
// A resolver that tells the browser it answers 16 calls at once is handed all 16 of those lookups, and still the page the person opens.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-resolver-page-lane.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { visit } from '../support/qa-helpers.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { OTHER_LANE_WINDOW } from '../../src/main/integration-host/channel-lane.js'
import { MAX_CONCURRENT_MOUNTS, PAGE_MOUNT_ROOM } from '../../src/protocols/verifier-host/serve/sites.js'
import { launchPhase, openTab, ownedByPublisher, pageAnswer, rigRootsOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { seam } from './install-seam-support.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { registerBareSite, startAppServer } from './use-support.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
/** The names the spec opens: a first one that starts the resolver's host, the page that embeds the slow names, and the page the person opens while they wait. */
const WARM = 'warm.fixturens'
const EMBEDDER = 'embed.fixturens'
const NAME = 'site.fixturens'
/** More names than the browser's own calls to one resolver may have in flight, and than the host proves at once. */
const SLOW_NAMES = 24
/**
 * How many of the page's lookups the host proves at once: its places for mounts, less the ones only a page the person opened may take. The
 * next one is asked when one of these answers, which the slow names do after `SLOW_MS`, so this many reaching the resolver is every place full.
 */
const OTHER_MOUNT_PLACES = MAX_CONCURRENT_MOUNTS - PAGE_MOUNT_ROOM
/** Longer than the page of the person may wait, shorter than the browser gives up on a name. */
const SLOW_MS = 30_000
/** What a tab at a name of the namespace may take to load while the slow names wait. */
const OPENS_WITHIN_MS = 15_000
const page = (title: string, body: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${body}</body>` })
const PAGE = page('page lane fixture', 'the page the person opened')
const EMBED = page('page lane embedder', Array.from({ length: SLOW_NAMES }, (_, index) => `<img alt="" width="1" height="1" src="https://slow-${String(index)}.fixturens/x.png">`).join(''))
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Installs the resolver's site through the install seam and answers the question the person is asked. */
async function addResolver (app: ElectronApplication, check: (what: string, ok: boolean) => void): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `${ORIGIN}/`)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  check('the resolver is added', await waitFor(async () => (await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall.outcomes.some((outcome) => outcome.outcome === 'installed'))) === true, 90_000))
}

interface AskedContext {
  readonly name: string
  readonly keys: readonly string[]
}

it('[app:name-resolver-lookups-leave-room-for-the-page-the-person-opens] a page that embeds 24 slow names of a namespace leaves a tab the person opens at another name of it loading at once, and the resolver is handed the same context keys for both', async () => {
  await runPhase('name-resolver-page-lane', async (check) => {
    const { page: pageCid, embed: embedCid } = await rigRootsOf({ page: PAGE, embed: EMBED })
    const pointer = pageAnswer
    const resolver = await withDeclaredTree(fixturensResolverFiles({ delayMs: SLOW_MS, names: { [WARM]: pointer(pageCid), [NAME]: pointer(pageCid), [EMBEDDER]: pointer(embedCid) } }))
    const rig = await startRig({ resolver, page: PAGE, embed: EMBED }, {})
    try {
      check('the rig serves the pages at the identifiers the resolver names', rig.gateway.roots['page'] === pageCid && rig.gateway.roots['embed'] === embedCid)
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const principal = integrationPrincipal(ORIGIN, 'fixturens') ?? ''
      const asked = async (): Promise<AskedContext[]> => await seam<AskedContext[]>(app, 'call', principal, 'askedContexts')

      await addResolver(app, check)

      // A first name starts the resolver's host, so what follows measures the wait for room and not the start of a page.
      await clickAddressBarRetrying(chrome, `https://${WARM}/`)
      check('the warm-up name opens', (await waitForTab(chrome, { title: 'page lane fixture' }, 60_000)).ok)

      // The page that embeds the slow names: each is a name of the namespace no one opened, so each starts a lookup of its own.
      await clickAddressBarRetrying(chrome, `https://${EMBEDDER}/`)
      check('the embedding page opens', (await waitForTab(chrome, { title: 'page lane embedder' }, 60_000)).ok)
      check(`the page's slow names fill the ${String(OTHER_MOUNT_PLACES)} places the host has for them`, await waitFor(async () => (await asked()).filter((entry) => entry.name.startsWith('slow-')).length >= OTHER_MOUNT_PLACES, 30_000))

      // The person opens a tab at another name of the namespace while the slow ones wait.
      const startedAt = Date.now()
      await openTab(app, `https://${NAME}/`)
      const opened = await waitForTab(chrome, { title: 'page lane fixture' }, OPENS_WITHIN_MS)
      const took = Date.now() - startedAt
      const slowAsked = (await asked()).filter((entry) => entry.name.startsWith('slow-')).length
      check(`the tab opens within ${String(OPENS_WITHIN_MS / 1000)} s while the slow names wait (${JSON.stringify(opened.info)}; ${String(took)} ms; ${String(slowAsked)} of ${String(SLOW_NAMES)} slow names asked so far)`, opened.ok)

      // The resolver is handed the same keys whatever the call serves.
      const contexts = await asked()
      const ofPage = contexts.filter((entry) => entry.name === NAME)
      const ofSlow = contexts.filter((entry) => entry.name.startsWith('slow-'))
      check(`the resolver was asked for the page the person opened (${JSON.stringify(contexts.map((entry) => entry.name))})`, ofPage.length === 1)
      check(`the keys of its context equal those of every slow name's (${JSON.stringify(ofPage[0]?.keys)} and ${JSON.stringify([...new Set(ofSlow.map((entry) => entry.keys.join()))])})`, ofPage.length === 1 && ofSlow.length > 0 && [...ofSlow, ...ofPage].every((entry) => entry.keys.join() === ofPage[0]?.keys.join()))
      check('the context names no lane', [...ofSlow, ...ofPage].every((entry) => !entry.keys.some((key) => /lane|page|browse/i.test(key))))
      check('no question and no native dialog beyond the one answered', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

/** More lookups than the window the browser hands the resolver, and no more than the router lets one site have in flight to one provider. */
const SITE_LOOKUPS = 16

it('[app:name-resolver-serves-the-page-the-person-opens-before-waiting-lookups] a resolver that answers one call at a time is asked for the page the person opens before the ninth of the 16 lookups a site made and the resolver still holds', async () => {
  await runPhase('name-resolver-page-lane-order', async (check) => {
    const { page: pageCid } = await rigRootsOf({ page: PAGE })
    const pointer = pageAnswer(pageCid)
    const resolver = await withDeclaredTree(fixturensResolverFiles({ serial: true, hold: true, names: { [WARM]: pointer, [NAME]: pointer } }))
    const rig = await startRig({ resolver, page: PAGE }, {})
    const site = await startAppServer()
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const principal = integrationPrincipal(ORIGIN, 'fixturens') ?? ''
      const asked = async (): Promise<AskedContext[]> => await seam<AskedContext[]>(app, 'call', principal, 'askedContexts')
      const slowAsked = async (): Promise<string[]> => (await asked()).map((entry) => entry.name).filter((name) => name.startsWith('slow-'))
      await addResolver(app, check)
      await clickAddressBarRetrying(chrome, `https://${WARM}/`)
      check('the warm-up name opens', (await waitForTab(chrome, { title: 'page lane fixture' }, 60_000)).ok)

      // A site the person let look up names starts 16 lookups of slow names; the resolver holds each until the spec lets it go.
      await registerBareSite(app, site.origin, 'page-lane-order')
      const view = await visit(app, chrome, `${site.origin}/`)
      const asking = pageCall(site, view, async () => {
        const orivon = (window as unknown as { orivon: { use: (codes: string[]) => Promise<Array<Record<string, unknown> | null>> } }).orivon
        try {
          return { handles: (await orivon.use(['NAMES_0_1'])).length }
        } catch (error) {
          return { error: (error as { code?: string }).code ?? String(error) }
        }
      })
      await waitQuestion(app)
      await answerQuestion(app, 'Allow on this site')
      check('the site is let use names', JSON.stringify(await asking) === '{"handles":1}')
      await pageCall(site, view, async (count: number) => {
        const w = window as unknown as { orivon: { use: (codes: string[]) => Promise<Array<{ resolve: (name: string) => Promise<unknown> }>> }, __lookups?: Array<Promise<string>> }
        const [handle] = await w.orivon.use(['NAMES_0_1'])
        w.__lookups = Array.from({ length: count }, (_, index) => handle!.resolve(`slow-${String(index)}.fixturens`).then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed'))
      }, SITE_LOOKUPS)
      check(`the resolver is handed ${String(OTHER_LANE_WINDOW)} of the site's lookups`, await waitFor(async () => (await slowAsked()).length >= OTHER_LANE_WINDOW, 30_000))

      // The person opens a name of the namespace while every lookup the resolver was handed is held.
      await openTab(app, `https://${NAME}/`)
      check('the resolver is handed the page the person opens', await waitFor(async () => (await asked()).some((entry) => entry.name === NAME), 30_000))
      const arrived = (await asked()).map((entry) => entry.name)
      const before = arrived.slice(0, arrived.indexOf(NAME)).filter((name) => name.startsWith('slow-'))
      check(`it is handed before the ninth lookup of the site, which is held in main (${JSON.stringify(arrived)})`, before.length === OTHER_LANE_WINDOW && (await slowAsked()).length === OTHER_LANE_WINDOW)

      await seam(app, 'call', principal, 'releaseSlow')
      check('the tab opens once the resolver answers', (await waitForTab(chrome, { title: 'page lane fixture' }, 60_000)).ok)
      const answers = await pageCall(site, view, async () => await Promise.all((window as unknown as { __lookups: Array<Promise<string>> }).__lookups))
      check(`all ${String(SITE_LOOKUPS)} lookups are answered (${JSON.stringify(answers)})`, answers.length === SITE_LOOKUPS && answers.every((answer) => answer === 'answered'))
      const all = (await asked()).map((entry) => entry.name)
      check(`the page was asked before the ninth lookup, and every lookup was asked once (${JSON.stringify(all)})`, all.indexOf(NAME) < all.indexOf(all.filter((name) => name.startsWith('slow-'))[OTHER_LANE_WINDOW] ?? '') && all.filter((name) => name.startsWith('slow-')).length === SITE_LOOKUPS)
      check('no question beyond the two answered and no native dialog', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await site.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:integration-is-handed-the-calls-it-says-it-answers-at-once] a resolver that says it answers 16 calls at once is handed all 16 lookups a site made while it holds every one, and still the page the person opens', async () => {
  await runPhase('name-resolver-calls-at-once', async (check) => {
    const { page: pageCid } = await rigRootsOf({ page: PAGE })
    const pointer = pageAnswer(pageCid)
    const resolver = await withDeclaredTree(fixturensResolverFiles({ hold: true, atOnce: SITE_LOOKUPS, names: { [WARM]: pointer, [NAME]: pointer } }))
    const rig = await startRig({ resolver, page: PAGE }, {})
    const site = await startAppServer()
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const principal = integrationPrincipal(ORIGIN, 'fixturens') ?? ''
      const asked = async (): Promise<string[]> => (await seam<AskedContext[]>(app, 'call', principal, 'askedContexts')).map((entry) => entry.name)
      const slowAsked = async (): Promise<number> => (await asked()).filter((name) => name.startsWith('slow-')).length
      await addResolver(app, check)
      await clickAddressBarRetrying(chrome, `https://${WARM}/`)
      check('the warm-up name opens', (await waitForTab(chrome, { title: 'page lane fixture' }, 60_000)).ok)

      await registerBareSite(app, site.origin, 'calls-at-once')
      const view = await visit(app, chrome, `${site.origin}/`)
      const lookups = pageCall(site, view, async (count: number) => {
        const { orivon } = window as unknown as { orivon: { use: (code: string) => Promise<{ resolve: (name: string) => Promise<unknown> }> } }
        const handle = await orivon.use('NAMES_0_1')
        return await Promise.all(Array.from({ length: count }, (_, index) => handle.resolve(`slow-${String(index)}.fixturens`).then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')))
      }, SITE_LOOKUPS)
      await waitQuestion(app)
      await answerQuestion(app, 'Allow on this site')
      check(`the resolver is handed all ${String(SITE_LOOKUPS)} lookups while it holds every one`, await waitFor(async () => await slowAsked() === SITE_LOOKUPS, 30_000))

      await openTab(app, `https://${NAME}/`)
      check('the tab the person opens loads while the resolver holds every lookup', (await waitForTab(chrome, { title: 'page lane fixture' }, 60_000)).ok)
      await seam(app, 'call', principal, 'releaseSlow')
      const answers = await lookups
      check(`every lookup is answered (${JSON.stringify(answers)})`, answers.length === SITE_LOOKUPS && answers.every((answer) => answer === 'answered'))
      check('no question beyond the two answered and no native dialog', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await site.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

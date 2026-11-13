// A page that names many slow names of one namespace does not leave the person's own navigation to a name of that namespace without room:
// a bare page embeds 24 images whose names an installed resolver answers only after a long wait, and while they wait a tab opened at
// another name of the namespace loads at once. The resolver is handed the same context keys for the page the person opened and for
// the names the page embedded, so it cannot tell which is which.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-resolver-page-lane.test.ts
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { launchPhase, openTab, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { FIXTURE_NAMESPACE, fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { seam } from './install-seam-support.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
/** The names the spec opens: a first one that starts the resolver's host, the page that embeds the slow names, and the page the person opens while they wait. */
const WARM = 'warm.fixturens'
const EMBEDDER = 'embed.fixturens'
const NAME = 'site.fixturens'
/** More names than the browser's own calls to one resolver may have in flight, and than the host proves at once. */
const SLOW_NAMES = 24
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

/** The content identifiers the fixture gateway gives the pages: the same for the same files, so the resolver's table can name them before the rig that serves both exists. */
async function identifiers (): Promise<{ readonly page: string, readonly embed: string }> {
  const probe = await startFixtureGateway({ page: PAGE, embed: EMBED }, {})
  try {
    return { page: probe.roots['page']!, embed: probe.roots['embed']! }
  } finally {
    await probe.close()
  }
}

interface AskedContext {
  readonly name: string
  readonly keys: readonly string[]
}

it('[app:name-resolver-lookups-leave-room-for-the-page-the-person-opens] a page that embeds 24 slow names of a namespace leaves a tab the person opens at another name of it loading at once, and the resolver is handed the same context keys for both', async () => {
  await runPhase('name-resolver-page-lane', async (check) => {
    const { page: pageCid, embed: embedCid } = await identifiers()
    const pointer = (cid: string): { ownerDefault: { type: string, value: string } } => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } })
    const resolver = await withDeclaredTree(fixturensResolverFiles({ delayMs: SLOW_MS, names: { [WARM]: pointer(pageCid), [NAME]: pointer(pageCid), [EMBEDDER]: pointer(embedCid) } }))
    const rig = await startRig({ resolver, page: PAGE, embed: EMBED }, {})
    try {
      check('the rig serves the pages at the identifiers the resolver names', rig.gateway.roots['page'] === pageCid && rig.gateway.roots['embed'] === embedCid)
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, env: { ORIVON_TEST_KNOWN_NAMESPACES: FIXTURE_NAMESPACE } })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const principal = integrationPrincipal(ORIGIN, 'fixturens') ?? ''
      const asked = async (): Promise<AskedContext[]> => await seam<AskedContext[]>(app, 'call', principal, 'askedContexts')

      await app.evaluate((_, url) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
      }, `${ORIGIN}/`)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      check('the resolver is added', await waitFor(async () => (await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall.outcomes.some((outcome) => outcome.outcome === 'installed'))) === true, 90_000))

      // A first name starts the resolver's host, so what follows measures the wait for room and not the start of a page.
      await clickAddressBarRetrying(chrome, `https://${WARM}/`)
      check('the warm-up name opens', (await waitForTab(chrome, { title: 'page lane fixture' }, 60_000)).ok)

      // The page that embeds the slow names: each is a name of the namespace no one opened, so each starts a lookup of its own.
      await clickAddressBarRetrying(chrome, `https://${EMBEDDER}/`)
      check('the embedding page opens', (await waitForTab(chrome, { title: 'page lane embedder' }, 60_000)).ok)
      check('the page\'s slow names reach the resolver', await waitFor(async () => (await asked()).filter((entry) => entry.name.startsWith('slow-')).length >= 4, 30_000))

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

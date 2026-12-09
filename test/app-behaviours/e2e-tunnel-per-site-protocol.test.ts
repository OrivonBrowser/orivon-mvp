// An address of a protocol integration (`fixproto://hello/`) typed for a site that has a tunnel entry of its own loads in the session of that entry, from the
// new-tab page and from a tab that shows a page. The scheme serves the typed address at an endpoint that redirects to the name's own origin, so the redirect
// is the first request that reaches the origin the entry names: it must be moved to the entry's session before it starts, or the main-frame guard of the
// shared session cancels it (ERR_BLOCKED_BY_CLIENT). The protocol is the fixture of test/apps/integrations/fixture-protocol/, installed in a first start of the
// profile; the entry is written into the profile before the second start.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tunnel-per-site-protocol.test.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { outcome, startInstall } from '../integrations/install-seam-support.js'
import { NAME_A, ORIGIN_A, SITE_A } from '../integrations/protocol-support.js'

type Running = Awaited<ReturnType<typeof launchPhase>>

/** The origin the protocol serves the name `hello` at: the one the site's tunnel entry names. */
const HELLO = 'https://hello.fixproto.orivon'

interface Where { readonly url: string, readonly inEntrySession: boolean, readonly inSharedSession: boolean }

/** Every page at an address under `prefix`, and whether it runs in the direct profile (the session an `off` entry names) or in the shared session. */
async function pagesAt (app: Running, prefix: string): Promise<Where[]> {
  return await app.evaluate(({ session, webContents }, start) => webContents.getAllWebContents()
    .filter((contents) => !contents.isDestroyed() && contents.getURL().startsWith(start))
    .map((contents) => ({ url: contents.getURL(), inEntrySession: contents.session === session.fromPartition('persist:direct-profile'), inSharedSession: contents.session === session.defaultSession })), prefix).catch(() => [])
}

/** Starts a run that reports the main-frame loads that failed, from the first page on. */
async function watchFailedLoads (app: Running): Promise<void> {
  await app.evaluate(({ app: electronApp }) => {
    const g = globalThis as unknown as { __failedLoads: string[] }
    g.__failedLoads = []
    electronApp.on('web-contents-created', (_event, contents) => {
      contents.on('did-fail-load', (_e, code, description, url, isMainFrame) => { if (isMainFrame) g.__failedLoads.push(`${String(code)} ${description} ${url}`) })
    })
  })
}

const failedLoads = async (app: Running): Promise<string[]> => await app.evaluate(() => (globalThis as unknown as { __failedLoads?: string[] }).__failedLoads ?? [])

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 2 + 240_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Types `fixproto://hello/` for a site whose entry keeps it off the shared session, in the new-tab page or after a page is up, and checks where its page runs. */
async function typeAddress (title: string, first: boolean): Promise<void> {
  await runPhase(`typed protocol address, entry, ${title}`, async (check) => {
    const rig = await startRig({ a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A })) }, {})
    const launch = { names: { [SITE_A]: 'a' }, owners: ownedByPublisher(SITE_A) }
    let app: Running | undefined
    try {
      // The first start adds the protocol the way a person does; the profile then keeps it.
      app = await launchPhase(rig, launch)
      await stubNativeDialogs(app)
      await startInstall(app, ORIGIN_A)
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`the protocol is added (${JSON.stringify(added)})`, added.outcome === 'installed')
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
      app = undefined

      // The site's entry keeps it off the tunnel the rest of the browser follows: a session apart from the shared one.
      writeFileSync(join(profile, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [], via: {}, off: [HELLO], apart: [], apartProxy: [], apartDirect: [] }))
      const running = await launchPhase(rig, { ...launch, reuse: profile })
      app = running
      await stubNativeDialogs(running)
      await watchFailedLoads(running)
      const chrome = findChrome(running)
      if (first) {
        await clickAddressBarRetrying(chrome, `${rig.gateway.url}/nothing`)
        check('a page is up before the address is typed', await waitFor(async () => (await pagesAt(running, rig.gateway.url)).length > 0, 30_000))
      }
      await clickAddressBarRetrying(chrome, 'fixproto://hello/')
      let where: Where[] = []
      const landed = await waitFor(async () => { where = await pagesAt(running, HELLO); return where.some((page) => page.inEntrySession) }, 30_000)
      const failed = (await failedLoads(running)).filter((line) => line.includes(HELLO))
      check(`the site's page runs in the session of its entry (${JSON.stringify(where)}; its failed loads ${JSON.stringify(failed)})`, landed && failed.length === 0 && where.every((page) => !page.inSharedSession))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}

it('[app:tunnel-per-site] fixproto://hello/ typed in the new-tab page loads a site with a tunnel entry in the session of its entry, not cancelled in the shared one', async () => {
  await typeAddress('the new-tab page', false)
}, TEST_TIMEOUT_MS)

it('[app:tunnel-per-site] fixproto://hello/ typed in a tab that already shows a page loads a site with a tunnel entry in the session of its entry', async () => {
  await typeAddress('a tab that already shows a page', true)
}, TEST_TIMEOUT_MS)

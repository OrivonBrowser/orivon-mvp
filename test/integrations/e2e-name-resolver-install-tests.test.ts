// A name resolver hosted as a page is tested at install through a host of its own, in the real shell: its page is started over the files
// just pinned and the vectors of the names codes it lists go through that host's channel. A resolver whose page refuses what the standard
// says to refuse is added with the tests it passed in its record; one whose page answers a change the standard calls invalid is refused
// with the count of the tests it failed, nothing asked, nothing kept.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-resolver-install-tests.test.ts
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { outcome, startInstall } from './install-seam-support.js'

const SITE = 'tested-resolver.eth'
const LAX_SITE = 'lax-resolver.eth'
const ORIGIN = `https://${SITE}`
const LAX_ORIGIN = `https://${LAX_SITE}`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 2 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:name-resolver-hosted-as-a-page-is-tested-at-install] a name resolver hosted as a page is started in a host of its own at install and added when its page answers the tests, and refused with the count of the tests it failed when its page answers a change the standard calls invalid', async () => {
  await runPhase('name-resolver-install-tests', async (check) => {
    const honest = await withDeclaredTree(fixturensResolverFiles({ codes: ['NAMES_0_1', 'NAMES_0_2'] }))
    const lax = await withDeclaredTree(fixturensResolverFiles({ appId: 'fixturens.lax.example', namespaces: ['.laxns'], title: 'Lax names', codes: ['NAMES_0_1', 'NAMES_0_2'], acceptsAnyChange: true }))
    const rig = await startRig({ honest, lax }, {})
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'honest', [LAX_SITE]: 'lax' }, owners: ownedByPublisher(SITE, LAX_SITE) })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      await startInstall(app, ORIGIN)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`the resolver whose page refuses what the standard says to refuse is added (${JSON.stringify(added)})`, added.outcome === 'installed')
      const principal = integrationPrincipal(ORIGIN, 'fixturens') ?? ''
      const record = readStoredGrants(userData).find((held) => held.principal === principal)
      check(`its record holds the tests its page passed and none it failed (${JSON.stringify(record?.conformance)})`, (record?.conformance?.ran ?? 0) > 0 && record?.conformance?.failed.length === 0)

      await startInstall(app, LAX_ORIGIN)
      const refused = await outcome(app, 2)
      const refusal = refused.refusals?.[0]
      check(`the resolver whose page answers every change is refused as one that failed its tests, not as one this build cannot run (${JSON.stringify(refused)})`, refused.outcome === 'refused' && refusal?.code === 'conformance-failed')
      check(`the words name the resolver, the code and the count (${refusal?.words})`, /^Lax names did not pass the tests for NAMES_0_2: [1-9]\d* of [1-9]\d* failed\.$/.test(refusal?.words ?? ''))
      check('nothing was asked for it', await questionGone(app))
      check('nothing of the refused site is kept', readInstalledEntries(userData).every((entry) => entry.origin !== LAX_ORIGIN) && readStoredGrants(userData).every((held) => held.origin !== LAX_ORIGIN))
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

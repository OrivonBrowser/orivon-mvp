// `orvint` is the browser's own scheme for the one link a page gives into a package's GUI (`orvint://GUI/<package.name>`), so no integration
// may take it: a site that offers a protocol for it, or declares it as a link scheme, is turned away before anyone is asked, whatever else
// it declares, and leaves nothing behind. The sites are the fixtures of test/apps/integrations/fixture-protocol/ and fixture-link-scheme/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-orvint-install.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { fixtureLinkSchemeSiteFiles } from '../apps/integrations/fixture-link-scheme/site.mjs'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { questionGone, stubNativeDialogs } from '../support/question-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { rowIds, seam, startInstall } from './install-seam-support.js'
import { addedGrants, installedOutcomes } from './protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS * 2 + 300_000
const SITE_PROTOCOL = 'fixorvp.eth'
const SITE_LINK = 'fixorvl.eth'
const SITE_MIXED = 'fixorvm.eth'
const NAMES = { [SITE_PROTOCOL]: 'protocol', [SITE_LINK]: 'link', [SITE_MIXED]: 'mixed' }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:orvint-scheme-is-reserved-at-install] a site that offers a protocol for orvint, or declares it as a link scheme, is turned away before anyone is asked and leaves nothing', async () => {
  await runPhase('orvint-install', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({
        protocol: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.orvint.protocol.example', schemes: ['orvint'] })),
        link: await withDeclaredTree(fixtureLinkSchemeSiteFiles({ appId: 'fixture.orvint.link.example', scheme: 'orvint' })),
        // A scheme of its own does not save the site: the one it may not take refuses the whole install.
        mixed: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.orvint.mixed.example', schemes: ['fixproto', 'orvint'] }))
      }, {})
      app = await launchPhase(rig, { names: NAMES, owners: ownedByPublisher(...Object.keys(NAMES)) })
      const running = app
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const outcomeAt = async (count: number) => (await waitFor(async () => (await installedOutcomes(running)).length === count, 90_000)) ? (await installedOutcomes(running))[count - 1] : undefined

      // ---- 1. a protocol for orvint ----
      await startInstall(app, `https://${SITE_PROTOCOL}`)
      const protocol = await outcomeAt(1)
      check(`the protocol is refused with the reserved-scheme code (${JSON.stringify(protocol)})`, protocol?.outcome === 'refused' && protocol.refusals?.length === 1 && protocol.refusals[0]?.code === 'reserved-scheme')
      check(`the words name the scheme (${protocol?.refusals?.[0]?.words})`, protocol?.refusals?.[0]?.words.startsWith('orvint is not an address scheme an integration can serve here') === true)

      // ---- 2. a link scheme named orvint ----
      await startInstall(app, `https://${SITE_LINK}`)
      const link = await outcomeAt(2)
      check(`the link scheme is refused with the reserved-scheme code (${JSON.stringify(link)})`, link?.outcome === 'refused' && link.refusals?.length === 1 && link.refusals[0]?.code === 'reserved-scheme')
      check(`the words say the scheme is kept by the browser (${link?.refusals?.[0]?.words})`, link?.refusals?.[0]?.words === 'orvint: Orivon keeps the links of this scheme for itself, so no app can take them.')

      // ---- 3. a protocol that serves a scheme of its own and orvint ----
      await startInstall(app, `https://${SITE_MIXED}`)
      const mixed = await outcomeAt(3)
      check(`the whole install is refused, and for orvint alone (${JSON.stringify(mixed)})`, mixed?.outcome === 'refused' && mixed.refusals?.length === 1 && mixed.refusals[0]?.code === 'reserved-scheme' && mixed.refusals[0].words.startsWith('orvint '))

      // ---- 4. nobody was asked, and nothing was written ----
      check('no question was opened', await questionGone(app))
      const left = await seam<Array<{ url: string }>>(app, 'hosts')
      check(`no row and no grant was added, and no host of any was left (${JSON.stringify([rowIds(userData), addedGrants(userData).map((record) => record.origin), left.map((host) => host.url)])})`, rowIds(userData).length === 0 && addedGrants(userData).length === 0 && left.length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

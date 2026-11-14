// A name in the host of a web3:// address stands for the contract of its `web3` record, whichever name system holds it, in the real shell.
// A name resolver installed from a site, for a namespace the build has no name system for, answers NAMES_0_2 with a `web3` record that
// names a contract of the local chain; a `.eth` name holds the same contract in its `contentcontract` text record. What the walk checks:
//   - web3://x.<namespace>/ opens the contract its resolver's record names, and so does web3://site.eth/ through the text record;
//   - a name its resolver holds no web3 record for, and a name of a namespace nobody serves, are pages that say so in words.
// A name typed in the bar, which is the load order's, is not walked here.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-web3-names.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { MANUAL_SITE } from '../support/devnets/web3-sites.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { startWeb3Chain } from '../support/web3-chain-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { labelFor } from '../../src/protocols/address.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { shownPage } from './protocol-serving-support.js'
import { WEB3_ROW_NAME, WEB3_SCHEME } from './web3-protocol-support.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const NAMESPACE = 'fixturens'
const SERVED = `x.${NAMESPACE}`
const UNLISTED = `y.${NAMESPACE}`
const UNSERVED = 'x.nowhere'
const ENS_NAME = 'site.eth'
const MANUAL_PAGE = 'manual mode'
const NO_SITE = 'This name has no web3:// site.'
const NO_SERVICE = 'No name service could read this name just now.'
/** The origin a name's page has: the name as one host label under the scheme's host. */
const originOf = (name: string): string => `https://${labelFor(name)}.${WEB3_SCHEME}.orivon`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 50 + APP_CLOSE_RACE_MS * 3 + 420_000

let chain: RunningEthRpcFixture
beforeAll(async () => { chain = await startWeb3Chain() })
afterAll(async () => {
  await chain.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string }>
}

async function installOutcomes (app: ElectronApplication): Promise<string[]> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return hook.outcomes.map((entry) => entry.outcome)
  })
}

it('[app:web3-name-opens-from-its-web3-record] web3://x.<namespace>/ opens the contract the installed resolver\'s web3 record names, a .eth name opens the contract of its contentcontract record through the same path, and a name with no web3 record or in a namespace nobody serves is a page that says so', async () => {
  await runPhase('web3-names', async (check) => {
    const resolver = await withDeclaredTree(fixturensResolverFiles({
      codes: ['NAMES_0_1', 'NAMES_0_2'],
      names: {
        [SERVED]: { records: [{ type: 'web3', value: `web3://${MANUAL_SITE}` }] },
        [UNLISTED]: { records: [{ type: 'ipfs', value: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }] }
      }
    }))
    const rig = await startRig({ resolver }, {})
    const env = (): Record<string, string> => ({
      ORIVON_TEST_ETH_RPC: chain.url,
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ [SITE]: `ipfs://${rig.gateway.roots['resolver']!}`, [ENS_NAME]: { contentcontract: MANUAL_SITE } })
    })
    try {
      // The run that installs the resolver: its namespace reaches the router only after the restart the install asks for.
      let app = await launchPhase(rig, { names: {}, env: env() })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      await app.evaluate((_, url) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
      }, `${ORIGIN}/`)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      const restart = await waitQuestion(app, 90_000)
      await restart.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Later')
      check('the resolver is added', await waitFor(async () => (await installOutcomes(app)).includes('installed'), 90_000))
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      app = await launchPhase(rig, { names: {}, reuse: profile, env: env() })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const go = async (name: string): Promise<void> => { await clickAddressBarRetrying(chrome, `web3://${name}/`) }

      await go(SERVED)
      const served = await shownPage(app, chrome, `${originOf(SERVED)}/`, 60_000)
      check(`a name of the resolver's namespace opens the contract its web3 record names (${JSON.stringify(served)})`, served?.title === 'manual' && served.text.includes(MANUAL_PAGE))

      await go(ENS_NAME)
      const ens = await shownPage(app, chrome, `${originOf(ENS_NAME)}/`, 60_000)
      check(`a .eth name opens the contract of its contentcontract record through the same path (${JSON.stringify(ens)})`, ens?.title === 'manual' && ens.text.includes(MANUAL_PAGE))

      await go(UNLISTED)
      const unlisted = await shownPage(app, chrome, `${originOf(UNLISTED)}/`, 60_000)
      check(`a name whose resolver holds no web3 record for it is a page that says it has no site, under the integration's name (${JSON.stringify(unlisted)})`, unlisted !== undefined && unlisted.text.includes(NO_SITE) && (unlisted.says ?? '').includes(WEB3_ROW_NAME))

      await go(UNSERVED)
      const unserved = await shownPage(app, chrome, `${originOf(UNSERVED)}/`, 60_000)
      check(`a name of a namespace nobody serves is a page that says no name service could read it, and offers another try (${JSON.stringify(unserved)})`, unserved !== undefined && unserved.text.includes(NO_SERVICE) && unserved.retry)

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

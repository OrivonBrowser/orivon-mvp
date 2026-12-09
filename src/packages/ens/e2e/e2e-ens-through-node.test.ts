// A `.eth` name read through the Ethereum node a person installed and put first. The node is a page (test/apps/integrations/node-pages/eth/)
// that follows an offchain lookup itself, as the standard has a node do. Orivon asks it for the newest block and then for the name's
// records in one call told to follow nothing, which the name's resolver answers with a lookup, and then for each record in a call of
// its own told to follow, so that no call needs more lookups than a node follows. The records come back unproven, and so:
//   - the name line of the site says "As <node> said", not "Proven by Helios", and the delivery level is the lowest;
//   - the site is counted as loaded from an unchecked source, so once the person has given it a broad grant a load of it is held
//     before any file is shown, on a page and in a question that name the node, and Load what the node says loads it;
//   - the node is never asked for all the records with the lookup followed: that call would need more lookups than it follows.
// The node's gateway is a table in the page, so no lookup is carried over a socket; the site and its name are the rig's.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ens/e2e/e2e-ens-through-node.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { TEXT_RECORD_TYPES } from '../../../protocols/resolution/record-keys.js'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../../../../test/support/e2e-helpers.js'
import { answerAccepting, answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchPhase, profileOf, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { pageValue, savedGrants, withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { pressHeld, reaskSite, tracing } from '../../../../test/web3/reask-support.js'
import { ethNodePageSiteFiles } from '../../../../test/apps/integrations/node-pages/eth-site.mjs'
import { callTableFor, nodeQuestion, readNameLines } from '../../../../test/integrations/ens-through-node-support.js'
import { seam } from '../../../../test/integrations/channel-support.js'

const NODE_NAME = 'Chain node'
/** The records a name's resolver reads: the contenthash and each text key. */
const RECORDS = 1 + TEXT_RECORD_TYPES.length
const NAME = 'vianode.eth'
const SITE_TITLE = 'a site through a node'
const HOLDING_TITLE = 'Orivon is asking before this site loads'
const LOAD_TIMEOUT_MS = 60_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 10

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Outcome { readonly outcome: string }
interface NodeState { readonly calls: ReadonlyArray<{ data: string, ccipRead: boolean }>, readonly gateway: readonly string[], readonly blocks: readonly string[] }

async function installed (app: ElectronApplication): Promise<Outcome[]> {
  return await app.evaluate(() => [...((globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: Outcome[] } }).__orivonDevIntegrationInstall.outcomes)])
}

it('[ens-through-node] a .eth name is read through the node the person put first, its records are unproven, and the site is held until the person says to load what the node says', async () => {
  await runPhase('ens-through-node', async (record) => {
    const check = tracing(record)
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      // The name's contenthash is the root of the site; the root depends on the files alone, so it is read from a gateway of its own first.
      const siteFiles = reaskSite(SITE_TITLE, 'eth.orivon.through.node')
      const probe = await startFixtureGateway({ site: await withDeclaredTree(siteFiles) })
      const root = probe.roots['site']!
      await probe.close()
      const table = await callTableFor(NAME, root)
      const multicall = Object.entries(table.calls).find(([, entry]) => 'lookup' in entry && entry.lookup.urls.length > 1)?.[0]
      check(`the resolver reads every record in one call and then each on its own (${Object.keys(table.calls).length} calls)`, Object.keys(table.calls).length === RECORDS + 1 && multicall !== undefined)

      rig = await startRig({ node: await withDeclaredTree(ethNodePageSiteFiles({ uses: [], table })), site: await withDeclaredTree(siteFiles) }, {})
      check('the rig serves the site at the root the name holds', rig.gateway.roots['site'] === root)
      const NODE_ORIGIN = `https://${rig.gateway.roots['node']!}.ipfs.orivon`
      const NODE = integrationPrincipal(NODE_ORIGIN, 'node') ?? ''
      // The site stays on the verifier, so what is held is read there and not from a copy kept offline.
      app = await launchPhase(rig, { names: {}, env: { ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' } })
      const running = app
      const chrome = findChrome(running)
      await stubNativeDialogs(running)
      const userData = profileOf(running)

      // The node is installed, as the person is asked to, and put first.
      await running.evaluate((_, url) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string) }, `${NODE_ORIGIN}/`)
      const question = await waitQuestion(running, 90_000)
      await question.waitForSelector('.q:not(.arming)')
      check('the node is offered by name', (await readQuestion(question)).title === `Add ${NODE_NAME} to your browser?`)
      await answerQuestion(running, 'Add to browser')
      check('and added', await waitFor(async () => (await installed(running)).some((each) => each.outcome === 'installed'), 90_000))
      const row = readInstalledEntries(userData).find((entry) => entry.id === `${NODE_ORIGIN}#node`)
      const placed = await seam<{ ok: boolean, reason?: string }>(running, 'place', `${NODE_ORIGIN}#node`, row?.key ?? '', 0)
      check(`it is first among the providers of Ethereum (${JSON.stringify(placed)})`, row !== undefined && placed.ok)

      // A name no fixture holds is read through it. The site asks for a broad grant on its first visit; the first load is not held,
      // since nothing it holds has been given yet.
      await clickAddressBarRetrying(chrome, NAME)
      await answerAccepting(running, LOAD_TIMEOUT_MS)
      check('the grant is saved', await waitFor(() => savedGrants(userData, `https://${NAME}`).includes('tcp.connect'), 20_000))

      // It now holds a grant given while the node's word was not in question, so a further load is held until the person has answered.
      await clickAddressBarRetrying(chrome, NAME)
      const held = await nodeQuestion(running, NAME, NODE_NAME)
      check('the question names the node', held !== undefined)
      if (held !== undefined) {
        const said = await readQuestion(held)
        check(`it says the node does not prove its answers (${JSON.stringify(said.message)})`, said.message.includes(`${NODE_NAME} is an Ethereum node you use`) && said.message.includes('does not prove its answers'))
        check(`it offers Not now and Load what the node says (${JSON.stringify(said.buttons)})`, said.buttons.join('|') === 'Not now|Load what the node says')
        await pressHeld(held, 'Not now')
      }
      check('the tab shows the holding page that names the Ethereum node', (await waitForTab(chrome, { title: HOLDING_TITLE }, LOAD_TIMEOUT_MS)).ok)
      await clickAddressBarRetrying(chrome, NAME)
      const again = await nodeQuestion(running, NAME, NODE_NAME)
      check('and the question comes back with the next load', again !== undefined)
      if (again !== undefined) await pressHeld(again, 'Load what the node says')
      check('the site loads once the person says to', (await waitForTab(chrome, { title: SITE_TITLE }, LOAD_TIMEOUT_MS)).ok)
      check('with its own files', await waitFor(async () => await pageValue(running, `https://${NAME}/`, 'document.body.dataset.ran') === 'ipfs', 30_000))
      check('and the grant is still saved', savedGrants(userData, `https://${NAME}`).includes('tcp.connect'))

      // What the browser says of the name.
      const lines = await readNameLines(running, chrome)
      check(`the name line says the node said so, not proven (${lines.text.slice(0, 400)})`, lines.text.includes(`As ${NODE_NAME} said`) && lines.text.includes('not proven'))
      check('and never that Helios proved it', !lines.text.includes('Proven by Helios'))
      check(`the delivery level is the lowest (${lines.deliveryHeading})`, lines.deliveryHeading === 'Delivery level D1')

      // What the node was asked.
      const state = await seam<NodeState>(running, 'call', NODE, 'nodeState')
      // The node is the first of the person's order, so a name the browser reads for something else while the spec runs (the provider of the Web3 Score page the spec opens) is read through it too:
      // what is counted here is what it was asked for this name, which the table holds whole (it is made by the resolver itself), and the others are named apart.
      const ofName = state.calls.filter((call) => call.data in table.calls)
      const others = state.calls.filter((call) => !(call.data in table.calls))
      const together = ofName.filter((call) => call.data === multicall)
      const each = ofName.filter((call) => call.data !== multicall)
      check(`it was asked for the newest block (${JSON.stringify(state.blocks)})`, state.blocks.length > 0)
      check(`it was first asked for every record in one call, and told to follow nothing (${JSON.stringify(together.map((call) => call.ccipRead))})`, ofName[0]?.data === multicall && together.length > 0 && together.every((call) => !call.ccipRead))
      check(`and for every record on its own, told to follow (${String(each.length)} calls)`, each.length > 0 && each.length === RECORDS * together.length && each.every((call) => call.ccipRead))
      check(`it fetched one lookup for each of them, and none for all together (${String(state.gateway.length)} lookups)`, state.gateway.length === each.length && new Set(state.gateway).size === RECORDS)
      check(`the other names it was asked for were each read whole: one call for all their records and one for each (${String(others.length)} calls)`, others.length % (RECORDS + 1) === 0)
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

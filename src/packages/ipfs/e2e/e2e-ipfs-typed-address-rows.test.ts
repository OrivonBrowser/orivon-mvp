// A typed ipfs:// address follows the person's rows, as a name's record does. The person's order is seeded with the IPFS package's two rows, the node's and the gateways', in the three states
// that tell the rule apart, and the same address is typed into each: with the node Off and the gateways On, the gateways serve it and the node is asked nothing; with the node On and the gateways
// on Ask, the node serves it and no gateway is asked; with both Off, nothing is asked and the page says no source is on. Fixtures stand in for the node (the test seam) and for the public gateways,
// each counting what it was asked, so nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-ipfs-typed-address-rows.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { ETHFS_ROW, WEB3_ROW } from '../../../../test/support/load-order-support.js'
import { loadRowEntryId } from '../../../integrations/load-rows.js'
import { GATEWAYS_ROW, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from '../integration/declaration.js'
import { encodeLoadOrder } from '../../../protocols/resolution/load-order.js'
import type { LoadMode } from '../../../protocols/resolution/load-order.js'

const LOAD_TIMEOUT_MS = 60_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 3 + 150_000
/** The origin the package's page is served at, which its rows' ids are made from. */
const IPFS_ORIGIN = 'https://ipfs.orivon.eth'
const NODE_ROW_ID = loadRowEntryId(IPFS_ORIGIN, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW)
const GATEWAYS_ROW_ID = loadRowEntryId(IPFS_ORIGIN, IPFS_DECLARATION_ID, IPFS_RECORD, GATEWAYS_ROW)
const SITES = { typed: { 'index.html': '<!doctype html><meta charset="utf-8"><title>typed rows</title><h1>typed</h1>' } }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The person's order as a fresh profile lists it, with the IPFS package's two rows in the modes given. */
const orderOf = (node: LoadMode, gateways: LoadMode): string => encodeLoadOrder([
  { id: 'owner', mode: 'on' },
  { id: NODE_ROW_ID, mode: node },
  { id: 'swarm-node', mode: 'on' },
  { id: ETHFS_ROW, mode: 'on' },
  { id: GATEWAYS_ROW_ID, mode: gateways },
  { id: WEB3_ROW, mode: 'on' },
  { id: 'https', mode: 'on' },
  { id: 'http', mode: 'off' }
])

it('[ipfs-typed-address-rows] reads a typed ipfs:// address through the rows the person has On: the gateways when the node is Off, the node when it is On and the gateways ask, and nothing when both are Off', async () => {
  await runPhase('ipfs-typed-address-rows', async (check) => {
    const node = await startNamedGateway(SITES)
    const publicGateway = await startNamedGateway(SITES)
    const root = publicGateway.roots['typed']!
    const launch = async (order: string): Promise<{ app: Awaited<ReturnType<typeof launchElectron>>, chrome: Page }> => {
      const app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) },
        env: {
          ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
          ...ipfsGatewayEnv(publicGateway),
          ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
          ORIVON_TEST_IPFS_NODE: node.url
        }
      })
      await waitFor(() => app.windows().length === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      return { app, chrome }
    }
    const reset = (): void => { node.requests.length = 0; publicGateway.requests.length = 0 }
    try {
      // The node Off, the gateways On: the gateways serve the page and the node is asked nothing.
      reset()
      let started = await launch(orderOf('off', 'on'))
      try {
        await clickAddressBarRetrying(started.chrome, `ipfs://${root}`)
        const loaded = await waitForTab(started.chrome, { address: `ipfs://${root}/`, title: 'typed rows' }, LOAD_TIMEOUT_MS)
        check(`with the node Off and the gateways On, the typed address loads (${JSON.stringify(loaded.info)})`, loaded.ok)
        check(`the gateways were asked (${String(publicGateway.requests.length)} requests)`, publicGateway.requests.length > 0)
        check(`the node was asked nothing (${JSON.stringify(node.requests)})`, node.requests.length === 0)
        expect(node.requests).toEqual([])
      } finally {
        await closeElectronApp(started.app)
      }

      // The node On, the gateways on Ask: the node serves the page and no gateway is asked.
      reset()
      started = await launch(orderOf('on', 'ask'))
      try {
        await clickAddressBarRetrying(started.chrome, `ipfs://${root}`)
        const loaded = await waitForTab(started.chrome, { address: `ipfs://${root}/`, title: 'typed rows' }, LOAD_TIMEOUT_MS)
        check(`with the node On and the gateways on Ask, the typed address loads (${JSON.stringify(loaded.info)})`, loaded.ok)
        check(`the node was asked (${String(node.requests.length)} requests)`, node.requests.length > 0)
        check(`no gateway was asked (${JSON.stringify(publicGateway.requests)})`, publicGateway.requests.length === 0)
        expect(publicGateway.requests).toEqual([])
      } finally {
        await closeElectronApp(started.app)
      }

      // Both Off: nothing is asked, and the page says no source is on.
      reset()
      started = await launch(orderOf('off', 'off'))
      try {
        const running = started.app
        await clickAddressBarRetrying(started.chrome, `ipfs://${root}`)
        let shown = ''
        await waitFor(async () => {
          const view = findViewShowing(running, started.chrome, `https://${root}.ipfs.orivon/`)
          if (view === undefined) return false
          shown = await evaluateRetrying(view, () => document.body.innerText).catch(() => '')
          return shown.includes('no source you have turned on loads')
        }, LOAD_TIMEOUT_MS)
        check(`with both rows Off, the page says no source is on (${shown.slice(0, 160).replaceAll('\n', ' | ')})`, shown.includes('no source you have turned on loads'))
        check(`nothing was asked of the node or a gateway (${JSON.stringify([...node.requests, ...publicGateway.requests])})`, node.requests.length === 0 && publicGateway.requests.length === 0)
        expect([...node.requests, ...publicGateway.requests]).toEqual([])
      } finally {
        await closeElectronApp(started.app)
      }
    } finally {
      await publicGateway.close()
      await node.close()
    }
  })
}, TEST_TIMEOUT_MS)

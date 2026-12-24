// Typing an `ipfs://` address, with no Enter, starts the IPFS reader's page and the node on this computer; typing a Web2 address starts neither, and a node row on Ask is not started by typing.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { IPFS_DECLARATION_ID } from '../integration/declaration.js'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, setMode } from '../../../protocols/resolution/load-order.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID, withIpfsRows } from '../integration/tests/ipfs-rows.test-helpers.js'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { seamRaw } from '../../../../test/integrations/channel-support.js'
import { askNodePage, nodePageRuns } from '../../../../test/web3/ipfs-node-page-support.js'
import { IPFS_NODE_ORIGIN } from '../../../../test/web3/local-node-route-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS + 150_000
const READER = integrationPrincipal(IPFS_NODE_ORIGIN, IPFS_DECLARATION_ID) ?? ''
const ADDRESS = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const readerLive = async (app: ElectronApplication): Promise<boolean> => (await seamRaw<string[]>(app, 'live').catch(() => [] as string[])).includes(READER)

/** Whether the node's page has loaded its component, which it does only to start the node. Reads nothing from the node's port, so asking does not start it. */
const nodeStarted = async (app: ElectronApplication): Promise<boolean> =>
  await askNodePage<boolean>(app, 'performance.getEntriesByType("resource").some((entry) => entry.name.includes(".wasm"))')

it('starts the reader and the node while an ipfs:// address is typed, and neither for a Web2 address', async () => {
  await runPhase('ipfs-warm-on-typing', async (check) => {
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ...REAL_IPFS_NODE } })
      const running = app
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      check('the node\'s page runs', await nodePageRuns(app))
      check('the node\'s page answers', await waitFor(async () => await nodeStarted(running).then(() => true, () => false), 30_000))
      check('the node is not started yet', !await nodeStarted(app))

      await chrome.click('#address')
      await chrome.fill('#address', 'https://example.com/')
      await new Promise((resolve) => setTimeout(resolve, 5_000))
      check('a Web2 address starts no reader', !await readerLive(app))
      check('a Web2 address starts no node', !await nodeStarted(app))

      await chrome.fill('#address', ADDRESS)
      check('the reader\'s page is up with no Enter', await waitFor(async () => await readerLive(running), 30_000))
      check('the node is started with no Enter', await waitFor(async () => await nodeStarted(running), 30_000))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
    }
  })
}, TEST_TIMEOUT_MS)

it('starts the reader for the gateways but no node while the node row is on Ask', async () => {
  await runPhase('ipfs-warm-on-typing-ask', async (check) => {
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      const order = encodeLoadOrder(setMode(setMode(withIpfsRows(DEFAULT_LOAD_ORDER, 'node'), NODE_ROW_ID, 'ask'), GATEWAYS_ROW_ID, 'on'))
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ...REAL_IPFS_NODE }, seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) } })
      const running = app
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      check('the node\'s page answers', await nodePageRuns(app) && await waitFor(async () => await nodeStarted(running).then(() => true, () => false), 30_000))

      await chrome.click('#address')
      await chrome.fill('#address', ADDRESS)
      check('the reader\'s page is up with no Enter', await waitFor(async () => await readerLive(running), 30_000))
      // Long enough for a node the reader's page or the browser had asked to have loaded its component.
      await new Promise((resolve) => setTimeout(resolve, 15_000))
      check('a node on Ask is not started by typing', !await nodeStarted(app))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
    }
  })
}, TEST_TIMEOUT_MS)

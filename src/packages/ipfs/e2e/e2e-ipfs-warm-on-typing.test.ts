// Typing an `ipfs://` address, with no Enter, starts the IPFS reader's page and the node on this computer; typing a Web2 address starts neither.
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { IPFS_DECLARATION_ID } from '../integration/declaration.js'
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

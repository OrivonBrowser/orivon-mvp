// A name with two sources, compared file by file when the person turns the cross-check on for the site. `two.eth` has an IPFS
// contenthash and a Swarm record whose app.js is not the IPFS one; `same.eth` has both with the same files. The HTTPS row is Off,
// and the public gateway fixture is never asked.
//   - with the switch off the Swarm node is not asked for a byte, and the Loaded from block says nothing of a comparison;
//   - with it on, the page still loads from IPFS with IPFS's own bytes, and the site info then names the Swarm node and /app.js
//     as the source that sent different bytes;
//   - two sources that hold the same files read "Checked against ... files the same".
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-cross-check.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, ROW_WORDS, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { runCommand } from '../support/auth-support.js'
import { SWARM_WORDS } from '../support/load-order-support.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { listSwarmNode, startSwarmNode } from '../support/swarm-fixture.js'
import { IPFS_WORDS } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

const LOAD_TIMEOUT_MS = 45_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS + 6 * LOAD_TIMEOUT_MS

const index = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title} (loading)</title><body>${title}<script src="/app.js"></script></body>`
const app = (title: string): string => `document.title = '${title}'`

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const findPopup = (running: ElectronApplication): Page | undefined => running.windows().find((w) => w.url().includes('/site-info/'))

/** The popover on its main page with the Loaded from block drawn; a popover the shell closes as the page settles is opened again. */
async function openLoaded (running: ElectronApplication, chrome: Page): Promise<Page> {
  for (let attempt = 0; ; attempt++) {
    try {
      await chrome.waitForTimeout(600)
      await chrome.click('#web3-score-btn')
      if (!await waitFor(() => findPopup(running) !== undefined, 8_000)) throw new Error('the site-info popup did not open')
      const popup = findPopup(running) as Page
      await popup.locator('#web3-page .back-row').click({ timeout: 8_000 })
      await popup.locator('#loaded-from').waitFor({ timeout: 15_000 })
      return popup
    } catch (error) {
      if (attempt >= 3) throw error
      await waitFor(() => findPopup(running) === undefined, 3_000)
    }
  }
}

async function closePopover (running: ElectronApplication, chrome: Page): Promise<void> {
  await chrome.click('#web3-score-btn')
  await waitFor(async () => !(await popoverShown(running, '/site-info/')), 8_000)
}

/** The cross-check line of the block, read by opening the popover until the comparison has landed in it (it runs after the page is sent). */
async function crossCheckLine (running: ElectronApplication, chrome: Page, landed: RegExp): Promise<{ text: string, tone: string }> {
  let last = { text: '', tone: '' }
  for (let attempt = 0; attempt < 12; attempt++) {
    const popup = await openLoaded(running, chrome)
    const line = popup.locator('#loaded-from .loaded-cross')
    if (await line.count() === 1) last = { text: (await line.innerText()).trim(), tone: (await line.getAttribute('class') ?? '').split(' ').at(-1) ?? '' }
    await closePopover(running, chrome)
    if (landed.test(last.text)) return last
    await chrome.waitForTimeout(1_000)
  }
  return last
}

it('[eth-cross-check] the site info names the source that sent different bytes, and the page still loads from the first', async () => {
  await runPhase('eth-cross-check', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[cross-check] ${pass ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const sites = {
      two: { 'index.html': index('two'), 'app.js': app('two ipfs') },
      same: { 'index.html': index('same'), 'app.js': app('same both') }
    }
    const node = await startNamedGateway(sites)
    const publicGateway = await startNamedGateway(sites)
    const swarm = await startSwarmNode()
    const swarmListing = await listSwarmNode()
    const twoSwarm = swarm.addSite({ 'index.html': index('two'), 'app.js': app('two swarm') })
    const sameSwarm = swarm.addSite({ 'index.html': index('same'), 'app.js': app('same both') })
    const order = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'https', 'off'))
    let started: ElectronApplication | undefined
    try {
      started = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) },
        env: {
          ORIVON_TEST_ETH_FIXTURES: JSON.stringify({
            'two.eth': { contenthash: `ipfs://${node.roots['two']!}`, 'content.bzz': `bzz://${twoSwarm}` },
            'same.eth': { contenthash: `ipfs://${node.roots['same']!}`, 'content.bzz': `bzz://${sameSwarm}` }
          }),
          ...ipfsGatewayEnv(publicGateway),
          ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
          ORIVON_TEST_IPFS_NODE: node.url,
          ...swarmListing.env
        }
      })
      const running = started
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      const open = async (name: string, address: string, title: string): Promise<boolean> => {
        await clickAddressBarRetrying(chrome, name)
        return (await waitForTab(chrome, { address, title }, LOAD_TIMEOUT_MS)).ok
      }
      /** The switch on the Load from page, then the reload it causes. */
      const turnOn = async (address: string, title: string): Promise<boolean> => {
        const popup = await openLoaded(running, chrome)
        await popup.locator('#load-from-open').click()
        const toggle = popup.locator('#cross-check-switch')
        await toggle.waitFor()
        if (await toggle.isDisabled()) return false
        await toggle.click()
        return (await waitForTab(chrome, { address, title }, LOAD_TIMEOUT_MS)).ok
      }

      check('two.eth loads from IPFS, its app.js being the IPFS one', await open('two.eth', 'ipfs://two.eth/', 'two ipfs'))
      let popup = await openLoaded(running, chrome)
      check('with the cross-check off the block says nothing of a comparison', await popup.locator('#loaded-from .loaded-cross').count() === 0 && !(await popup.locator('#loaded-from').innerText()).includes('Checked against'))
      await closePopover(running, chrome)
      check('and the Swarm node was not asked for a byte', swarm.requests.length === 0, JSON.stringify(swarm.requests))

      check('the switch is turned on and the page loads again from IPFS, with IPFS\'s app.js', await turnOn('ipfs://two.eth/', 'two ipfs'))
      const differs = await crossCheckLine(running, chrome, /different bytes/)
      check(`the block names the Swarm node and /app.js as the source that sent different bytes (${differs.text})`, differs.text === `${SWARM_WORDS.name} sent different bytes for /app.js` && differs.tone === 'danger')
      popup = await openLoaded(running, chrome)
      const block = (await popup.locator('#loaded-from').innerText()).replaceAll('\n', ' | ')
      check(`and still names the IPFS node as the one that loaded the page (${block})`, block.includes(`${IPFS_WORDS.node.name} · verified`) && await popup.locator('#loaded-from .loaded-cross .icon-warning').count() === 1)
      check('the Swarm node was asked, and the page has not changed', swarm.requests.length > 0 && (await waitForTab(chrome, { address: 'ipfs://two.eth/', title: 'two ipfs' }, 2_000)).ok)
      await closePopover(running, chrome)

      await runCommand(chrome, 'tab.new')
      check('same.eth loads from IPFS', await open('same.eth', 'ipfs://same.eth/', 'same both'))
      check('its switch is turned on and the page loads again', await turnOn('ipfs://same.eth/', 'same both'))
      const same = await crossCheckLine(running, chrome, /files? the same/)
      check(`the block says its files were the same in the Swarm node (${same.text})`, new RegExp(`^Checked against ${SWARM_WORDS.name}: \\d+ files? the same$`).test(same.text) && same.tone === 'ok')
      check('no public gateway was asked', publicGateway.requests.length === 0, JSON.stringify(publicGateway.requests))
    } finally {
      if (started !== undefined) await closeElectronApp(started)
      await node.close()
      await publicGateway.close()
      await swarm.close()
      swarmListing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

// The site-info popover's "Loaded from" block and its "Load from" page, end to end, on names with several records. `pick.eth` has
// an IPFS contenthash and a Swarm record, `solo.eth` only a Swarm record, `broken.eth` an IPFS contenthash of a kind Orivon cannot
// read and a Swarm record. The HTTPS row is Off in the person's order, and the public gateway fixture is never asked.
//   - the main page says which source loaded the page, with the record, and "Load from" opens the page: the person's order,
//     then a radio for each row that could load the name (the Off row among them, marked);
//   - arrow keys move between the radios without choosing; Space chooses Swarm, the tab reloads from Swarm, and the block then
//     says so and that the person chose it; "Use my order" loads by the order again;
//   - the cross-check switch is stored; a site with one source shows it disabled, with its note;
//   - a source that cannot load the site is named by the block as the one that failed first;
//   - the footer link opens the load order in Integrations.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/sites/e2e-site-info-load-from.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { CID } from 'multiformats/cid'
import { create as createDigest } from 'multiformats/hashes/digest'
import { afterAll, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, LOAD_ORDER_PLACE, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { runCommand } from '../support/auth-support.js'
import { SWARM_ROW, SWARM_WORDS } from '../support/load-order-support.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { listSwarmNode, startSwarmNode } from '../support/swarm-fixture.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, IPFS_WORDS, NODE_ROW_ID as IPFS_NODE } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

const LOAD_TIMEOUT_MS = 45_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS + 6 * LOAD_TIMEOUT_MS

const BLAKE2B_256 = 0xb220
const RAW = 0x55

/** A CID whose hash function Orivon does not read: an IPFS source refuses it when the site is mounted, before it asks anyone for a byte, so the walk goes on to the next source. */
const unreadableCid = (): string => CID.createV1(RAW, createDigest(BLAKE2B_256, new Uint8Array(32).fill(7))).toString()

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const findPopup = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))

/** Opens the popover on its main page: the shield opens the Web3 Score page and its back arrow leads to the main one. A popover the shell closes as the page settles is opened again. */
async function openMain (app: ElectronApplication, chrome: Page): Promise<Page> {
  for (let attempt = 0; ; attempt++) {
    try {
      await chrome.waitForTimeout(600)
      await chrome.click('#web3-score-btn')
      if (!await waitFor(() => findPopup(app) !== undefined, 8_000)) throw new Error('the site-info popup did not open')
      const popup = findPopup(app) as Page
      await popup.locator('#web3-page .back-row').click({ timeout: 8_000 })
      await popup.locator('#main-page .site-header').waitFor({ timeout: 8_000 })
      return popup
    } catch (error) {
      if (attempt >= 3) throw error
      await waitFor(() => findPopup(app) === undefined, 3_000)
    }
  }
}

/** The main page once the trust it draws the Loaded from block from has arrived. */
async function openLoaded (app: ElectronApplication, chrome: Page): Promise<Page> {
  const popup = await openMain(app, chrome)
  await popup.locator('#loaded-from').waitFor({ timeout: 15_000 })
  return popup
}

const textOf = async (popup: Page, selector: string): Promise<string> => (await popup.locator(selector).innerText()).replaceAll('\n', ' | ')

it('[site-info-load-from] the main page names the source that loaded the page and its Load from page chooses another, for this site only', async () => {
  await runPhase('site-info-load-from', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[load-from] ${pass ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const sites = { pick: { 'index.html': page('pick ipfs') } }
    const node = await startNamedGateway(sites)
    const publicGateway = await startNamedGateway(sites)
    const swarm = await startSwarmNode()
    const swarmListing = await listSwarmNode()
    const pickSwarm = swarm.addSite({ 'index.html': page('pick swarm') })
    const soloSwarm = swarm.addSite({ 'index.html': page('solo swarm') })
    const brokenSwarm = swarm.addSite({ 'index.html': page('broken swarm') })
    const order = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'https', 'off'))
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) },
        env: {
          ORIVON_TEST_ETH_FIXTURES: JSON.stringify({
            'pick.eth': { contenthash: `ipfs://${node.roots['pick']!}`, 'content.bzz': `bzz://${pickSwarm}`, 'content.https': 'https://pick.example/' },
            'solo.eth': { 'content.bzz': `bzz://${soloSwarm}` },
            'broken.eth': { contenthash: `ipfs://${unreadableCid()}`, 'content.bzz': `bzz://${brokenSwarm}` }
          }),
          ...ipfsGatewayEnv(publicGateway),
          ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
          ORIVON_TEST_IPFS_NODE: node.url,
          ...swarmListing.env
        }
      })
      const running = app
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      const open = async (name: string, address: string, title: string): Promise<boolean> => {
        await clickAddressBarRetrying(chrome, name)
        return (await waitForTab(chrome, { address, title }, LOAD_TIMEOUT_MS)).ok
      }

      check('pick.eth loads by the order, from IPFS', await open('pick.eth', 'ipfs://pick.eth/', 'pick ipfs'))
      let popup = await openLoaded(running, chrome)
      const block = await textOf(popup, '#loaded-from')
      check(`the main page says it was loaded from Orivon's IPFS node, verified, with the owner's record (${block})`, block.includes('Loaded from') && block.includes(`${IPFS_WORDS.node.name} · verified`) && block.includes('Site Owner Default record'))
      check('no choice is shown, and no source failed first', await popup.locator('#loaded-from .loaded-choice, #loaded-from .loaded-failed').count() === 0)
      check('the block sits below the connection row and above the Certificate row and the name line', await popup.evaluate(() => {
        const nodes = [...document.querySelectorAll('#main-page > *')]
        const at = (selector: string): number => nodes.findIndex((el) => el.matches(selector))
        return at('.connection-row') >= 0 && at('.connection-row') < at('#loaded-from') && at('#loaded-from') < at('.name-line')
      }))

      await popup.locator('#load-from-open').click()
      await popup.locator('#loading-page .radio-group').waitFor()
      const intro = await textOf(popup, '#loading-page .loading-intro')
      check(`the page says where the order for every site is, by the place the table is in (${intro})`, intro.includes(`the order for every site is in ${LOAD_ORDER_PLACE.short}.`))
      const radios = await popup.locator('#loading-page [role="radio"]').evaluateAll((els) => els.map((el) => ({ text: (el as HTMLElement).innerText.replaceAll('\n', ' | '), checked: el.getAttribute('aria-checked'), row: (el as HTMLElement).dataset['row'] ?? '' })))
      check(`the first radio is the person's order in Integrations, lit (${JSON.stringify(radios)})`, radios[0]?.text === `Your order in ${LOAD_ORDER_PLACE.short}` && radios[0].checked === 'true')
      check('then one radio for each row that could load the name, in the walk\'s order, the Off row last and marked', JSON.stringify(radios.map((radio) => radio.row)) === JSON.stringify(['', IPFS_NODE, SWARM_ROW, IPFS_GATEWAYS, 'https']) && radios[4]?.text.includes('(off in your order)') === true && radios.slice(0, 4).every((radio) => !radio.text.includes('(off in your order)')), JSON.stringify(radios))
      check('a radio names the type, the source, the record and what the check proves', radios[2]?.text.includes(`${SWARM_WORDS.badge} · ${SWARM_WORDS.source}`) === true && radios[2].text.includes('verified'))
      check('only one radio is a Tab stop, the lit one', await popup.locator('#loading-page [role="radio"][tabindex="0"]').count() === 1 && await popup.locator('#loading-page [role="radio"][aria-checked="true"][tabindex="0"]').count() === 1)

      // Arrows only move; Space chooses.
      await popup.locator('#loading-page [role="radio"][aria-checked="true"]').focus()
      await popup.keyboard.press('ArrowDown')
      await popup.keyboard.press('ArrowDown')
      const moved = await popup.evaluate(() => ({ row: (document.activeElement as HTMLElement | null)?.dataset['row'], lit: document.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute('data-row') ?? '' }))
      check(`two arrows moved the keyboard to the Swarm radio without choosing anything (${JSON.stringify(moved)})`, moved.row === SWARM_ROW && moved.lit === '')
      check('the tab still shows the IPFS page after the arrows', (await waitForTab(chrome, { address: 'ipfs://pick.eth/', title: 'pick ipfs' }, 2_000)).ok)
      await popup.keyboard.press('Space')
      check('Space chose Swarm: the tab reloads from the Swarm node', (await waitForTab(chrome, { address: 'bzz://pick.eth/', title: 'pick swarm' }, LOAD_TIMEOUT_MS)).ok)

      popup = await openLoaded(running, chrome)
      const chosen = await textOf(popup, '#loaded-from')
      check(`the block now names Swarm and says the person chose it (${chosen})`, chosen.includes(`${SWARM_WORDS.name} · verified`) && chosen.includes('You chose this source for this site') && chosen.includes('its content.bzz record'))
      check('and offers Use my order', await popup.locator('#load-from-reset').isVisible())
      await popup.locator('#load-from-open').click()
      check('the Swarm radio is lit on the Load from page', await popup.locator(`#loading-page [data-row="${SWARM_ROW}"][aria-checked="true"]`).count() === 1 && await popup.locator('#loading-page [role="radio"][aria-checked="true"]').count() === 1)
      await popup.locator('#loading-page .back-row').click()
      await popup.locator('#load-from-reset').click()
      check('Use my order loads the site by the order again, from IPFS', (await waitForTab(chrome, { address: 'ipfs://pick.eth/', title: 'pick ipfs' }, LOAD_TIMEOUT_MS)).ok)
      popup = await openLoaded(running, chrome)
      check('and the block shows no choice', !(await textOf(popup, '#loaded-from')).includes('You chose'))

      // The cross-check switch is stored for this site.
      await popup.locator('#load-from-open').click()
      const crossCheck = popup.locator('#cross-check-switch')
      check('the cross-check switch is enabled for a name with two sources and starts off', await crossCheck.isEnabled() && await crossCheck.getAttribute('aria-checked') === 'false' && await popup.locator('#cross-check-note').count() === 0)
      await crossCheck.click()
      check('the page is still the IPFS one after turning it on', (await waitForTab(chrome, { address: 'ipfs://pick.eth/', title: 'pick ipfs' }, LOAD_TIMEOUT_MS)).ok)
      popup = await openLoaded(running, chrome)
      await popup.locator('#load-from-open').click()
      check('the switch is still on once the popover is opened again', await popup.locator('#cross-check-switch').getAttribute('aria-checked') === 'true')
      await popup.locator('#cross-check-switch').click()
      popup = await openLoaded(running, chrome)
      await popup.locator('#load-from-open').click()
      check('and off again', await popup.locator('#cross-check-switch').getAttribute('aria-checked') === 'false')

      // The footer link goes to the load order, in the Loading view of the Integrations page.
      await popup.locator('#open-load-order').click()
      check('the footer link opens the Loading view of Integrations', await waitFor(async () => {
        const integrations = running.windows().find((w) => w.url().startsWith(LOAD_ORDER_PLACE.url))
        return integrations !== undefined && await integrations.locator('.load-order .lo-row').first().isVisible().catch(() => false)
      }, 20_000), JSON.stringify(running.windows().map((w) => w.url())))

      // A name with one source cannot compare it with another.
      await runCommand(chrome, 'tab.new')
      check('solo.eth loads from Swarm, its only source', await open('solo.eth', 'bzz://solo.eth/', 'solo swarm'))
      popup = await openLoaded(running, chrome)
      await popup.locator('#load-from-open').click()
      const solo = popup.locator('#cross-check-switch')
      await solo.waitFor()
      check('its cross-check switch is disabled, with the note that there is no second source', await solo.isDisabled() && (await textOf(popup, '#cross-check-note')).includes('This site has no second source to compare with'))
      check('and its page lists the person\'s order and Swarm only', JSON.stringify(await popup.locator('#loading-page [role="radio"]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset['row'] ?? ''))) === JSON.stringify(['', SWARM_ROW]))

      // A source that cannot load the site is named as the one that failed first.
      await runCommand(chrome, 'tab.new')
      check('broken.eth loads from Swarm once its IPFS record cannot be read', await open('broken.eth', 'bzz://broken.eth/', 'broken swarm'))
      popup = await openLoaded(running, chrome)
      const failed = await textOf(popup, '#loaded-from .loaded-failed')
      check(`the block names Orivon's IPFS node as the source that failed first (${failed})`, failed.startsWith(`${IPFS_WORDS.node.name} could not load it`) && await popup.locator('#loaded-from .loaded-failed.warn .icon-warning').count() === 1)
      check('and the page that loaded is Swarm', (await textOf(popup, '#loaded-from')).includes(`${SWARM_WORDS.name} · verified`))
      check('no public gateway was asked', publicGateway.requests.length === 0, JSON.stringify(publicGateway.requests))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await node.close()
      await publicGateway.close()
      await swarm.close()
      swarmListing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

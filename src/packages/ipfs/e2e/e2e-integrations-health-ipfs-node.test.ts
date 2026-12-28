// The IPFS node turned Off in the Loading view of orivon://settings/integrations makes a card in the Health view, with Details and no amber dot, and the card goes when the row is On again.
// The node and the row that reads it stand Off for the person's own row of Load sites from; that row is the person's choice, so the card says where to turn it on and nothing there needs
// them. The other rows of the run that need setup are switched off first, so the cards of the IPFS package stand alone and the dot is read for them alone.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-integrations-health-ipfs-node.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { ALL_BUILT_INS, describeBuiltIns, openIntegrations, openPlace, sidebarDots } from '../../../../test/support/integrations-page-support.js'
import { loadRowMode, setLoadRowMode } from '../../../../test/support/load-order-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { NODE_ID, NODE_ROW_ID } from '../integration/tests/ipfs-rows.test-helpers.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The IPFS node, which the package brings: its card is named by the node's own row, and it stands Off while the node row of the load order is. */
const IPFS_NODE = NODE_ID
/** The site every row of the IPFS package is added from: a row id starts with it. */
const IPFS_PACKAGE_SITE = `${NODE_ID.slice(0, NODE_ID.indexOf('#'))}#`

type Launch = Parameters<typeof launchShell>[0]

async function launch (options: Launch = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const shell = await launchShell(options)
  await describeBuiltIns(shell.app, ALL_BUILT_INS)
  return shell
}

const request = async (page: Page, command: object): Promise<unknown> =>
  await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)

const card = (page: Page, id: string) => page.locator(`.health-card[data-id="${id}"]`)
const buttons = async (page: Page, id: string): Promise<string[]> => (await card(page, id).locator('.card-actions .btn').allTextContents()).map((text) => text.trim())
const cardIds = async (page: Page): Promise<string[]> => await page.locator('.health-card').evaluateAll((all) => all.map((each) => (each as HTMLElement).dataset['id'] ?? ''))

/** Opens the Health view by its row of the index, as a person does. */
async function openHealth (page: Page): Promise<void> {
  await openPlace(page, 'Health')
  await page.waitForSelector('h2.type-title:has-text("Health")')
}

it('makes a card for the IPFS node when its row is Off in Loading, with Details and no amber dot, and takes it away when the row is On again', async () => {
  const { app, chrome } = await launch()
  try {
    const page = await openIntegrations(app, chrome, '/loading')
    await setLoadRowMode(page, NODE_ROW_ID, 'off')
    expect(await waitFor(async () => (await loadRowMode(page, NODE_ROW_ID)) === 'off')).toBe(true)

    await openHealth(page)
    expect(await waitFor(async () => (await cardIds(page)).includes(IPFS_NODE))).toBe(true)
    // The run's own default leaves other rows needing setup (no Ethereum node answers), and they light the dot. Switching those off leaves the cards of the IPFS package alone: a node and a row it follows
    // that stand Off for the person's own row of Load sites from. That row is the person's choice, so each card says where to turn it on and nothing there needs them: no amber dot is lit.
    expect(await sidebarDots(page), 'the other rows that need setup light the dot').toBe(1)
    expect(await waitFor(async () => {
      const others = (await cardIds(page)).filter((id) => !id.startsWith(IPFS_PACKAGE_SITE))
      for (const id of others) {
        const list = await request(page, { type: 'list' }) as { rows: Array<{ id: string, key: string }> }
        for (const row of list.rows.filter((each) => each.id === id)) await request(page, { type: 'setState', id, key: row.key, state: 'off' })
      }
      return others.length === 0
    }, 30_000)).toBe(true)
    expect(await cardIds(page)).toContain(IPFS_NODE)
    expect(await waitFor(async () => await sidebarDots(page) === 0)).toBe(true)
    const ipfs = card(page, IPFS_NODE)
    expect(await ipfs.locator('.card-name').textContent()).toBe("Orivon's IPFS node")
    expect(await ipfs.locator('.card-type').textContent()).toBe('Network node · ipfs.orivon.eth')
    expect(await ipfs.locator('.card-words').textContent()).toBe('Needs setup: Turned off in Integrations, under Loading')
    expect(await buttons(page, IPFS_NODE)).toEqual(['Details'])

    await ipfs.getByRole('button', { name: /^Details/ }).click()
    expect(await waitFor(() => new URL(page.url()).pathname === `/integrations/entry/${encodeURIComponent(IPFS_NODE)}`)).toBe(true)
    expect(await page.locator('h2.type-title').textContent()).toBe("Orivon's IPFS node")

    await openPlace(page, 'Loading')
    await setLoadRowMode(page, NODE_ROW_ID, 'on')
    await openHealth(page)
    expect(await waitFor(async () => !(await cardIds(page)).includes(IPFS_NODE))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

// orivon://settings/integrations on Nodes, as the browser ships it: the list of codes at the left stands under the heading of each kind,
// Price nodes, Network nodes, Chain nodes, AI models and Other nodes, in that order, each code under the kind its standard module names, and a node of
// the browser's own under each. The code the address names is the one drawn at the right, with what it serves and its providers; a press on
// another moves the address, and Back returns to the one before.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-nodes-by-kind.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { codeLine, namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const NODES = '/type/network-node'
const KINDS = ['Price nodes', 'Network nodes', 'Chain nodes', 'AI models', 'Other nodes']

/** The list of codes in the order drawn: each kind's heading, and under it each code as "what it is called \u00b7 the code". */
const runs = async (page: Page): Promise<Array<{ kind: string, codes: string[] }>> =>
  await page.locator('.integrations-body .code-list').evaluate((list) => {
    const found: Array<{ kind: string, codes: string[] }> = []
    for (const part of list.children) {
      if (part.matches('h3.kind-head')) found.push({ kind: part.textContent ?? '', codes: [] })
      else found.at(-1)?.codes.push(...[...part.querySelectorAll('.code-line')].map((line) => `${line.querySelector('.code-title')?.textContent ?? ''} \u00b7 ${line.querySelector('.code-key')?.textContent ?? ''}`))
    }
    return found
  })

it('heads the built-in codes by their kind, in the order Price, Network, Chain, AI models, Other, each with a node of the browser\'s own under it', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, NODES)
    expect(await page.locator('.type-title').textContent()).toBe('Nodes')
    await page.locator('.integrations-body .code-line').first().waitFor()
    const all = await runs(page)
    const under = (kind: string): string[] => all.find((run) => run.kind === kind)?.codes ?? []

    expect(all.map((run) => run.kind)).toEqual(KINDS)
    expect(all[0]?.kind).toBe('Price nodes')

    expect(under('Price nodes')).toEqual(expect.arrayContaining(['Bitcoin price \u00b7 BTC_PRICE_0_1', 'Ether price \u00b7 ETH_PRICE_0_1']))
    expect(under('Network nodes').some((heading) => heading.startsWith('IPFS \u00b7 '))).toBe(true)
    expect(under('Network nodes').some((heading) => heading.startsWith('Swarm \u00b7 '))).toBe(true)
    expect(under('Chain nodes')).toEqual(expect.arrayContaining(['Bitcoin network \u00b7 BTC_NET_0_1', 'THORChain network \u00b7 THORNODE_NET_0_1']))
    expect(under('Other nodes')).toEqual(expect.arrayContaining(['Boltz swaps \u00b7 BOLTZ_NET_0_1']))
    // A code is under one kind only.
    const codes = all.flatMap((run) => run.codes)
    expect(new Set(codes).size).toBe(codes.length)

    // The first code is the chosen one when the address names none, and the page says so.
    expect(await page.locator('.code-line[aria-current="true"] .code-key').textContent()).toBe(codes[0]?.split(' \u00b7 ')[1])

    // A node of the browser's own stands under a code of each kind.
    expect(await namesUnder(page, 'ETH_PRICE_0_1')).toEqual(['Chainlink prices'])
    // The IPFS package brings a second provider of the code besides the node, the one that reads for a site on a tunnel, and it is listed after the node.
    expect(await namesUnder(page, 'IPFS_0_1')).toEqual(['Orivon\'s IPFS node', 'IPFS gateways, for a site on a tunnel'])
    expect(await namesUnder(page, 'THORNODE_NET_0_1')).toEqual(['THORNode (Nine Realms, Liquify)'])
    expect(await namesUnder(page, 'BOLTZ_NET_0_1')).toEqual(['Boltz (api.boltz.exchange)'])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('draws the code the address names with what it serves and the path of a request for it, moves the address when another is pressed, and returns to the one before on Back', async () => {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  try {
    const page = await openIntegrations(app, chrome, `${NODES}?code=IPFS_0_1`)
    const chosen = async (): Promise<string[]> => await page.locator('.code-line[aria-current="true"] .code-key').allTextContents()
    expect(await chosen()).toEqual(['IPFS_0_1'])
    expect(await page.locator('.code-detail .detail-title').textContent()).toBe('IPFS')
    expect(await page.locator('.code-detail .code-chip').textContent()).toBe('IPFS_0_1')
    expect(await page.locator('.code-detail .serves').textContent()).toContain('Read files from IPFS')
    expect(await page.locator('.code-detail .detail-sub').textContent()).toContain('Providers, in the order they are asked')
    expect(await page.locator('.nodes > .path-strip').getAttribute('aria-label')).toBe('Path of a request: A site asks for IPFS_0_1, answered by Orivon\'s IPFS node.')

    // A press on another code draws it, writes it in the address and keeps the keyboard on its line, while the page stays where it is.
    await codeLine(page, 'ETH_PRICE_0_1').click()
    expect(await waitFor(async () => (await chosen()).join() === 'ETH_PRICE_0_1')).toBe(true)
    expect(page.url()).toContain('code=ETH_PRICE_0_1')
    expect(await page.locator('.nodes > .path-strip').getAttribute('aria-label')).toBe('Path of a request: A site asks for ETH_PRICE_0_1, answered by Chainlink prices.')
    // A redraw between finding the line and reading it replaces the line, and the keyboard goes to the new one.
    expect(await waitFor(async () => await codeLine(page, 'ETH_PRICE_0_1').evaluate((line) => line === document.activeElement)), 'the keyboard is on the line').toBe(true)
    expect(await namesUnder(page, 'ETH_PRICE_0_1')).toEqual(['Chainlink prices'])

    await page.evaluate(() => { history.back() })
    expect(await waitFor(async () => (await chosen()).join() === 'IPFS_0_1')).toBe(true)
    expect(page.url()).toContain('code=IPFS_0_1')

    // A code the page does not list is the first one, which the bare address chooses too.
    const first = await page.locator('.code-line .code-key').first().textContent()
    const other = await openIntegrations(app, chrome, `${NODES}?code=NOT_A_CODE_0_1`)
    expect(await other.locator('.code-line[aria-current="true"] .code-key').allTextContents()).toEqual([first])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

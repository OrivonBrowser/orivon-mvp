// orivon://settings/integrations on Nodes, as the browser ships it: the groups of the built-in codes stand under the heading of their
// kind, Price nodes, Network nodes, Chain nodes and Other nodes, in that order, each code under the kind its standard module names, and a
// node of the browser's own under each.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-nodes-by-kind.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const NODES = '/type/network-node'
const KINDS = ['Price nodes', 'Network nodes', 'Chain nodes', 'Other nodes']

/** Every heading of the list in the order drawn: each kind's, and each code's under it. */
const headings = async (page: Page): Promise<string[]> => await page.locator('.integrations-body .groups h3.group-head').allTextContents()

/** The headings that stand after `kind`'s and before the next kind's. */
function under (all: readonly string[], kind: string): string[] {
  const rest = all.slice(all.indexOf(kind) + 1)
  const next = rest.findIndex((heading) => KINDS.includes(heading))
  return next === -1 ? rest : rest.slice(0, next)
}

it('heads the built-in codes by their kind, in the order Price, Network, Chain, Other, each with a node of the browser\'s own under it', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, NODES)
    expect(await page.locator('.type-title').textContent()).toBe('Nodes')
    await page.locator('.integrations-body .groups h3.group-head').first().waitFor()
    const all = await headings(page)

    expect(all.filter((heading) => KINDS.includes(heading))).toEqual(KINDS)
    expect(all[0]).toBe('Price nodes')

    expect(under(all, 'Price nodes')).toEqual(expect.arrayContaining(['Bitcoin price · BTC_PRICE_0_1', 'Ether price · ETH_PRICE_0_1']))
    expect(under(all, 'Network nodes').some((heading) => heading.startsWith('IPFS · '))).toBe(true)
    expect(under(all, 'Network nodes').some((heading) => heading.startsWith('Swarm · '))).toBe(true)
    expect(under(all, 'Chain nodes')).toEqual(expect.arrayContaining(['Bitcoin network · BTC_NET_0_1', 'THORChain network · THORNODE_NET_0_1']))
    expect(under(all, 'Other nodes')).toEqual(expect.arrayContaining(['Boltz swaps · BOLTZ_NET_0_1']))
    // A code is under one kind only.
    expect(new Set(all).size).toBe(all.length)

    // A node of the browser's own stands under a code of each kind.
    expect(await namesUnder(page, 'ETH_PRICE_0_1')).toEqual(['Chainlink prices'])
    expect(await namesUnder(page, 'IPFS_0_1')).toEqual(['Orivon\'s IPFS node'])
    expect(await namesUnder(page, 'THORNODE_NET_0_1')).toEqual(['THORNode (Nine Realms, Liquify)'])
    expect(await namesUnder(page, 'BOLTZ_NET_0_1')).toEqual(['Boltz (api.boltz.exchange)'])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

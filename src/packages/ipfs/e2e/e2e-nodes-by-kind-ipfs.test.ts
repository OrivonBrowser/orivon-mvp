// The IPFS package's second provider of its code on the Nodes page, as the browser ships it: the row its package keeps in step with a row of Load sites from (the
// reads for a site on a tunnel, which follow the gateways row) is listed with no switch and says which row it follows, and a request to switch it is refused with those
// words; the node's own row beside it keeps its switch.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-nodes-by-kind-ipfs.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { namesUnder, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const NODES = '/type/network-node'

const TUNNEL_READS = 'IPFS gateways, for a site on a tunnel'
const GATEWAYS_WORDS = 'the gateways row of Load sites from'

it('lists the row its package keeps in step with the gateways row with no switch and the words of that row, keeps the node\'s own row its switch, and refuses a request to switch the kept row', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, `${NODES}?code=IPFS_0_1`)
    expect(await namesUnder(page, 'IPFS_0_1')).toEqual(['Orivon\'s IPFS node', TUNNEL_READS])
    const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: 'IPFS_0_1' }) })
    const kept = group.locator('.irow', { has: page.locator('.row-name', { hasText: TUNNEL_READS }) })
    const node = group.locator('.irow', { has: page.locator('.row-name', { hasText: 'Orivon\'s IPFS node' }) })

    expect(await kept.locator('.row-follows').textContent()).toBe(`Follows ${GATEWAYS_WORDS}`)
    expect(await kept.locator('.switch').count()).toBe(0)
    expect(await kept.locator('input[type="checkbox"]').count()).toBe(0)
    expect(await node.locator('.switch').count()).toBe(1)
    expect(await node.locator('.row-follows').count()).toBe(0)

    // The same request the switch would have sent is refused, with words that name the row to switch instead, and the row stays as the follower keeps it.
    const ask = async (body: object): Promise<unknown> => await page.evaluate(async (command) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', command), body)
    const list = await ask({ type: 'list' }) as { rows: Array<{ id: string, key: string, name: string, state: string, followsRow?: string }> }
    const row = list.rows.find((each) => each.name === TUNNEL_READS)
    expect(row?.followsRow).toBe(GATEWAYS_WORDS)
    expect(row?.state).toBe('off')
    const refused = await ask({ type: 'setState', id: row?.id, key: row?.key, state: 'on' }) as { ok: boolean, reason?: string, detail?: string }
    expect(refused).toMatchObject({ ok: false, reason: 'in-step' })
    expect(refused.detail).toContain(GATEWAYS_WORDS)
    const after = await ask({ type: 'list' }) as { rows: Array<{ name: string, state: string }> }
    expect(after.rows.find((each) => each.name === TUNNEL_READS)?.state).toBe('off')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

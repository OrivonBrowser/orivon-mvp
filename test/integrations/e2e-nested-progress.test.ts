// A website whose record an installed data source loads, while a node of Ethereum answers inside the source's own call. The source is a page
// (test/apps/integrations/progress-source/): its mount reads a balance from the person's Ethereum nodes through its call context's `use` and then waits for an
// address the spec holds. The node is a page too (test/apps/integrations/node-pages/eth/): reading that balance makes it say what it is doing while it answers.
//   - the loading screen shows the node's line on the step of the source's call, under the node's own name (`Chain node: is syncing with the Ethereum network`),
//     the step still being the source's row (`Chunk reporter`): the line is never worded as the source's own;
//   - the node's fraction does not move the source's bar, and the source's own line goes on being shown as the source said it;
//   - once the source answers, the page loads and the screen goes.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-nested-progress.test.ts
import { createServer } from 'node:http'
import type { Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { overlayShown, waitOverlay } from '../support/auth-support.js'
import { startArwStore } from '../support/arw-store-fixture.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { progressSourceSiteFiles } from '../apps/integrations/progress-source/site.mjs'
import { NODE_ADDRESSES, NODE_PROGRESS_LINE, ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { seam } from './channel-support.js'

const PAGE_SITE = 'nested.eth'
const PAGE_ID = 'N'.repeat(43)
const SOURCE_ROW = 'Chunk reporter'
const NODE_ROW = 'Chain node'
const LOAD_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 3 + 300_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

/** A loopback address whose every answer waits until `release()`; the source's mount asks it once the node answered, so the spec decides how long the load lasts. */
async function startGate (): Promise<{ readonly url: string, release: () => void, close: () => Promise<void> }> {
  const waiting: ServerResponse[] = []
  let open = false
  const answer = (response: ServerResponse): void => { response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('go') }
  const server: Server = createServer((_, response) => {
    if (open) answer(response)
    else waiting.push(response)
  })
  await new Promise<void>((resolveListening) => { server.listen(0, '127.0.0.1', resolveListening) })
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/gate`,
    release: () => { open = true; waiting.splice(0).forEach(answer) },
    close: async () => { await new Promise<void>((resolveClosed) => { server.close(() => { resolveClosed() }); server.closeAllConnections() }) }
  }
}

interface Reading {
  readonly by: string
  readonly detail: string
  readonly mode: string
}

/** What the loading screen says now: whose step it is, its line and how its bar is drawn. */
async function read (screen: Page): Promise<Reading> {
  return await screen.evaluate(() => ({
    by: document.querySelector('.loading-screen-by')?.textContent ?? '',
    detail: document.querySelector('.loading-screen-detail')?.textContent ?? '',
    mode: document.querySelector('.loading-screen-bar')?.getAttribute('data-mode') ?? ''
  }))
}

it('[app:nested-provider-says-what-it-is-doing] a provider that answers inside another integration\'s call says what it is doing, and the loading screen shows its line on the step of that call under the provider\'s own name', async () => {
  await runPhase('nested-progress', async (check) => {
    const store = await startArwStore({ [PAGE_ID]: { '/index.html': enc('<!doctype html><meta charset="utf-8"><title>nested page</title><body>nested page</body>') } })
    const gate = await startGate()
    const rig = await startRig({
      source: await withDeclaredTree(progressSourceSiteFiles({ store: `http://127.0.0.1:${String(store.port)}`, gate: gate.url, nested: NODE_ADDRESSES.sayProgress })),
      node: await withDeclaredTree(ethNodePageSiteFiles({ appId: 'nested.progress.node', uses: [] }))
    }, {})
    const origin = (key: 'source' | 'node'): string => `https://${rig.gateway.roots[key]!}.ipfs.orivon`
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [PAGE_SITE]: { 'content.arw': `ar://${PAGE_ID}` } }, env: { ORIVON_TEST_INTEGRATION_LOOPBACK: '1' } })
      const principals = { source: integrationPrincipal(origin('source'), 'progress-source') ?? '', node: integrationPrincipal(origin('node'), 'node') ?? '' }
      for (const [key, id] of [['source', 'progress-source'], ['node', 'node']] as const) {
        await devGrant(app, grantRequest(origin(key), manifestOf(`app.orivon.integrations.nested.${key}`, `${key} site`)))
        const installed = await seam<{ outcome: string }>(app, 'install', `${origin(key)}/`, [id])
        if (installed.outcome !== 'installed') throw new Error(`the ${key} was not installed: ${JSON.stringify(installed)}`)
        const started = await seam<{ ok: boolean }>(app, 'start', principals[key])
        if (!started.ok) throw new Error(`the host of the ${key} did not start: ${JSON.stringify(started)}`)
      }
      // The node is first in the person's order of Ethereum nodes, so the source's read is answered by it.
      const row = readInstalledEntries(profileOf(app)).find((entry) => entry.id === `${origin('node')}#node`)
      const placed = await seam<{ ok: boolean }>(app, 'place', `${origin('node')}#node`, row?.key ?? '', 0)
      check('the node is placed first among the person\'s Ethereum nodes', placed.ok)

      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, PAGE_SITE)
      const screen = await waitOverlay(app, 'loading-screen')

      const seen: Reading[] = []
      const sample = async (): Promise<Reading> => {
        const reading = await read(screen)
        seen.push(reading)
        return reading
      }
      const nodeSaid = await waitFor(async () => (await sample()).detail.includes(NODE_PROGRESS_LINE), LOAD_TIMEOUT_MS)
      const shown = seen.at(-1)
      check(`the screen shows the node's line under the node's own name (${JSON.stringify(shown)})`, nodeSaid && shown?.detail === `${NODE_ROW}: ${NODE_PROGRESS_LINE}`)
      check(`on the step of the source's call, which stays the source's row, never the node's (${JSON.stringify(shown?.by)})`, shown !== undefined && shown.by.includes(SOURCE_ROW) && !shown.by.includes(NODE_ROW))
      check(`the node's fraction does not fill the source's bar (${JSON.stringify(shown?.mode)})`, shown?.mode !== 'fraction')
      check('and the source is still waiting for the gate', await overlayShown(app, 'loading-screen'))
      check('every line of the screen that holds the node\'s words is worded as the node\'s, never as the source\'s own', seen.every((one) => !one.detail.includes(NODE_PROGRESS_LINE) || one.detail.startsWith(`${NODE_ROW}: `)))

      gate.release()
      const loaded = await waitForTab(chrome, { title: 'nested page' }, LOAD_TIMEOUT_MS)
      check(`once the source answers, the page loads (${JSON.stringify(loaded.info)})`, loaded.ok)
      check('and the loading screen goes', await waitFor(async () => !await overlayShown(app as ElectronApplication, 'loading-screen'), 10_000))
    } finally {
      gate.release()
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      await store.close()
      await gate.close()
    }
  })
}, TEST_TIMEOUT_MS)

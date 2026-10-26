// What a spec of the Web3sites section uses to have sites kept offline: Web3sites published to the fixture gateway,
// each visited and allowed on its first visit the way a person does it.
import { existsSync } from 'node:fs'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { pinPath } from '../web3/first-visit-support.js'
import { runCommand } from './auth-support.js'
import { clickAddressBarRetrying } from './e2e-helpers.js'
import { answerQuestion, waitQuestion } from './question-support.js'
import { waitFor } from './smoke-helpers.mjs'

/** The files of a Web3site with this name and version, asking for a folder of its own, so a first visit asks and, once allowed, keeps it offline. */
export function keptSiteFiles (id: string, name: string, version: string): Record<string, string> {
  return {
    'index.html': `<!doctype html><meta charset="utf-8"><title>${name}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${name}<script src="app.js"></script></body>`,
    'app.js': 'document.body.dataset.app = "ran"',
    '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id, name, version, entry: 'index.html', assets: ['app.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
  }
}

/** Visits `ipfs://<root>` in a new tab, allows everything it asks for and waits until its bundle is kept offline. */
export async function keepOffline (app: ElectronApplication, chrome: Page, userData: string, root: string): Promise<void> {
  await runCommand(chrome, 'tab.new')
  await clickAddressBarRetrying(chrome, `ipfs://${root}`)
  await waitQuestion(app, 60_000)
  await answerQuestion(app, 'Grant all')
  expect(await waitFor(() => existsSync(pinPath(userData, `https://${root}.ipfs.orivon`)), 60_000)).toBe(true)
}

/** The environment of a launch that reaches the fixture gateway through the verifier's test seam. */
export const gatewayEnv = (gatewayUrl: string): Record<string, string> => ({ ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_IPFS_GATEWAYS: gatewayUrl })

/** Starts the verifier host the gateway's names are answered by, and returns the profile folder. */
export async function startVerifierHost (app: ElectronApplication): Promise<string> {
  const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 30_000)
  if (!listening) throw new Error('the verifier host never reported listening')
  return await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
}

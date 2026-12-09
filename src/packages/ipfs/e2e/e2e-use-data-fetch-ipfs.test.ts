// What a page gets from the fetch group of DATA_GATHERING_0_1 through orivon.use for an IPFS record, from a real page in the real shell: the bytes of one file of the content the record names, read by the
// node Orivon runs with every block checked, with the content id as the identity and no public gateway asked for the content, with the gateways row On below the node so that a gateway could have been
// asked. A mutable address (`/ipns/`) is refused as invalid and the node is never asked for it. A stand-in node serves the content (test/apps/ipfs-gateway/).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-use-data-fetch-ipfs.test.ts
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { encodeLoadOrder } from '../../../protocols/resolution/load-order.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { findChrome } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { FRESH_LOAD_ORDER } from '../../../../test/support/load-order-support.js'
import { launchPhase, startRig } from '../../../../test/web3/app-update-support.js'
import { openSite, runCode, textOf } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { GATEWAYS_ROW_ID } from '../integration/tests/ipfs-rows.test-helpers.js'

const CODE = 'DATA_GATHERING_0_1'
const NOTE = 'a note read from IPFS'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/**
 * The person's yes to the public gateways, written into a fresh profile before its first start: a build with a stand-in node reads the person's rows as they are, where the gateways row asks first. With it On
 * below the node, a gateway could answer the fetches, so the node answering them is what the spec shows. The node stays the first row.
 */
const gatewaysOn = async (dir: string): Promise<void> => {
  const file = join(dir, 'settings.json')
  const settings = JSON.parse(await readFile(file, 'utf8')) as { values: Record<string, unknown> }
  settings.values['web3.loadOrder'] = encodeLoadOrder(FRESH_LOAD_ORDER.map((row) => row.id === GATEWAYS_ROW_ID ? { ...row, mode: 'on' as const } : row))
  await writeFile(file, JSON.stringify(settings))
}

const value = (step: StepOutcome | undefined): Record<string, unknown> => {
  if (step === undefined || !step.ok) throw new Error(`the step failed: ${JSON.stringify(step)}`)
  return step.value as Record<string, unknown>
}

it('[app:data-gathering-fetch-from-page] a page fetches the file of an IPFS record from the node Orivon runs, every block checked, with the content id as the identity, a file in a folder by its path, and no public gateway asked', async () => {
  await runPhase('data-fetch-ipfs', async (check) => {
    const node = await startFixtureGateway({ docs: { 'note.txt': NOTE, 'deep/inner.txt': 'a file in a folder' } }, { features: 'add,pin' })
    const rig = await startRig({}, {})
    let page: AppServer | undefined
    try {
      // The stand-in node is named from the first start: the IPFS package's node rows start Off in a run that has no node (launch-env.mjs `defaultRowsOff`), only when the start adds its packet, and a profile carries them Off into every later start.
      const app = await launchPhase(rig, { names: {}, env: { ORIVON_TEST_IPFS_NODE: node.url, ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500' }, seed: gatewaysOn })
      const chrome = findChrome(app)
      const opened = await openSite(app, chrome, 'data-fetch', [{ code: CODE, groups: ['fetch'] }])
      page = opened.site

      const ipfs = await runCode(opened.site, opened.view, CODE, [
        { fn: 'fetch', args: ['ipfs', node.roots['docs'] as string, 'note.txt'] },
        { fn: 'fetch', args: ['ipfs', node.roots['docs'] as string, '/deep/inner.txt'] },
        { fn: 'fetch', args: ['ipfs', `/ipns/${node.roots['docs'] as string}`] }
      ])
      check('an IPFS record is read from the node, every block checked, with its content id as the identity', textOf(value(ipfs.steps[0])['bytes']) === NOTE && value(ipfs.steps[0])['identity'] === `cid:${node.roots['docs'] as string}`)
      check('and a file in a folder is read by its path', textOf(value(ipfs.steps[1])['bytes']) === 'a file in a folder')
      check('no public gateway is asked for the content', !rig.gateway.requests.some((request) => request.includes(node.roots['docs'] as string)))
      check(`a mutable address is refused as invalid (${JSON.stringify(ipfs.steps[2])})`, ipfs.steps[2]?.ok === false && ipfs.steps[2].code === 'invalid')
      check('and the node is never asked to look it up', !node.requests.some((request) => request.includes('/ipns/')))
      await closeElectronApp(app)
    } finally {
      await page?.close()
      await rig.close()
      await node.close()
    }
  })
}, TEST_TIMEOUT_MS)

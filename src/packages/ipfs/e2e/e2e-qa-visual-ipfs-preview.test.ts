// Visual QA of the tab that previews a folder a site kept, in the same way as e2e-qa-visual: the state is reached through the real
// UI and the real call (a site granted the store group imports a folder and asks for its preview), audited, compared with a
// machine-local baseline and written to qa-artifacts/latest/states/ for reading.
// The states: the preview in front with its tab beside the site's, in light and in dark.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES, type Check, type StateSpec } from '../../../../test/support/qa-visual.js'
import { findViewShowing, tabIds, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { bytesOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const FOLDER = {
  'index.html': '<!doctype html><html><head><meta charset="utf-8"><title>Garden notes</title><style>body{font:16px system-ui,sans-serif;margin:2em;color:#234}h1{font-size:28px}</style></head><body><h1>Garden notes</h1><p>Tomatoes in May, beans in June.</p></body></html>'
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

for (const scheme of SCHEMES) {
  it(`the preview of a kept folder says Preview and the folder's short form, not published, beside the site's own tab (${scheme})`, async () => {
    const node = await startNamedGateway({}, { features: 'add,pin,car' })
    const publicGateway = await startNamedGateway({})
    const { app, chrome } = await launchShell({
      scheme,
      env: {
        ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
        ...ipfsGatewayEnv(publicGateway),
        ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
        ORIVON_TEST_IPFS_NODE: node.url,
        ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500'
      }
    })
    const opened: Array<{ close: () => Promise<void> }> = []
    try {
      await runPhase('visual state of the preview tab', async (check) => {
        expect(await verifierListening(app)).toBe(true)
        const dag = await buildDag(FOLDER)
        const root = dag.root.toString()
        const car = carOfDag(dag)
        const { site, view } = await openSite(app, chrome, 'ipfs-preview-visual', [{ code: 'IPFS_0_2', groups: ['read', 'store', 'preview'] }])
        opened.push(site)
        const imported = await runCode(site, view, 'IPFS_0_2', [
          { fn: 'importBegin', args: ['folder', car.length] },
          { fn: 'importChunk', args: ['folder', bytesOf(car)] },
          { fn: 'importEnd', args: ['folder'] },
          { fn: 'previewOpen', args: [root] }
        ], { groups: ['read', 'store', 'preview'] })
        check('the folder was kept and its preview was opened', imported.steps.at(-1)?.ok === true)
        expect(await waitFor(() => findViewShowing(app, chrome, `https://${root}.ipfs.orivon/`) !== undefined, 30_000)).toBe(true)
        const preview = findViewShowing(app, chrome, `https://${root}.ipfs.orivon/`)
        await preview?.waitForSelector('h1')
        check('two tabs are open: the site\'s and the preview', (await tabIds(chrome)).length === 2)
        await state(check, app, `ipfs-preview-${scheme}`, {
          expected: 'Two tabs: the site\'s test page, and right of it the active one titled "Preview" followed by a short form of a content id (eight characters, three dots, six characters). In the address bar, an eye mark with the word "Preview", the same short form in the bar\'s strong tone, and the words "Not published" in the dim tone. The grey Web3 Score shield at the left of the bar is inert, as on every page of the shell (nothing is asked about the preview, and pressing it does nothing); no lock, no permissions key, no Install and no Allow. Below the toolbar the page shows the heading "Garden notes" and one line of text in dark blue-grey on white, whole and unclipped.',
          action: 'A site granted the read, store and preview groups of IPFS_0_2 imported a one-page folder into the fixture node and called previewOpen with its content id.'
        })
      })
    } finally {
      await closeElectron(app)
      await Promise.all(opened.map(async (server) => { await server.close() }))
      await node.close()
      await publicGateway.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

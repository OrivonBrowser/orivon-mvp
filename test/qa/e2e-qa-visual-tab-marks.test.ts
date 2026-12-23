// Visual QA of an app's marks on its tab, in the same way as e2e-qa-visual: a tab with a badge number and a progress
// line, in light and in dark, audited, compared with a machine-local baseline and written for reading.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { afterAll, beforeAll, expect, it } from 'vitest'
import { appManifest, grantApp, pageCall, startAppServer, type AppServer } from '../app-behaviours/app-behaviour-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

let server: AppServer

beforeAll(async () => {
  server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>Marks page</title><body style="font:16px sans-serif;margin:32px"><h1>Marks page</h1>' } })
})
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

for (const scheme of SCHEMES) {
  it(`a tab shows an app's badge number and progress line (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of an app\'s tab marks', async (check) => {
        await grantApp(app, server.origin, appManifest('tab-marks-look', { fs: { quotaBytes: 1024 } }), [{ capability: 'fs', patterns: [] }])
        const view = await visit(app, chrome, `${server.origin}/`)
        await pageCall(server, view, async () => {
          const page = window as unknown as { orivon: { app: { setProgress: (v: number) => Promise<void> } }, navigator: { setAppBadge: (n: number) => Promise<void> } }
          await page.navigator.setAppBadge(3)
          await page.orivon.app.setProgress(0.6)
        })
        expect(await waitFor(async () => await chrome.locator('.tab-count').count() === 1 && await chrome.locator('.tab-progress').count() === 1)).toBe(true)
        await prepareWindow(app)
        checkState(check, await captureState(app, `tab-marks-${scheme}`, {
          expected: 'A tab titled "Marks page" with a small filled accent circle holding the white number 3 over the upper corner of its icon, and a thin accent line along its lower edge filled a little over half of the way, over a fainter track. The title and the close button are whole and nothing overlaps them.',
          action: 'An app page set its badge to 3 and its progress to 0.6.',
          // The fixture's port is in the address.
          ignore: [{ x: 240, y: 44, width: 260, height: 24 }]
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

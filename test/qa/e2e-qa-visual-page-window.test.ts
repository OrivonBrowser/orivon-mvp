// Visual QA of a Web3site's second window, in the same way as e2e-qa-visual: the window is reached through the real
// question, compared with a machine-local baseline and written to qa-artifacts/latest/states/ for reading.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { afterAll, expect, it } from 'vitest'
import { appManifest, grantApp, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerAndRead, noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { captureState, checkState, SCHEMES } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const PAGE = { type: 'text/html; charset=utf-8', body: '<!doctype html><title>player</title><body style="background:#e8eaf6;font:20px sans-serif">A detached player</body>' }

for (const scheme of SCHEMES) {
  it(`a Web3site's second window has one bar with the address above its page (${scheme})`, async () => {
    const server = await startAppServer({ '/child': PAGE })
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of a second window', async (check) => {
        await stubNativeDialogs(app)
        await grantApp(app, server.origin, appManifest('second-window', { fs: { quotaBytes: 1024 } }), [{ capability: 'fs', patterns: [] }])
        const view = await visit(app, chrome, `${server.origin}/`)
        await view.evaluate(() => { (window as unknown as { child: unknown }).child = window.open('/child', '_blank', 'width=420,height=300') })
        await answerAndRead(app, 'Open')
        expect(await waitFor(() => app.windows().some((page) => page.url() === `${server.origin}/child`))).toBe(true)
        const address = async (): Promise<string> => (await app.windows().find((page) => page.url().includes('page-window=1'))?.textContent('.address-popup-host')) ?? ''
        expect(await waitFor(async () => (await address()).includes('127.0.0.1'))).toBe(true)
        checkState(check, await captureState(app, `page-window-${scheme}`, {
          window: 0,
          pointer: 'keep',
          expected: 'A small window: one bar with the security shield and the address 127.0.0.1 with its port, room left beside them for the system window buttons, and below it the page "A detached player" on a pale indigo ground. No tab strip, no back or reload button, no menu.',
          action: 'A Web3site called window.open with a size and the person answered Open.'
        }))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await server.close()
    }
  }, QA_TEST_TIMEOUT_MS)
}

// Visual QA of the sheet over a tab whose address is under a namespace an installed resolver claimed after the browser started:
// the name opens after a restart, so the load is held and the sheet says to restart, in the words of the install's own question.
// Captured in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/
// for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { html, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import { captureState, checkState, popupSized, prepareWindow, SCHEMES, type Check, type StateSpec } from '../support/qa-visual.js'
import { findChrome, popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { installResolver, NAME, RESTART_WORDS, SITE, sheetOnceShown } from '../integrations/held-namespace-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the sheet over a name that opens after a restart says to restart (${scheme})`, async () => {
    const rig = await startRig({ resolver: await withDeclaredTree(fixturensResolverFiles()) }, {})
    const server = await startServer((_request, response) => { html(response, '<!doctype html><meta charset="utf-8"><title>quiet</title><body>quiet') })
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, scheme })
      const running = app
      const chrome = findChrome(running)
      await stubNativeDialogs(running)
      await runPhase('visual state of a held name', async (check) => {
        await visit(running, chrome, `${server.origin}/quiet`)
        await installResolver(running, 1)
        await clickAddressBarRetrying(chrome, `https://${NAME}/`)
        const text = await sheetOnceShown(running, 60_000, (said) => said.includes(RESTART_WORDS))
        check(`the sheet says to restart (${text.slice(0, 120)})`, text.includes('This name opens after a restart') && text.includes(RESTART_WORDS))
        check('the address bar keeps the address that was held', (await waitForTab(chrome, { address: `https://${NAME}/` }, 30_000)).ok)
        check('a sheet over the tab is shown, sized to its card', await waitFor(async () => await popoverShown(running, 'overlay=load-error')) && await popupSized(running, 'overlay=load-error'))
        const sheet = running.windows().find((w) => w.url().includes('overlay=load-error') && !w.isClosed()) as Page
        check('it offers no Report this problem: a held name is not a failure of Orivon\'s', !(await sheet.locator('.load-error .btn').allTextContents()).some((label) => label.includes('Report')))
        await state(check, running, `held-namespace-${scheme}`, {
          expected: 'A sheet in the middle of the tab area, in this colour scheme: a warning mark, the heading "This name opens after a restart", the held address https://site.fixturens/ in bold, a paragraph reading "Restart Orivon to open .fixturens names. Orivon sets up the names it opens when it starts, so a new one works after a restart.", the small name ERR_BLOCKED_BY_CLIENT and a filled "Try again" button. The held address stays in the address bar. Nothing on the sheet is cut off or overlaps.',
          action: 'Installed a name resolver for the namespace .fixturens, which the launch had not mapped, answered Later to the restart question and opened https://site.fixturens/.'
        })
        check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
      })
    } finally {
      if (app !== undefined) await closeElectron(app)
      await server.close()
      await rig.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

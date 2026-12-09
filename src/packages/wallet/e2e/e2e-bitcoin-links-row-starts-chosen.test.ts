// The wallet package's links row is the choice of the `bitcoin:` scheme from the first start: a profile that nobody has chosen for holds Open through Orivon for `bitcoin:`, the row that
// reads its links as payments is the one named as opening it, and the Link schemes page lists the scheme with that choice and marks it in use. Every other scheme of the build starts by
// asking each time, which the link scheme specs of `test/integrations/` prove with the fixture app that opens a scheme.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-bitcoin-links-row-starts-chosen.test.ts
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { choiceInUse, linkChoiceOf, showScheme } from '../../../../test/integrations/link-scheme-support.js'
import { LINKS_NAME } from '../integration/declaration.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('the bitcoin: scheme starts as Open through Orivon, opened by the wallet package\'s links row, and the Link schemes page lists it so', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('the links row of the wallet package', async (check) => {
      const page = await openIntegrations(app, chrome, '/type/link-scheme')
      await page.waitForSelector('#scheme-detail')
      check('main holds Open through Orivon for bitcoin: and names the wallet package\'s links row as the one that opens it', await waitFor(async () => {
        const choice = await linkChoiceOf(page, 'bitcoin')
        return choice?.current === 'orivon' && choice.openers.some((opener) => opener.name === LINKS_NAME)
      }), JSON.stringify(await linkChoiceOf(page, 'bitcoin')))
      const lines = await page.locator('.ls-line').evaluateAll((each) => each.map((line) => `${line.querySelector('.ls-name')?.textContent ?? ''} ${line.querySelector('.ls-text small')?.textContent ?? ''}`))
      check('the page lists the scheme with its choice in words', lines.includes('bitcoin: Open through Orivon'), JSON.stringify(lines))
      check('and marks Open through Orivon as the one in use', await choiceInUse(await showScheme(page, 'bitcoin')) === 'Open through Orivon')
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

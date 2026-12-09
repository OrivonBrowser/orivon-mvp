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
import { choiceInUse, linkChoiceOf, reloaded, schemeLines, showScheme } from '../../../../test/integrations/link-scheme-support.js'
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
      const listed = async (): Promise<boolean> => (await schemeLines(page)).includes('bitcoin: Open through Orivon')
      check('the page lists the scheme with its choice in words', await waitFor(listed), JSON.stringify(await schemeLines(page)))
      check('and marks Open through Orivon as the one in use', await choiceInUse(await showScheme(page, 'bitcoin')) === 'Open through Orivon')
      // The choice is the build's own, held by main: a page drawn again from it reads the same.
      await reloaded(page)
      check('after a reload the page lists the scheme with its choice still', await waitFor(listed), JSON.stringify(await schemeLines(page)))
      check('and main still holds Open through Orivon for it, opened by the same row', (await linkChoiceOf(page, 'bitcoin'))?.current === 'orivon' && ((await linkChoiceOf(page, 'bitcoin'))?.openers.some((opener) => opener.name === LINKS_NAME) ?? false))
      check('and the choice in use is still Open through Orivon', await choiceInUse(await showScheme(page, 'bitcoin')) === 'Open through Orivon')
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

// A folder loaded as an unpacked integration whose manifest then changes entries, through the real shell: a name resolver that uses a code its folder defines is loaded alone and reads
// as needing a provider; the folder then gains the standard that defines the code and the node that answers it, and Reload asks the install question for the two and counts all three, the
// card says what was added, and the resolver reads Working; Reload again changes nothing; the folder then drops the two, and Reload asks whether to remove them, says it removed them, and
// the resolver is left needing a provider. The folder is made fresh in a temporary directory from the resolver and calculator fixtures of test/apps/integrations/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-unpacked-reload-entries.test.ts
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { openPlace, rowNamed } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { CALC_RESOLVER, addButton, calcCodeAt, cardButton, cardOf, openQuestion, openUnpacked, readCard, resolverFolderFiles, siteFolder, turnSwitch } from '../support/unpacked-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = 480_000
const SOURCE_FACT = 'Source: a folder on this computer, loaded for testing. No site publishes it.'

it('reloads a folder that gained a standard and a node, asks for the two, and the resolver it held becomes Working; removes the two once the person says so', async () => {
  const folder = siteFolder('calc-site', { 'index.html': '<!doctype html><title>calc</title>' })
  const code = calcCodeAt(folder.host)
  folder.put(resolverFolderFiles(folder.host, false))
  const { app, chrome } = await launchShell()
  try {
    await runPhase('unpacked reload entries', async (check) => {
      await stubNativeDialogs(app, { open: [folder.path] })
      await turnSwitch(app, chrome, true)
      const page = await openUnpacked(app, chrome)
      const stateOf = async (): Promise<string> => (await readCard(cardOf(page, 'calc-site'))).state
      const lastOf = async (): Promise<string> => (await readCard(cardOf(page, 'calc-site'))).last
      const resolverHealth = async (): Promise<string> => {
        await openPlace(page, 'Name resolution')
        const row = rowNamed(page, CALC_RESOLVER).first()
        await row.waitFor({ state: 'attached' })
        return (await row.locator('.row-health').textContent().catch(() => null)) ?? ''
      }

      // (a) The resolver alone is added, and reads as needing a provider of the code its folder defines.
      await addButton(page).click()
      const first = await readQuestion(await openQuestion(app, page))
      check(`(a) the install question names the folder and one integration (${first.title})`, first.title.includes('calc-site') && first.title.includes(CALC_RESOLVER))
      await answerQuestion(app, 'Add to browser')
      check('(a) the card says one integration is loaded', await waitFor(async () => await cardOf(page, 'calc-site').count() === 1 && await stateOf() === 'Loaded 1 integration', 60_000))
      check(`(a) the resolver needs a provider of ${code}`, await waitFor(async () => (await resolverHealth()).includes(`Needs setup: no provider of ${code}`), 60_000))

      // (b) The folder gains the standard and the node: the card says it is not as loaded, and Reload asks for those two alone.
      folder.put(resolverFolderFiles(folder.host, true))
      await openPlace(page, 'Unpacked')
      check('(b) the card says the folder changed since it was loaded', await waitFor(async () => await stateOf() === 'Changed since the last load'))
      await cardButton(cardOf(page, 'calc-site'), 'Reload').click()
      const gained = await readQuestion(await openQuestion(app, page))
      check(`(b) the question asks to add two integrations from the folder (${gained.title})`, gained.title === 'Add 2 integrations from the folder calc-site to your browser?')
      check(`(b) it says nobody publishes the files (${JSON.stringify(gained.facts)})`, gained.facts[0] === SOURCE_FACT)
      await answerQuestion(app, 'Add to browser')
      check('(b) the card counts the three integrations the folder holds', await waitFor(async () => await stateOf() === 'Loaded 3 integrations', 90_000))
      check(`(b) it says what was added (${await lastOf()})`, await waitFor(async () => await lastOf() === 'Added Calculator node standard and Calculator node.'))
      check(`(b) the resolver reads Working now (${await resolverHealth()})`, await waitFor(async () => (await resolverHealth()) === 'Working', 90_000))
      await openPlace(page, 'Unpacked')

      // (c) Nothing changed: said, and nothing asked.
      await cardButton(cardOf(page, 'calc-site'), 'Reload').click()
      check('(c) the card says nothing changed', await waitFor(async () => await lastOf() === 'Nothing changed since the last load'))
      check('(c) no question was asked and the count is the same', await questionGone(app) && await stateOf() === 'Loaded 3 integrations')

      // (d) The folder drops the two: Reload asks whether to remove them, and removes them on Remove.
      folder.put(resolverFolderFiles(folder.host, false))
      await cardButton(cardOf(page, 'calc-site'), 'Reload').click()
      const dropped = await readQuestion(await openQuestion(app, page))
      check(`(d) the question asks to remove the two (${dropped.title})`, dropped.title === 'Remove 2 integrations from your browser?')
      check(`(d) it names them and says what removing does (${dropped.message})`, dropped.message === 'The folder calc-site no longer declares Calculator node standard and Calculator node. Reloading removes them from your browser, and what they were allowed with them.')
      check(`(d) its buttons keep or remove (${JSON.stringify(dropped.buttons)})`, JSON.stringify(dropped.buttons) === JSON.stringify(['Keep them', 'Remove']))
      await answerQuestion(app, 'Remove')
      check('(d) the card counts the one integration left', await waitFor(async () => await stateOf() === 'Loaded 1 integration', 90_000))
      check(`(d) it says what was removed (${await lastOf()})`, await waitFor(async () => await lastOf() === 'Removed Calculator node standard and Calculator node.'))
      check('(d) the resolver needs a provider again', await waitFor(async () => (await resolverHealth()).includes(`Needs setup: no provider of ${code}`), 90_000))

      check('(e) no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
    folder.dispose()
  }
}, TEST_TIMEOUT_MS)

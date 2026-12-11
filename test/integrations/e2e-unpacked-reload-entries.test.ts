// A folder loaded as an unpacked integration whose manifest then changes entries, through the real shell: the folder is loaded with the standard that defines a code of its own name; it
// then gains a name resolver that uses the code (a resolver is refused a code that a standard of the same step defines, so the standard is loaded first), and Reload asks the install question
// for the resolver, the card says what was added, and the resolver reads as needing a provider; the folder then gains the node that answers the code, and Reload asks for it and counts all
// three, and the resolver reads Working; Reload again changes nothing; the folder then drops the node, and Reload asks whether to remove it, says it removed it, and the resolver is left needing
// a provider. The folder is made fresh in a temporary directory from the resolver and calculator fixtures of test/apps/integrations/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-unpacked-reload-entries.test.ts
import { afterAll, expect, it } from 'vitest'
import { COMPONENT_NODE_STANDARD } from '../apps/integrations/component-node/site.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { openPlace, rowNamed } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { CALC_RESOLVER, addButton, calcCodeAt, calcFolderFiles, cardButton, cardOf, openQuestion, openUnpacked, readCard, siteFolder, turnSwitch } from '../support/unpacked-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = 480_000
const SOURCE_FACT = 'Source: a folder on this computer, loaded for testing. No site publishes it.'

/** What a resolver that uses a code nothing answers reads as lacking: the wait words of the standard the folder defines for the code, which the row says after "no" with the leading "your" left out. */
const lackOf = (host: string): string => `no ${(JSON.parse(new TextDecoder().decode(calcFolderFiles(host, 'standard')[COMPONENT_NODE_STANDARD] as Uint8Array)) as { waitWords: string }).waitWords.replace(/^your /, '')}`

it('reloads a folder that gained a resolver and then a node, asks for each, and the resolver becomes Working; removes the node once the person says so', async () => {
  const folder = siteFolder('calc-site', { 'index.html': '<!doctype html><title>calc</title>' })
  const code = calcCodeAt(folder.host)
  const lack = lackOf(folder.host)
  folder.put(calcFolderFiles(folder.host, 'standard'))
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

      // (a) The standard that defines the folder's code is added alone.
      await addButton(page).click()
      const first = await readQuestion(await openQuestion(app, page))
      check(`(a) the install question names the folder and the standard (${first.title})`, first.title === 'Add "Calculator node standard" from the folder calc-site to your browser?')
      await answerQuestion(app, 'Add to browser')
      check('(a) the card says one integration is loaded', await waitFor(async () => await cardOf(page, 'calc-site').count() === 1 && await stateOf() === 'Loaded 1 integration', 60_000))

      // (b) The folder gains the resolver: Reload asks for it alone, and it reads as needing a provider of the code the standard defines.
      folder.put(calcFolderFiles(folder.host, 'resolver'))
      await openPlace(page, 'Unpacked')
      check('(b) the card says the folder changed since it was loaded', await waitFor(async () => await stateOf() === 'Changed since the last load'))
      await cardButton(cardOf(page, 'calc-site'), 'Reload').click()
      const withResolver = await readQuestion(await openQuestion(app, page))
      check(`(b) the question asks to add the resolver from the folder (${withResolver.title})`, withResolver.title === `Add "${CALC_RESOLVER}" from the folder calc-site to your browser?`)
      check(`(b) it says nobody publishes the files (${JSON.stringify(withResolver.facts)})`, withResolver.facts[0] === SOURCE_FACT)
      await answerQuestion(app, 'Add to browser')
      check('(b) the card counts the two integrations the folder holds', await waitFor(async () => await stateOf() === 'Loaded 2 integrations', 90_000))
      check(`(b) it says what was added (${await lastOf()})`, await waitFor(async () => await lastOf() === `Added ${CALC_RESOLVER}.`))
      check(`(b) the resolver needs setup and says "${lack}", the words of the standard that defines ${code}`, await waitFor(async () => (await resolverHealth()).includes(`Needs setup: ${lack}`), 60_000))
      await openPlace(page, 'Unpacked')

      // (c) The folder gains the node that answers the code: Reload asks for it alone, and the resolver reads Working.
      folder.put(calcFolderFiles(folder.host, 'node'))
      await cardButton(cardOf(page, 'calc-site'), 'Reload').click()
      const gained = await readQuestion(await openQuestion(app, page))
      check(`(c) the question asks to add the node from the folder (${gained.title})`, gained.title === 'Add "Calculator node" from the folder calc-site to your browser?')
      check(`(c) it says nobody publishes the files (${JSON.stringify(gained.facts)})`, gained.facts[0] === SOURCE_FACT)
      await answerQuestion(app, 'Add to browser')
      check('(c) the card counts the three integrations the folder holds', await waitFor(async () => await stateOf() === 'Loaded 3 integrations', 90_000))
      check(`(c) it says what was added (${await lastOf()})`, await waitFor(async () => await lastOf() === 'Added Calculator node.'))
      check(`(c) the resolver reads Working now (${await resolverHealth()})`, await waitFor(async () => (await resolverHealth()) === 'Working', 90_000))
      await openPlace(page, 'Unpacked')

      // (d) Nothing changed: said, and nothing asked.
      await cardButton(cardOf(page, 'calc-site'), 'Reload').click()
      check('(d) the card says nothing changed', await waitFor(async () => await lastOf() === 'Nothing changed since the last load'))
      check('(d) no question was asked and the count is the same', await questionGone(app) && await stateOf() === 'Loaded 3 integrations')

      // (e) The folder drops the node: Reload asks whether to remove it, and removes it on Remove.
      folder.put(calcFolderFiles(folder.host, 'resolver'))
      await cardButton(cardOf(page, 'calc-site'), 'Reload').click()
      const dropped = await readQuestion(await openQuestion(app, page))
      check(`(e) the question asks to remove the node (${dropped.title})`, dropped.title === 'Remove Calculator node from your browser?')
      check(`(e) it names it and says what removing does (${dropped.message})`, dropped.message === 'The folder calc-site no longer declares Calculator node. Reloading removes it from your browser, and what it was allowed with it.')
      check(`(e) its buttons keep or remove (${JSON.stringify(dropped.buttons)})`, JSON.stringify(dropped.buttons) === JSON.stringify(['Keep it', 'Remove']))
      await answerQuestion(app, 'Remove')
      check('(e) the card counts the two integrations left', await waitFor(async () => await stateOf() === 'Loaded 2 integrations', 90_000))
      check(`(e) it says what was removed (${await lastOf()})`, await waitFor(async () => await lastOf() === 'Removed Calculator node.'))
      check(`(e) the resolver needs setup again and says "${lack}"`, await waitFor(async () => (await resolverHealth()).includes(`Needs setup: ${lack}`), 90_000))

      check('(f) no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
    folder.dispose()
  }
}, TEST_TIMEOUT_MS)

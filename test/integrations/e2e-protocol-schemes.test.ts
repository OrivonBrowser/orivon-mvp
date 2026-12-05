// What a protocol that serves several schemes asks before it takes them, in the real shell. A site that lists more schemes than the
// question can name is turned away before anyone is asked; a site that lists eight has every scheme named in the question, the fifth
// included; a scheme whose links a program of the system opens now (`tg`, given to the test build in place of the machine's own
// table) is added idle and asked about alone, so the question says its links would open in the browser instead; and one the system
// cannot say anything about (`zoommtg`) is held the same way, as an app on this computer. The sites are the fixtures of
// test/apps/integrations/fixture-protocol/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-schemes.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { shoot } from '../support/auth-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { openFromIndex, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { rowIds, startInstall } from './install-seam-support.js'
import { addedGrants, installedOutcomes, protocolRows } from './protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 600_000
const SITE_MANY = 'fixmany.eth'
const SITE_OVER = 'fixover.eth'
const NAME_MANY = 'Many schemes protocol'
/** How a question names the row: with the site that offered it. */
const SHOWN_MANY = `${NAME_MANY} (${SITE_MANY})`
/** Eight schemes: the fifth, `tg`, is one a program of the system opens the links of, and the sixth, `zoommtg`, one the system cannot be asked about. */
const SCHEMES = ['fixproto', 'fixdocs', 'fixwiki', 'fixmedia', 'tg', 'zoommtg', 'steamgames', 'fixlast']
const HELD = 'tg'
const SYSTEM_APP = 'Telegram Desktop'
const UNKNOWN = 'zoommtg'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:protocol-install-names-every-scheme-and-asks-before-taking-links] a protocol names every scheme in the install question, is refused over the bound, and asks before taking the links of a scheme a program opens or the system cannot say about', async () => {
  await runPhase('protocol-schemes', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({
        many: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.many.example', protocolName: NAME_MANY, schemes: SCHEMES })),
        over: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.over.example', protocolName: NAME_MANY, schemes: [...SCHEMES, 'fixninth'] }))
      }, {})
      app = await launchPhase(rig, { names: { [SITE_MANY]: 'many', [SITE_OVER]: 'over' }, owners: ownedByPublisher(SITE_MANY, SITE_OVER), env: { ORIVON_TEST_SYSTEM_LINK_APPS: `${HELD}=${SYSTEM_APP},${UNKNOWN}=?` } })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. a site that lists nine schemes is turned away before anyone is asked, and leaves nothing ----
      await startInstall(app, `https://${SITE_OVER}`)
      const over = (await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)) ? (await installedOutcomes(app))[0] : undefined
      const reason = over?.refusals?.[0]
      check(`the install is refused for the number of schemes (${JSON.stringify(over)})`, over?.outcome === 'refused' && over.refusals?.length === 1 && reason?.code === 'too-many-schemes')
      check(`the words give the count and the most (${reason?.words})`, reason?.words === `${NAME_MANY} lists 9 address schemes, and an integration may list at most 8, so that the question that asks about them can name each one.`)
      check('nobody was asked, and nothing was written', await questionGone(app) && rowIds(userData).length === 0 && addedGrants(userData).length === 0)

      // ---- 2. a site that lists eight: the question names every one of them ----
      await startInstall(app, `https://${SITE_MANY}`)
      const adding = await waitQuestion(app, 90_000)
      await adding.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(adding)
      const words = JSON.stringify([asked.choices, asked.message, asked.detail])
      const unnamed = SCHEMES.filter((scheme) => !words.includes(`${scheme}://`))
      check(`every scheme is named in the question, the hidden fifth included (${unnamed.join(', ')} missing)`, unnamed.length === 0 && words.includes('fixlast:// addresses in your browser'))
      await shoot(app, chrome, adding, 'protocol-schemes-install')
      await answerQuestion(app, 'Add to browser')

      // ---- 3. the scheme a program of the system opens is asked about alone, and Keep leaves its links where they are ----
      const holding = await waitQuestion(app, 90_000)
      await holding.waitForSelector('.q:not(.arming)')
      const links = await readQuestion(holding)
      check(`the question names the scheme and says its links would open in the browser (${JSON.stringify([links.title, links.message])})`,
        links.title === `Open ${HELD}: links in the browser with ${SHOWN_MANY}?` && links.message.includes(`${HELD}: links open in ${SYSTEM_APP}`) && links.message.includes('in the browser'))
      check(`its first button keeps the links and the second takes two presses (${JSON.stringify(links.buttons)})`, links.buttons.join() === `Keep links as they are,Open with ${SHOWN_MANY}` && links.doubleNote !== '' && links.warning)
      await shoot(app, chrome, holding, 'protocol-schemes-links')
      await answerQuestion(app, 'Keep links as they are')

      // ---- 3b. a scheme the system cannot be asked about is held as an app on this computer, and asked about the same way ----
      const unknown = await waitQuestion(app, 90_000)
      await unknown.waitForSelector('.q:not(.arming)')
      const cannotSay = await readQuestion(unknown)
      check(`the question names the scheme and an app on this computer (${JSON.stringify([cannotSay.title, cannotSay.message])})`,
        cannotSay.title === `Open ${UNKNOWN}: links in the browser with ${SHOWN_MANY}?` && cannotSay.message.includes(`${UNKNOWN}: links open in an app on this computer`))
      await shoot(app, chrome, unknown, 'protocol-schemes-unknown')
      await answerQuestion(app, 'Keep links as they are')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 2, 90_000)).toBe(true)
      const rows = protocolRows(userData).filter(([name]) => name === NAME_MANY)
      check(`the six others are in use and ${HELD} and ${UNKNOWN} wait idle (${JSON.stringify(rows)})`, JSON.stringify(rows) === JSON.stringify(SCHEMES.map((scheme) => [NAME_MANY, scheme, scheme === HELD || scheme === UNKNOWN ? 'idle' : 'on'])))
      check('nobody else was asked', await questionGone(app))

      // ---- 4. choosing it on the page asks again, and the second press of the other button takes the links ----
      const page = await openIntegrations(app, chrome)
      await openFromIndex(page, 'Protocols')
      const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: new RegExp(`^${HELD}:// addresses$`) }) })
      await group.getByRole('button', { name: `Make ${NAME_MANY} the default` }).click()
      const again = await waitQuestion(app)
      await again.waitForSelector('.q:not(.arming)')
      check('the same question is asked when the person chooses it on the page', (await readQuestion(again)).title === `Open ${HELD}: links in the browser with ${SHOWN_MANY}?`)
      await answerQuestion(app, 'Keep links as they are')
      check('the page says the links stay as they were', await waitFor(async () => await page.getByText(`${HELD}: links stay with ${SYSTEM_APP}`).isVisible().catch(() => false), 20_000))
      check(`and ${HELD} is still idle`, protocolRows(userData).some(([, key, state]) => key === HELD && state === 'idle'))
      await group.getByRole('button', { name: `Make ${NAME_MANY} the default` }).click()
      await waitQuestion(app)
      await answerQuestion(app, `Open with ${SHOWN_MANY}`)
      check(`${HELD} is in use once the second button was pressed twice (${JSON.stringify(protocolRows(userData))})`, await waitFor(() => protocolRows(userData).some(([, key, state]) => key === HELD && state === 'on'), 20_000))

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

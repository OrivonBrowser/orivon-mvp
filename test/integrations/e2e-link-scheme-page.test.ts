// The Link schemes page of Settings, Integrations: the schemes at the left each with its choice in words, the chosen scheme at the right with the
// three choices as a radio group, and the PATH strip over both. Each choice is made from the page, with the mouse and with the arrow keys, and read
// back from what main holds and from the page after it is loaded again. NOTHING LAUNCHES: no link is clicked, and the system's app is never reached.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-link-scheme-page.test.ts
import type { Locator, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { appManifest, grantApp, startAppServer, type AppServer } from '../app-behaviours/app-behaviour-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { entryPath, installedRow, installRow, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { isPacketRow } from '../support/preinstalled-packets.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { choiceInUse, choiceRadio, LINK_APP_ID, LINK_APP_NAME, linkAppRoutes, linkChoiceOf, pathWords, reloaded, schemeLines, showScheme } from './link-scheme-support.js'

/** The schemes this spec decides the choice of: the page lists the others a row the build adds declares, which this spec reads from the list main sends and holds as they were, and another spec proves. */
const OWN = ['magnet', 'nostr', 'mailto']
const isOwn = (line: string): boolean => OWN.some((scheme) => line.startsWith(`${scheme}:`))
const nameOf = (line: string): string => line.slice(0, line.indexOf(' '))
const LINK_APP: Integration = { type: 'link-scheme', id: LINK_APP_ID, name: LINK_APP_NAME, schemes: ['magnet'] }

let linkApp: AppServer
beforeAll(async () => {
  linkApp = await startAppServer(linkAppRoutes('magnet'))
})
afterAll(async () => {
  await linkApp.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The schemes a link-scheme row the build adds at a profile's first start declares, each once and but the ones this spec decides, read from the list main sends the page, so a row added to the build is expected with no change here. */
async function packetSchemes (page: Page): Promise<string[]> {
  const list = await page.evaluate(async () => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'list' })) as { rows: Array<{ id: string, key: string, type: string, builtIn: boolean }> }
  const declared = list.rows.filter((row) => row.type === 'link-scheme' && !row.builtIn && isPacketRow(row)).map((row) => row.key)
  return [...new Set(declared)].filter((scheme) => !OWN.includes(scheme)).sort()
}

it('the Link schemes page lists every scheme with its choice, makes each choice from the page, and holds it after a reload', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('the Link schemes page', async (check) => {
      await grantApp(app, linkApp.origin, { ...appManifest('page-link-app', { fs: { quotaBytes: 1024 }, protocols: ['magnet'] }), name: LINK_APP_NAME }, [{ capability: 'fs', patterns: [] }])
      await installRow(app, installedRow(LINK_APP, 'magnet', linkApp.origin))
      const page = await openIntegrations(app, chrome, '/type/link-scheme')
      await page.waitForSelector('#scheme-detail')

      // ---- the list of schemes: one line each, with the choice its links have now ----
      const lines = async (): Promise<string[]> => (await schemeLines(page)).filter(isOwn)
      const others = async (): Promise<string[]> => (await schemeLines(page)).filter((line) => !isOwn(line))
      const listed = (...each: string[]): string => JSON.stringify([...each].sort())
      check('every scheme is listed with its choice in words: each asks each time until an integration is chosen to open it', await waitFor(async () => JSON.stringify(await lines()) === listed('magnet: Ask each time', 'nostr: Ask each time', 'mailto: Ask each time')), JSON.stringify(await lines()))
      // The lines of every other scheme: exactly one for each scheme a row the build adds declares, and each reads the same after every load of the page, as this spec chooses nothing for them.
      const declared = (await packetSchemes(page)).map((scheme) => `${scheme}:`).sort()
      const sameNames = async (): Promise<boolean> => JSON.stringify((await others()).map(nameOf).sort()) === JSON.stringify(declared)
      check('no scheme is listed but the ones this spec decides and one for each scheme a row the build adds declares', await waitFor(sameNames), `${JSON.stringify(await others())} against ${JSON.stringify(declared)}`)
      const startedWith = await others()
      const reload = async (): Promise<void> => {
        await reloaded(page)
        check('the lines of the other schemes read as they did before the load', await waitFor(async () => JSON.stringify(await others()) === JSON.stringify(startedWith)), `${JSON.stringify(await others())} against ${JSON.stringify(startedWith)}`)
      }
      check('the first scheme is the one chosen, and it is the one the address names once another is pressed', await page.locator('.ls-line[aria-current="true"] .ls-name').textContent() === 'magnet:')
      check('the PATH strip reads the chosen scheme: what is clicked, the choice and what happens', JSON.stringify(await pathWords(page)) === JSON.stringify(['magnet:', 'Ask each time', 'asks you where to open it']), JSON.stringify(await pathWords(page)))

      // ---- a scheme nothing opens: Open through Orivon cannot be picked, and says why ----
      const nostr = await showScheme(page, 'nostr')
      check('the address names the scheme pressed', await waitFor(() => page.url().includes('scheme=nostr')), page.url())
      const nostrOpen = choiceRadio(nostr, 'nostr', 'Open through Orivon')
      check('Open through Orivon is disabled for nostr: and says no integration opens it yet', await nostrOpen.isDisabled() && (await nostr.textContent() ?? '').includes('No integration opens nostr: links yet'))
      check('with Add from a site... in its place', await nostr.getByRole('button', { name: 'Add from a site\u2026' }).isVisible())
      await nostrOpen.click({ force: true })
      check('pressing it sends nothing', (await linkChoiceOf(page, 'nostr'))?.current === 'ask' && await choiceInUse(nostr) === 'Ask each time')

      // ---- magnet: Open through Orivon, with the integration that opens it named and linked to its own page ----
      let magnet = await showScheme(page, 'magnet')
      check('magnet: marks Ask each time as the one in use', await choiceInUse(magnet) === 'Ask each time')
      check('Open through Orivon already names the integration that would open the links', await waitFor(async () => (await magnet.locator('.ls-ix-name').allTextContents()).join() === LINK_APP_NAME))
      await choiceRadio(magnet, 'magnet', 'Open through Orivon').click()
      const row = (await linkChoiceOf(page, 'magnet'))?.openers[0]
      check('main holds Open through Orivon, naming the one integration that opens magnet:', await waitFor(async () => (await linkChoiceOf(page, 'magnet'))?.current === 'orivon') && row?.name === LINK_APP_NAME, JSON.stringify(await linkChoiceOf(page, 'magnet')))
      check('the page marks it in use and the PATH strip says the integration opens it', await waitFor(async () => await choiceInUse(await showScheme(page, 'magnet')) === 'Open through Orivon' && JSON.stringify(await pathWords(page)) === JSON.stringify(['magnet:', 'Open through Orivon', `opens in ${LINK_APP_NAME}`])), JSON.stringify(await pathWords(page)))
      magnet = await showScheme(page, 'magnet')
      const own = await magnet.locator('.ls-ix-name').getAttribute('href')
      check('the integration is a link to its own page', own?.endsWith(entryPath(row?.id ?? '')) === true, String(own))
      await reload()
      check('after a reload the address still names magnet:', page.url().includes('scheme=magnet'), page.url())
      check('the choice read back after the reload is Open through Orivon', await choiceInUse(await showScheme(page, 'magnet')) === 'Open through Orivon' && (await linkChoiceOf(page, 'magnet'))?.current === 'orivon')
      check('and the list says it', (await lines()).includes('magnet: Open through Orivon'), JSON.stringify(await lines()))

      // ---- Don't open through Orivon ----
      magnet = await showScheme(page, 'magnet')
      await choiceRadio(magnet, 'magnet', 'Don\'t open through Orivon').click()
      check('main holds the system choice', await waitFor(async () => (await linkChoiceOf(page, 'magnet'))?.current === 'system'))
      check('the PATH strip says the link opens in the system\'s app', await waitFor(async () => JSON.stringify(await pathWords(page)) === JSON.stringify(['magnet:', 'Don\'t open through Orivon', 'opens in your system\'s app'])), JSON.stringify(await pathWords(page)))
      await reload()
      check('after a reload Don\'t open through Orivon is the choice in use', await choiceInUse(await showScheme(page, 'magnet')) === 'Don\'t open through Orivon' && (await linkChoiceOf(page, 'magnet'))?.current === 'system')

      // ---- Ask each time ----
      magnet = await showScheme(page, 'magnet')
      await choiceRadio(magnet, 'magnet', 'Ask each time').click()
      check('main holds Ask each time again', await waitFor(async () => (await linkChoiceOf(page, 'magnet'))?.current === 'ask'))
      await reload()
      check('after a reload Ask each time is the choice in use, and the PATH strip says the browser asks', await choiceInUse(await showScheme(page, 'magnet')) === 'Ask each time' && JSON.stringify(await pathWords(page)) === JSON.stringify(['magnet:', 'Ask each time', 'asks you where to open it']))

      // ---- the arrow keys move the choice, as they move a radio group ----
      const radio: Locator = choiceRadio(await showScheme(page, 'magnet'), 'magnet', 'Ask each time')
      await radio.focus()
      await page.keyboard.press('ArrowDown')
      check('ArrowDown makes the next choice', await waitFor(async () => (await linkChoiceOf(page, 'magnet'))?.current === 'orivon'))
      check('and gives it the keyboard', await waitFor(async () => (await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')) === 'Open through Orivon for magnet:'), await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''))
      await page.keyboard.press('ArrowDown')
      check('ArrowDown again makes Don\'t open through Orivon', await waitFor(async () => (await linkChoiceOf(page, 'magnet'))?.current === 'system'))
      await page.keyboard.press('ArrowUp')
      check('ArrowUp goes back to Open through Orivon', await waitFor(async () => (await linkChoiceOf(page, 'magnet'))?.current === 'orivon'))

      // ---- a scheme no integration opens takes the other two choices from the page, and the arrow keys step past the one it cannot ----
      const mail = await showScheme(page, 'mailto')
      await choiceRadio(mail, 'mailto', 'Ask each time').focus()
      await page.keyboard.press('ArrowDown')
      check('from Ask each time the arrow goes past the disabled choice to Don\'t open through Orivon', await waitFor(async () => (await linkChoiceOf(page, 'mailto'))?.current === 'system'), JSON.stringify(await linkChoiceOf(page, 'mailto')))
      await reload()
      check('and the list reads each scheme\'s own choice after the reload', JSON.stringify(await lines()) === listed('magnet: Open through Orivon', 'nostr: Ask each time', 'mailto: Don\'t open through Orivon'), JSON.stringify(await lines()))
      check('and every line of the list is the one of the scheme\'s own choice, or the one it started with', JSON.stringify(await schemeLines(page)) === listed('magnet: Open through Orivon', 'nostr: Ask each time', 'mailto: Don\'t open through Orivon', ...startedWith), JSON.stringify(await schemeLines(page)))
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

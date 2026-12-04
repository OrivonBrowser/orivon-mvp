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
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { choiceInUse, choiceRadio, linkChoiceOf, pathWords, showScheme } from './link-scheme-support.js'

const TORRENT: Integration = { type: 'link-scheme', id: 'torrent', name: 'Torrent', schemes: ['magnet'] }
const HTML = 'text/html; charset=utf-8'
const JS = 'text/javascript'

let torrent: AppServer
beforeAll(async () => {
  torrent = await startAppServer({ '/': { type: HTML, body: '<!doctype html><title>torrent</title><body>torrent<script src="/app.js"></script></body>' }, '/app.js': { type: JS, body: 'window.__links = []\n' } })
})
afterAll(async () => {
  await torrent.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page after a load of its own, drawn again from what main holds. */
async function reloaded (page: Page): Promise<void> {
  await page.reload()
  await page.waitForLoadState('load')
  await page.waitForSelector('#scheme-detail')
}

it('the Link schemes page lists every scheme with its choice, makes each choice from the page, and holds it after a reload', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('the Link schemes page', async (check) => {
      await grantApp(app, torrent.origin, { ...appManifest('page-torrent', { fs: { quotaBytes: 1024 }, protocols: ['magnet'] }), name: 'Torrent' }, [{ capability: 'fs', patterns: [] }])
      await installRow(app, installedRow(TORRENT, 'magnet', torrent.origin))
      const page = await openIntegrations(app, chrome, '/type/link-scheme')
      await page.waitForSelector('#scheme-detail')

      // ---- the list of schemes: one line each, with the choice its links have now ----
      const lines = async (): Promise<string[]> => (await page.locator('.ls-line').evaluateAll((each) => each.map((line) => `${line.querySelector('.ls-name')?.textContent ?? ''} ${line.querySelector('.ls-text small')?.textContent ?? ''}`))).sort()
      const listed = (...each: string[]): string => JSON.stringify([...each].sort())
      check('every scheme is listed with its choice in words (bitcoin: opens through the wallet package\'s links row the build chooses; the others ask each time until an integration is chosen)', await waitFor(async () => JSON.stringify(await lines()) === listed('magnet: Ask each time', 'nostr: Ask each time', 'mailto: Ask each time', 'bitcoin: Open through Orivon')), JSON.stringify(await lines()))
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
      check('Open through Orivon already names the integration that would open the links', await waitFor(async () => (await magnet.locator('.ls-ix-name').allTextContents()).join() === 'Torrent'))
      await choiceRadio(magnet, 'magnet', 'Open through Orivon').click()
      const row = (await linkChoiceOf(page, 'magnet'))?.openers[0]
      check('main holds Open through Orivon, naming the one integration that opens magnet:', await waitFor(async () => (await linkChoiceOf(page, 'magnet'))?.current === 'orivon') && row?.name === 'Torrent', JSON.stringify(await linkChoiceOf(page, 'magnet')))
      check('the page marks it in use and the PATH strip says the integration opens it', await waitFor(async () => await choiceInUse(await showScheme(page, 'magnet')) === 'Open through Orivon' && JSON.stringify(await pathWords(page)) === JSON.stringify(['magnet:', 'Open through Orivon', 'opens in Torrent'])), JSON.stringify(await pathWords(page)))
      magnet = await showScheme(page, 'magnet')
      const own = await magnet.locator('.ls-ix-name').getAttribute('href')
      check('the integration is a link to its own page', own?.endsWith(entryPath(row?.id ?? '')) === true, String(own))
      await reloaded(page)
      check('after a reload the address still names magnet:', page.url().includes('scheme=magnet'), page.url())
      check('the choice read back after the reload is Open through Orivon', await choiceInUse(await showScheme(page, 'magnet')) === 'Open through Orivon' && (await linkChoiceOf(page, 'magnet'))?.current === 'orivon')
      check('and the list says it', (await lines()).includes('magnet: Open through Orivon'), JSON.stringify(await lines()))

      // ---- Don't open through Orivon ----
      magnet = await showScheme(page, 'magnet')
      await choiceRadio(magnet, 'magnet', 'Don\'t open through Orivon').click()
      check('main holds the system choice', await waitFor(async () => (await linkChoiceOf(page, 'magnet'))?.current === 'system'))
      check('the PATH strip says the link opens in the system\'s app', await waitFor(async () => JSON.stringify(await pathWords(page)) === JSON.stringify(['magnet:', 'Don\'t open through Orivon', 'opens in your system\'s app'])), JSON.stringify(await pathWords(page)))
      await reloaded(page)
      check('after a reload Don\'t open through Orivon is the choice in use', await choiceInUse(await showScheme(page, 'magnet')) === 'Don\'t open through Orivon' && (await linkChoiceOf(page, 'magnet'))?.current === 'system')

      // ---- Ask each time ----
      magnet = await showScheme(page, 'magnet')
      await choiceRadio(magnet, 'magnet', 'Ask each time').click()
      check('main holds Ask each time again', await waitFor(async () => (await linkChoiceOf(page, 'magnet'))?.current === 'ask'))
      await reloaded(page)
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
      await reloaded(page)
      check('and the list reads each scheme\'s own choice after the reload', JSON.stringify(await lines()) === listed('magnet: Open through Orivon', 'nostr: Ask each time', 'mailto: Don\'t open through Orivon', 'bitcoin: Open through Orivon'), JSON.stringify(await lines()))
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

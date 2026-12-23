// Make default on Integrations > Tunnel sets the Default tunnel, the value Settings > Tunnels sets (`network.route.kind`), for a built-in row and for an installed tunnel alike, and a change
// on either page shows on the other. The installed tunnel is a folder loaded from this computer (test/apps/integrations/relay-tunnel/). For each kind of row the spec presses Make default
// and reads what changed: the saved setting, the Default tunnel in Settings, the chip and the health words on each row, and the tunnels the tunnel button offers for the whole browser. An installed
// tunnel asks first, in the words Settings asks; a cancelled question changes nothing. Then Settings chooses each tunnel and the rows follow. SOCKS5 is accepted with no proxy set on both pages.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-tunnel-make-default.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { refusingRelayTunnelSiteFiles } from '../apps/integrations/relay-tunnel/refusing-site.mjs'
import { assertNoElectronSurvivors, profileDirOf } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { activeTabInfo, delay, waitFor } from '../support/smoke-helpers.mjs'
import { addButton, cardOf, openQuestion, openUnpacked, siteFolder, turnSwitch } from '../support/unpacked-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const NYM = 'Nym mixnet'
const SOCKS5 = 'Your own SOCKS5 address'
const RELAY = 'Refusing relay'
const DEFAULT = 'DEFAULT'
const MAKE = 'Make default'

interface Seen {
  /** `network.route.kind` as the settings file holds it: nothing while it is the default, Nym. */
  readonly saved: unknown
  /** The choice Settings shows under Default tunnel. */
  readonly settings: string
  /** Each row of the Tunnel list: its chip (DEFAULT, or the button it offers) and its health words. */
  readonly rows: Readonly<Record<string, { readonly chip: string, readonly health: string }>>
  /** The tunnels the tunnel button offers for the whole browser. */
  readonly offered: readonly string[]
}

it('[tunnel-make-default] Make default sets the Default tunnel Settings shows, for the proxy row and an installed tunnel, and Settings sets what the rows show', async () => {
  const web = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>plain</title><body>plain</body>') })
  await new Promise<void>((resolve) => { web.listen(0, '127.0.0.1', resolve) })
  // A name no tunnel is asked for, resolved to this machine: the tunnel button needs a page that is not a loopback address.
  const address = `http://plain.test:${String((web.address() as AddressInfo).port)}/`
  const folder = siteFolder('make-default-relay', refusingRelayTunnelSiteFiles())
  const { app, chrome } = await launchShell({ args: ['--host-resolver-rules=MAP plain.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  try {
    await runPhase('tunnel make default', async (check) => {
      const saved = (): unknown => {
        try { return (JSON.parse(readFileSync(join(profileDirOf(app) as string, 'settings.json'), 'utf8')) as { values?: Record<string, unknown> }).values?.['network.route.kind'] } catch { return undefined }
      }
      const settingsSelect = async (): Promise<string> => {
        const page = await openSettings(app, chrome, '/tunnels')
        await page.waitForSelector('#row-route-kind select')
        return await page.locator('#row-route-kind select').inputValue()
      }
      const rowsOf = async (page: Page): Promise<Seen['rows']> => {
        const rows = await page.locator('.irow').evaluateAll((els) => els.map((row) => ({
          name: row.querySelector('a, .row-name')?.textContent ?? '?',
          chip: row.querySelector('.default-badge') !== null ? 'DEFAULT' : (row.querySelector('button.btn.small')?.textContent ?? 'none'),
          health: row.querySelector('.row-health')?.textContent ?? ''
        })))
        return Object.fromEntries(rows.map((row) => [row.name, { chip: row.chip, health: row.health }]))
      }
      /** The tunnels the button offers for the whole browser, read from its popup in the first tab. */
      const offered = async (): Promise<string[]> => {
        await chrome.click('.tab >> nth=0')
        await delay(500)
        await chrome.click('#tunnel-btn')
        await waitFor(() => app.windows().some((window) => window.url().includes('/site-info/') && !window.isClosed()))
        const list = app.windows().find((window) => window.url().includes('/site-info/') && !window.isClosed()) as Page
        await list.waitForSelector('#tunnel-switch-nym')
        await list.click('#tunnel-tab-browser')
        await delay(500)
        const ids = await list.locator('.tunnel-row[data-tunnel]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset['tunnel'] ?? '?'))
        await chrome.click('#tunnel-btn')
        await waitFor(() => !app.windows().some((window) => window.url().includes('/site-info/') && !window.isClosed()))
        await delay(300)
        return ids
      }
      const see = async (): Promise<Seen> => {
        const settings = await settingsSelect()
        const page = await openIntegrations(app, chrome, '/type/tunnel')
        await delay(800)
        const rows = await rowsOf(page)
        return { saved: saved(), settings, rows, offered: await offered() }
      }
      const press = async (name: string): Promise<Page> => {
        const page = await openIntegrations(app, chrome, '/type/tunnel')
        await delay(500)
        await page.locator('.irow', { hasText: name }).first().locator('button', { hasText: MAKE }).click()
        return page
      }
      /** Make default on Nym, which is an installed tunnel: asked about in the words Settings uses, then accepted. */
      const pressNym = async (): Promise<void> => {
        const page = await press(NYM)
        const asked = await readQuestion(await openQuestion(app, page))
        check('Make default on Nym asks what Orivon\'s own requests then depend on', asked.title === `Use ${NYM} as the default tunnel?` && asked.message.startsWith(`While all of Orivon's traffic goes through the default tunnel, Orivon's own requests depend on ${NYM}:`) && asked.buttons.join('|') === `Cancel|Use ${NYM}`, JSON.stringify(asked))
        await answerQuestion(app, `Use ${NYM}`)
      }
      const set = async (key: string, value: unknown): Promise<unknown> => {
        const settings = await openSettings(app, chrome, '/tunnels')
        return await settings.evaluate(async ([name, next]) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('settings', { type: 'set', key: name, value: next }), [key, value] as const)
      }
      /** The default is the setting, shown by Settings and by the one row that reads DEFAULT. */
      const isDefault = (seen: Seen, kind: string, row: string): boolean =>
        (seen.saved ?? 'nym') === kind && seen.settings === kind && Object.entries(seen.rows).every(([name, facts]) => (facts.chip === DEFAULT) === (name === row))

      // The first tab is on a plain page, so the tunnel button has a page to speak of.
      await clickAddressBarRetrying(chrome, address)
      await waitFor(async () => String((await activeTabInfo(chrome)).address ?? '') === address, 30_000)
      await stubNativeDialogs(app, { open: [folder.path] })
      await turnSwitch(app, chrome, true)
      const unpacked = await openUnpacked(app, chrome)
      await addButton(unpacked).click()
      await openQuestion(app, unpacked)
      await answerQuestion(app, 'Add to browser')
      check('the folder is loaded', await waitFor(async () => await cardOf(unpacked, 'make-default-relay').count() === 1, 60_000))

      const start = await see()
      check('at the start Nym is the Default tunnel, in Settings and on its row', start.settings === 'nym' && start.rows[NYM]?.chip === DEFAULT && start.rows[SOCKS5]?.chip === MAKE && start.rows[RELAY]?.chip === MAKE, JSON.stringify(start))
      check('a tunnel that is not the default says so, and the installed one is offered once it is added', start.rows[SOCKS5]?.health.includes('Not the one in use') === true && start.offered.length === 3, JSON.stringify(start))

      // The person's own proxy row: the setting is written, nothing is asked, and no proxy needs to be set first (Settings accepts that choice the same way).
      await press(SOCKS5)
      await delay(2_500)
      const socks5 = await see()
      check('Make default on SOCKS5, with no proxy set, writes the setting and Settings shows it', isDefault(socks5, 'socks5', SOCKS5) && socks5.rows[NYM]?.chip === MAKE, JSON.stringify(socks5))
      // Nym stays switched on, as every installed tunnel does, so it is still offered and its row does not read as unused.
      check('the row of the tunnel that is not the default no longer reads Default, and stays on', socks5.rows[NYM]?.health.includes('Not the one in use') !== true && socks5.offered.length === 3, JSON.stringify(socks5))
      await pressNym()
      await delay(2_500)
      const nym = await see()
      check('Make default on Nym writes the setting back', isDefault(nym, 'nym', NYM), JSON.stringify(nym))

      // An installed tunnel: asked first, in the words Settings uses, and a cancelled question changes nothing.
      const tunnelPage = await press(RELAY)
      const asked = await readQuestion(await openQuestion(app, tunnelPage))
      check('Make default on the installed tunnel asks what Orivon\'s own requests then depend on', asked.title === 'Use Refusing relay as the default tunnel?' && asked.message.startsWith('While all of Orivon\'s traffic goes through the default tunnel, Orivon\'s own requests depend on Refusing relay:') && asked.buttons.join('|') === 'Cancel|Use Refusing relay', JSON.stringify(asked))
      await answerQuestion(app, 'Cancel')
      await delay(1_500)
      const cancelled = await see()
      check('cancelling the question changes nothing', isDefault(cancelled, 'nym', NYM) && cancelled.rows[RELAY]?.chip === MAKE && cancelled.offered.length === 3, JSON.stringify(cancelled))
      await press(RELAY)
      await waitQuestion(app)
      await answerQuestion(app, 'Use Refusing relay')
      await delay(2_500)
      const relay = await see()
      const relayKey = String(relay.saved)
      check('accepting it makes the installed tunnel the Default tunnel in Settings and on its row, and the tunnel button offers it', /^t-[0-9a-f]{16}$/.test(relayKey) && isDefault(relay, relayKey, RELAY) && relay.rows[NYM]?.chip === MAKE && relay.offered.length === 3, JSON.stringify(relay))

      // Back to Nym while the other installed tunnel is switched on: it stays offered, as Settings leaves it.
      await pressNym()
      await delay(2_500)
      const back = await see()
      check('Make default on Nym while the installed tunnel is on makes Nym the default and leaves the installed tunnel offered', isDefault(back, 'nym', NYM) && back.rows[RELAY]?.chip === MAKE && back.rows[RELAY]?.health.includes('Not the one in use') !== true && back.offered.length === 3, JSON.stringify(back))

      // Settings is the other way to the same value, and the rows follow it.
      check('Settings accepts SOCKS5 with no proxy set', JSON.stringify(await set('network.route.kind', 'socks5')) === JSON.stringify({ ok: true }))
      const chosenSocks5 = await see()
      check('Settings choosing SOCKS5 makes its row the one that reads Default', isDefault(chosenSocks5, 'socks5', SOCKS5), JSON.stringify(chosenSocks5))
      check('Settings accepts the installed tunnel while it is switched on', JSON.stringify(await set('network.route.kind', relayKey)) === JSON.stringify({ ok: true }))
      const chosenRelay = await see()
      check('Settings choosing the installed tunnel makes its row the one that reads Default', isDefault(chosenRelay, relayKey, RELAY), JSON.stringify(chosenRelay))
      check('Settings choosing Nym makes its row the one that reads Default', JSON.stringify(await set('network.route.kind', 'nym')) === JSON.stringify({ ok: true }) && isDefault(await see(), 'nym', NYM))
    })
  } finally {
    await app.close().catch(() => {})
    folder.dispose()
    await new Promise<void>((resolve) => { web.close(() => { resolve() }); web.closeAllConnections() })
  }
}, 12 * QA_TEST_TIMEOUT_MS)

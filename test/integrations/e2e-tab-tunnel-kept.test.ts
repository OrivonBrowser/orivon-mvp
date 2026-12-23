// A tab that went through an installed tunnel keeps it until the tab closes, as the tunnel button's page says. The tunnel is a folder loaded from this computer (the named relay of
// test/apps/integrations/relay-tunnel/), the tab is given the choice `integration`, and a website under a name no resolver knows is opened in it: it arrives through the tunnel's
// own sockets and a decoy on the name's own address is never reached. Then the shell's own pages are opened (each in a tab of its own, never in the tab that shows the website), the
// person comes back to the website's tab, and the tunnel's folder is changed and reloaded from its card: after each, the website's tab still has its choice, is still in the tunnel's
// session, the next website typed into it still goes through the tunnel and the tunnel button still shows it lit.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-tab-tunnel-kept.test.ts
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { ThirdPartyTunnelSeam } from '../../src/main/dev/dev-third-party-tunnel.js'
import { namedRelayTunnelSiteFiles } from '../apps/integrations/relay-tunnel/named-site.mjs'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, stubNativeDialogs } from '../support/question-support.js'
import { activeTabInfo, tabIds, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { addButton, cardButton, cardOf, openQuestion, openUnpacked, showsBundle, siteFolder, turnSwitch, bundleHashOf } from '../support/unpacked-support.js'
import { seam } from './channel-support.js'
import { routesWithShared } from './third-party-tunnel-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const WEB = 'kept-site.test'
const FOLDER = 'kept-relay'
const TAB_TIMEOUT_MS = 60_000

interface Hosted { readonly port: number, readonly hits: () => number, readonly close: () => Promise<void> }

async function host (title: string): Promise<Hosted> {
  let hits = 0
  const server: Server = createServer((_request, response) => { hits += 1; response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${title}</title><body>${title}</body>`) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as AddressInfo).port, hits: () => hits, close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) } }
}

it('[tab-tunnel-kept] a tab keeps the installed tunnel through the shell\'s own pages and a reload of the tunnel\'s folder', async () => {
  const decoy = await host('direct-leak')
  const real = await host('through-integration')
  const files = namedRelayTunnelSiteFiles({ names: { [WEB]: { host: '127.0.0.1', port: real.port } } })
  const folder = siteFolder(FOLDER, files)
  const { app, chrome } = await launchShell({
    args: [`--host-resolver-rules=MAP ${WEB} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: (dir: string) => { writeFileSync(join(dir, 'routes.json'), routesWithShared(integrationPrincipal(folder.origin, 'relay') ?? '')) }
  })
  try {
    await runPhase('tab tunnel kept', async (check) => {
      const RELAY = integrationPrincipal(folder.origin, 'relay') ?? ''
      const url = (name: string): string => `http://${WEB}:${String(decoy.port)}/${name}`
      const open = async (address: string, title: string): Promise<boolean> => {
        await clickAddressBarRetrying(chrome, address)
        return (await waitForTab(chrome, { address, title }, TAB_TIMEOUT_MS)).ok
      }
      const here = async (): Promise<{ readonly id: string, readonly address: string }> => {
        const info = await activeTabInfo(chrome)
        return { id: info.activeId as string, address: String(info.address ?? '') }
      }
      const choiceOf = async (id: string): Promise<string | undefined> => await app.evaluate((_electron, tab) => (globalThis as unknown as { __orivonDevTabTunnel?: { choiceOf: (id: string) => string | undefined } }).__orivonDevTabTunnel?.choiceOf(tab as string), id)
      const sessionName = async (address: string): Promise<string | null> => await app.evaluate(({ webContents, session }, target) => {
        const contents = webContents.getAllWebContents().find((wc) => wc.getURL() === target)
        if (contents === undefined) return null
        for (const name of ['tunnel-profile-memory', 'proxy-profile-memory', 'third-party-tunnel-profile-memory', 'direct-profile-memory']) if (contents.session === session.fromPartition(name)) return name
        return contents.session === session.defaultSession ? 'default' : 'other'
      }, address)
      const asked = async (): Promise<Array<{ host: string }>> => await seam<Array<{ host: string }>>(app, 'call', RELAY, 'probeTargets').catch(() => [])
      const tunnelButtonLit = async (): Promise<string | null> => {
        await chrome.click('#tunnel-btn')
        const find = (): Page | undefined => app.windows().find((window) => window.url().includes('/site-info/') && !window.isClosed())
        if (!await waitFor(() => find() !== undefined)) return 'no popover'
        const popover = find() as Page
        await popover.waitForSelector('#tunnel-switch-nym')
        const lit = await popover.locator('#tunnel-switch-integration').getAttribute('aria-checked').catch(() => 'no row')
        await chrome.click('#tunnel-btn')
        await waitFor(() => find() === undefined)
        return lit
      }

      // The folder is loaded through the Unpacked view, and its tunnel is made the active one.
      await stubNativeDialogs(app, { open: [folder.path] })
      await turnSwitch(app, chrome, true)
      const page = await openUnpacked(app, chrome)
      await addButton(page).click()
      await openQuestion(app, page)
      await answerQuestion(app, 'Add to browser')
      const card = cardOf(page, FOLDER)
      check('the folder is loaded', await waitFor(async () => await card.count() === 1, 60_000))
      const activated = await app.evaluate((_electron, principal) => (globalThis as unknown as { __orivonDevThirdPartyTunnel: ThirdPartyTunnelSeam }).__orivonDevThirdPartyTunnel.activate(principal as never), RELAY)
      check(`its tunnel is the active one (${JSON.stringify(activated)})`, activated.ok)

      // A tab with the choice, and a website that goes through the tunnel.
      const tab = (await here()).id
      const given = await app.evaluate((_electron, id) => (globalThis as unknown as { __orivonDevTabTunnel?: { set: (tab: string, choice: string | null) => boolean } }).__orivonDevTabTunnel?.set(id as string, 'integration'), tab)
      check('the tab is given the choice', given === true && await choiceOf(tab) === 'integration')
      const first = url('one')
      check('(a) the website arrives through the tunnel, not direct', await open(first, 'through-integration') && decoy.hits() === 0)
      check(`(a) the tab lives in the tunnel's session (${String(await sessionName(first))})`, await sessionName(first) === 'third-party-tunnel-profile-memory')
      const askedBefore = (await asked()).filter((entry) => entry.host === WEB).length
      check(`(a) the tunnel was asked for the name (${String(askedBefore)})`, askedBefore >= 1)

      // The shell's own pages: each opens in a tab of its own, and the website's tab stays as it was.
      const comeBack = async (): Promise<boolean> => {
        await chrome.click(`.tab[data-id="${tab}"]`)
        return await waitFor(async () => (await here()).id === tab, 30_000)
      }
      for (const page of ['orivon://settings/tunnels', 'orivon://settings/integrations/unpacked', 'orivon://history']) {
        await clickAddressBarRetrying(chrome, page)
        const shown = await waitFor(async () => (await here()).address.startsWith(page), 30_000)
        const front = await here()
        check(`(b) ${page} is shown (${front.address}) in a tab of its own, not the website's`, shown && front.id !== tab && (await tabIds(chrome)).includes(tab))
        check(`(b) the website's tab still has its choice (${String(await choiceOf(tab))})`, await choiceOf(tab) === 'integration')
      }
      check('(c) back on the website\'s tab', await comeBack())
      const second = url('two')
      check('(c) the next website typed into it goes through the tunnel again, never direct', await open(second, 'through-integration') && decoy.hits() === 0)
      check(`(c) the tab still has its choice and its session (${String(await choiceOf(tab))}, ${String(await sessionName(second))})`, await choiceOf(tab) === 'integration' && await sessionName(second) === 'third-party-tunnel-profile-memory')
      const litAfterVisits = await tunnelButtonLit()
      check(`(c) the tunnel button shows the tunnel lit (${String(litAfterVisits)})`, litAfterVisits === 'true')

      // The tunnel's folder changes and is reloaded from its card.
      const next = { ...files, 'relay.js': `${files['relay.js'] ?? ''}\n// edited\n` }
      folder.put(next)
      const hash = await bundleHashOf(folder, next)
      const cards = await openUnpacked(app, chrome)
      const again = cardOf(cards, FOLDER)
      await cardButton(again, 'Reload').click()
      check(`(d) the card shows the new bundle (${hash})`, await showsBundle(again, hash))
      check(`(e) the website's tab still has its choice after the reload (${String(await choiceOf(tab))})`, await choiceOf(tab) === 'integration')
      check('(e) back on the website\'s tab', await comeBack())
      const third = url('three')
      check('(e) after the reload the same tab still goes through the tunnel, never direct', await open(third, 'through-integration') && decoy.hits() === 0)
      check(`(e) the tab still has its choice (${String(await choiceOf(tab))}) and its session (${String(await sessionName(third))})`, await choiceOf(tab) === 'integration' && await sessionName(third) === 'third-party-tunnel-profile-memory')
      const litAfterReload = await tunnelButtonLit()
      check(`(e) the tunnel button still shows it lit (${String(litAfterReload)})`, litAfterReload === 'true')
    })
  } finally {
    await app.close().catch(() => {})
    await decoy.close()
    await real.close()
    folder.dispose()
  }
}, 8 * QA_TEST_TIMEOUT_MS)

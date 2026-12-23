// A page of the browser opened from a tab that has a tunnel chosen asks that tunnel for nothing, and the tab keeps its choice. The tunnel is a folder loaded from this computer that refuses
// every connection (test/apps/integrations/relay-tunnel/). A tab is given the choice `integration` and a website is opened in it: the tunnel is asked for the website's name and
// refuses. Then orivon://settings, orivon://settings/tunnels and the Tunnel page are opened from that tab. Each opens in a tab of its own, in the browser's own session, never in the tab that
// shows the website. Every stream the tunnel is asked to open is listed with the isolation token of the identity that asked, and the log holds one line for each refusal: none is new while
// the pages open and settle, no page of the browser is in the tunnel's session, and the website's tab keeps its choice, which a later load of the website uses again. What does reach the
// tunnel is the website's own requests and the one fetch Chromium makes in the tab's session when it is made (`redirector.gvt1.com`, under the same isolation token as the website).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-tunnel-shell-page.test.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { ThirdPartyTunnelSeam } from '../../src/main/dev/dev-third-party-tunnel.js'
import { refusingRelayTunnelSiteFiles } from '../apps/integrations/relay-tunnel/refusing-site.mjs'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, stubNativeDialogs } from '../support/question-support.js'
import { activeTabInfo, delay, tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { addButton, cardOf, openQuestion, openUnpacked, siteFolder, turnSwitch } from '../support/unpacked-support.js'
import { seam } from './channel-support.js'
import { routesWithShared } from './third-party-tunnel-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const FOLDER = 'shell-page-relay'
/** The relay refuses a connection for a host whose first label is `refuse`. */
const WEBSITE = 'http://refuse.test:8080/'
const SETTLE_MS = 8_000

interface Asked { readonly host: string, readonly port: number, readonly isolation?: string }

it('[tunnel-shell-page] a browser page opened in a tab that has a tunnel chosen asks the tunnel for nothing, and the tab keeps its choice', async () => {
  const files = refusingRelayTunnelSiteFiles()
  const folder = siteFolder(FOLDER, files)
  const { app, chrome } = await launchShell({
    args: ['--host-resolver-rules=MAP refuse.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
    seedProfile: (dir: string) => { writeFileSync(join(dir, 'routes.json'), routesWithShared(integrationPrincipal(folder.origin, 'relay') ?? '')) }
  })
  try {
    await runPhase('tunnel shell page', async (check) => {
      const RELAY = integrationPrincipal(folder.origin, 'relay') ?? ''
      const refusals = (): string[] => mainOutput(app).split('\n').filter((line) => line.includes(`[integration-host] ${RELAY} tunnel connection to `))
      const asked = async (): Promise<Asked[]> => await seam<Asked[]>(app, 'call', RELAY, 'probeTargets').catch(() => [])
      const choiceOf = async (id: string): Promise<string | undefined> => await app.evaluate((_electron, tab) => (globalThis as unknown as { __orivonDevTabTunnel?: { choiceOf: (id: string) => string | undefined } }).__orivonDevTabTunnel?.choiceOf(tab as string), id)
      const here = async (): Promise<{ readonly id: string, readonly address: string }> => {
        const info = await activeTabInfo(chrome)
        return { id: info.activeId as string, address: String(info.address ?? '') }
      }
      /** Where each open page lives: its address and the name of its session. */
      const sessions = async (): Promise<string[]> => await app.evaluate(({ webContents, session }) => webContents.getAllWebContents().map((contents) => {
        const name = ['tunnel-profile-memory', 'proxy-profile-memory', 'third-party-tunnel-profile-memory', 'direct-profile-memory'].find((candidate) => contents.session === session.fromPartition(candidate))
        return `${name ?? (contents.session === session.defaultSession ? 'default' : 'other')} ${contents.getURL().slice(0, 80)}`
      }))
      const load = async (address: string): Promise<void> => {
        await clickAddressBarRetrying(chrome, address)
        await waitFor(async () => (await here()).address === address, 30_000)
      }

      // The folder is loaded through the Unpacked view, and its tunnel is made the active one.
      await stubNativeDialogs(app, { open: [folder.path] })
      await turnSwitch(app, chrome, true)
      const page = await openUnpacked(app, chrome)
      await addButton(page).click()
      await openQuestion(app, page)
      await answerQuestion(app, 'Add to browser')
      check('the folder is loaded', await waitFor(async () => await cardOf(page, FOLDER).count() === 1, 60_000))
      const activated = await app.evaluate((_electron, principal) => (globalThis as unknown as { __orivonDevThirdPartyTunnel: ThirdPartyTunnelSeam }).__orivonDevThirdPartyTunnel.activate(principal as never), RELAY)
      check(`its tunnel is the active one (${JSON.stringify(activated)})`, activated.ok)

      // A tab with the choice, and a website the tunnel refuses.
      const tab = (await here()).id
      const given = await app.evaluate((_electron, id) => (globalThis as unknown as { __orivonDevTabTunnel?: { set: (tab: string, choice: string | null) => boolean } }).__orivonDevTabTunnel?.set(id as string, 'integration'), tab)
      check('the tab is given the choice', given === true && await choiceOf(tab) === 'integration')
      await load(WEBSITE)
      check('(a) the tunnel was asked for the website and refused it', await waitFor(async () => (await asked()).some((entry) => entry.host === 'refuse.test') && refusals().length >= 1, 30_000))
      await delay(SETTLE_MS)
      const linesBefore = refusals().length
      const askedBefore = (await asked()).length
      console.log(`[shell-page] before: ${String(linesBefore)} refusal lines, ${String(askedBefore)} streams asked: ${JSON.stringify(await asked())}`)

      // The browser's own pages are opened from that tab, one after the other, as a person reads what the tunnel's pages say.
      for (const shell of ['orivon://settings', 'orivon://settings/tunnels', 'orivon://settings/integrations/type/tunnel']) {
        await chrome.click(`.tab[data-id="${tab}"]`)
        await waitFor(async () => (await here()).id === tab, 30_000)
        await clickAddressBarRetrying(chrome, shell)
        check(`(b) ${shell} is shown`, await waitFor(async () => (await here()).address.startsWith(shell), 30_000))
        await delay(3_000)
      }
      await delay(SETTLE_MS)
      const front = await here()
      const linesAfter = refusals().length
      const askedAfter = await asked()
      console.log(`[shell-page] after: ${String(linesAfter)} refusal lines, ${String(askedAfter.length)} streams asked: ${JSON.stringify(askedAfter.slice(askedBefore))}`)
      console.log(`[shell-page] tabs ${JSON.stringify(await tabIds(chrome))}, the website's tab ${tab}, the page in front ${front.id}, choices ${JSON.stringify(await Promise.all((await tabIds(chrome) as string[]).map(async (id) => `${id}=${String(await choiceOf(id))}`)))}`)
      console.log(`[shell-page] sessions ${JSON.stringify(await sessions())}`)
      console.log(`[shell-page] new refusal lines ${JSON.stringify(refusals().slice(linesBefore))}`)
      check(`(b) the tunnel was asked for nothing while the page opened and settled (${String(askedAfter.length - askedBefore)} asked: ${JSON.stringify(askedAfter.slice(askedBefore))})`, askedAfter.length === askedBefore)
      check(`(b) and the log holds no new refusal (${String(linesAfter - linesBefore)})`, linesAfter === linesBefore)
      check(`(b) each page of the browser opened in a tab of its own, not the website's (${front.id} and ${tab})`, front.id !== tab)
      check(`(b) the website's tab still has its choice (${String(await choiceOf(tab))})`, await choiceOf(tab) === 'integration')
      check(`(b) no page of the browser is in the tunnel's session (${JSON.stringify(await sessions())})`, !(await sessions()).some((entry) => entry.startsWith('third-party-tunnel-profile-memory orivon://')))

      // Back on the website's tab, a load goes through the tunnel again: one stream for the page, none for anything else.
      await chrome.click(`.tab[data-id="${tab}"]`)
      check('(c) back on the website\'s tab', await waitFor(async () => (await here()).id === tab, 30_000))
      const before = (await asked()).length
      await load('http://refuse.test:8080/again')
      check('(c) the website is asked for again', await waitFor(async () => (await asked()).length > before, 30_000))
      await delay(SETTLE_MS)
      const hosts = (await asked()).slice(before).map((entry) => entry.host)
      check(`(c) the website's own name is what it asked for (${JSON.stringify(hosts)})`, hosts.includes('refuse.test'))
      console.log(`[shell-page] every stream asked: ${JSON.stringify(await asked())}`)
    })
  } finally {
    await app.close().catch(() => {})
    folder.dispose()
  }
}, 8 * QA_TEST_TIMEOUT_MS)

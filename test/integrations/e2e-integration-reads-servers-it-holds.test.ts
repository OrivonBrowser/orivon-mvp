// An integration that lists servers in its `net` is told which of them it holds. A protocol the fixture site offers declares two optional
// servers, and the page of `fixproto://servers/` says as JSON what its host's `orivonIntegration.net` holds:
//   - with both servers off, as the install leaves them, the host holds no network at all;
//   - with only the second declared server turned on in Settings, the list is exactly that one, so it is not the first of the list by position;
//   - with the first turned on too, the host is started again and the list holds both, in the order the declaration gives them;
//   - with the second turned off again, the list is the first alone;
//   - the list and the net object it sits on are frozen.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-reads-servers-it-holds.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startInstall } from './install-seam-support.js'
import { installedOutcomes, NAME_A, ORIGIN_A, protocolRows, SITE_A, addedGrants } from './protocol-support.js'
import { probe } from './protocol-serving-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 12 + DEFAULT_ACTION_TIMEOUT_MS * 50 + APP_CLOSE_RACE_MS * 4 + 600_000
const FIRST = 'alpha.fixserver.example:443'
const SECOND = 'beta.fixserver.example:443'
const ROW_ID = `${ORIGIN_A}#fix`
const ADDRESS = 'fixproto://servers/'
const PREFIX = 'https://servers.fixproto.orivon/'

/** What the page of `servers` says its host holds. */
interface HostNet { readonly held: boolean, readonly servers: readonly string[] | null, readonly frozen: boolean | null }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The switch of the need for `server` on the row's page in Settings, set to `on`, and the record that says so. */
async function turn (running: ElectronApplication, chrome: Page, server: string, on: boolean): Promise<void> {
  const page = await openIntegrations(running, chrome, entryPath(ROW_ID))
  const line = page.locator('#section-grants .row', { hasText: `Connects to ${server}` })
  await line.waitFor({ timeout: 20_000 })
  const toggle = line.locator('.switch')
  const isOn = async (): Promise<boolean> => await toggle.getAttribute('aria-checked') === 'true'
  if (await isOn() !== on) await toggle.click()
  expect(await waitFor(async () => await isOn() === on, 20_000)).toBe(true)
}

/** What the record holds of each declared server's need: whether it is on. */
const held = (userData: string): Record<string, boolean> =>
  Object.fromEntries((addedGrants(userData).find((record) => record.declarationId === 'fix')?.grants ?? []).filter((grant) => grant.id.startsWith('net:')).map((grant) => [grant.id.slice('net:'.length), grant.on]))

/** Opens the address afresh until the page it serves says what `accepts` takes, within a minute; whatever it said last when none does. */
async function hostSays (running: ElectronApplication, chrome: Page, accepts: (net: HostNet) => boolean): Promise<{ readonly accepted: boolean, readonly net: HostNet | undefined }> {
  let last: HostNet | undefined
  const accepted = await waitFor(async () => {
    await clickAddressBarRetrying(chrome, ADDRESS)
    if (!await waitFor(() => findViewShowing(running, chrome, PREFIX) !== undefined, 20_000)) return false
    const view = findViewShowing(running, chrome, PREFIX) as Page
    await view.waitForLoadState('load')
    const answer = await probe(view, '/').catch(() => undefined)
    if (answer === undefined || answer.status !== 200) return false
    last = JSON.parse(answer.text) as HostNet
    return accepts(last)
  }, 60_000)
  return { accepted, net: last }
}

it('[app:integration-reads-the-servers-it-holds] an integration that lists servers in its net is told which of them it holds: exactly the ones the person turned on, in the order it listed them, fixed for the host\'s life and read again when a switch moves', async () => {
  await runPhase('integration-reads-servers', async (check) => {
    const rig = await startRig({
      a: await withDeclaredTree(fixtureProtocolSiteFiles({
        appId: 'fixture.a.example',
        protocolId: 'fix',
        protocolName: NAME_A,
        net: [
          { server: FIRST, optional: true, why: 'The first server the fixture may use.' },
          { server: SECOND, optional: true, why: 'The second server the fixture may use.' }
        ]
      }))
    }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE_A]: 'a' } })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. added with both servers off: the host holds no network, so it is told no list ----
      await startInstall(app, ORIGIN_A)
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      check(`the protocol is added and in use (${JSON.stringify(protocolRows(userData))})`, JSON.stringify(protocolRows(userData)) === JSON.stringify([[NAME_A, 'fixproto', 'on']]))
      check(`its record holds both needs off (${JSON.stringify(held(userData))})`, JSON.stringify(held(userData)) === JSON.stringify({ [FIRST]: false, [SECOND]: false }))
      const none = await hostSays(running, chrome, () => true)
      check(`with both off, its host holds no network (${JSON.stringify(none.net)})`, none.net?.held === false && none.net.servers === null)

      // ---- 2. the second declared server alone: the list is exactly that one ----
      await turn(running, chrome, SECOND, true)
      check(`the record holds the second need on and the first off (${JSON.stringify(held(userData))})`, JSON.stringify(held(userData)) === JSON.stringify({ [FIRST]: false, [SECOND]: true }))
      const second = await hostSays(running, chrome, (net) => net.held)
      check(`its host is told it holds the second server and no other, on a frozen list (${JSON.stringify(second.net)})`, second.accepted && JSON.stringify(second.net?.servers) === JSON.stringify([SECOND]) && second.net?.frozen === true)

      // ---- 3. both: the host is started again with both, in the order the declaration lists them ----
      await turn(running, chrome, FIRST, true)
      const both = await hostSays(running, chrome, (net) => net.servers?.length === 2)
      check(`with both on, its host is told both, in the declared order (${JSON.stringify(both.net)})`, both.accepted && JSON.stringify(both.net?.servers) === JSON.stringify([FIRST, SECOND]) && both.net?.frozen === true)

      // ---- 4. the second off again: the first alone ----
      await turn(running, chrome, SECOND, false)
      const first = await hostSays(running, chrome, (net) => net.servers?.length === 1)
      check(`with the second off again, its host is told it holds the first alone (${JSON.stringify(first.net)})`, first.accepted && JSON.stringify(first.net?.servers) === JSON.stringify([FIRST]))

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

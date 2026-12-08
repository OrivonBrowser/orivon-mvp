// A bzz:// address in a build that serves Swarm from the node Orivon runs, when no installed integration is that node: the Swarm package's reader, which owns the words, says on the unavailable page that
// it could not load the site and why, and nothing is loaded from anywhere else. No test endpoint is named, so the shell takes its ordinary path; the launch is given a list of pre-installed packets that holds only
// the Swarm package's reader (the integration that claims bzz://) and no node, so the profile holds no Swarm node however this checkout was built.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { referenceCid } from '../../../protocols/swarm/reference.js'
import { SWARM_READER_ID } from '../integration/declaration.js'
import { SWARM_PACKET } from '../listing.js'
import { withOnlyPackets } from '../../../../test/support/preinstalled-packets.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS + 60_000
const REFERENCE = 'ab'.repeat(32)

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('says the Swarm reader could not load the site, and why, when the node it loads from is not installed', async () => {
  await runPhase('swarm-node-unavailable', async (check) => {
    const listing = withOnlyPackets({ [SWARM_PACKET.name]: [SWARM_READER_ID] })
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: listing.env })
      const running = app
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      await clickAddressBarRetrying(chrome, `bzz://${REFERENCE}`)
      const shown = await waitForTab(chrome, { title: 'Cannot check this site right now' })
      check(`the tab shows the unavailable page (${JSON.stringify(shown.info)})`, shown.ok)
      const view = findViewShowing(app, chrome, `https://${referenceCid(REFERENCE)}.bzz.orivon/`)
      check('the page is the verifier\'s own, at the address\'s origin', view !== undefined)
      if (view === undefined) throw new Error('no view shows the served origin')
      let words = ''
      await waitFor(async () => { words = await evaluateRetrying(view, () => document.body.innerText); return words.includes('Swarm') })
      check(`it names the Swarm integration and says its node could not load the site (${JSON.stringify(words.slice(0, 400))})`, words.includes('Swarm from swarm.orivon.eth') && words.includes("Orivon's Swarm node could not load this site"))
      check('it says no Swarm node is installed', words.includes('Swarm node is not installed'))
      expect(shown.ok && words.includes("Orivon's Swarm node could not load this site") && words.includes('Swarm node is not installed')).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

// A bzz:// address in a build that serves Swarm from the node Orivon runs, when no installed integration is that node: the page says in plain words that Swarm is off and why,
// and nothing is loaded from anywhere else. No test endpoint is named, so the shell takes its ordinary path; the launch is given a list of pre-installed packets that holds
// none, so the profile holds no Swarm node however this checkout was built.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { referenceCid } from '../../src/protocols/swarm/reference.js'
import { writeListing } from '../integrations/preinstalled-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS + 60_000
const REFERENCE = 'ab'.repeat(32)

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('says Swarm is off, and why, when the node it loads from is not installed', async () => {
  await runPhase('swarm-node-unavailable', async (check) => {
    const listing = writeListing([], [])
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
      check(`it says Swarm loads only from the node Orivon runs and that it is off (${JSON.stringify(words.slice(0, 400))})`, words.includes('Swarm node Orivon runs on this computer, and it is off'))
      check('it says no Swarm node is installed', words.includes('Swarm node is not installed'))
      expect(shown.ok && words.includes('and it is off') && words.includes('Swarm node is not installed')).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

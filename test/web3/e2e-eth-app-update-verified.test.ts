// An installed app at a `.eth` name whose name moves to a verified version: the person is asked, Yes
// pins the new content and every tab on the origin shows it, and a relaunch asks nothing. The old
// version runs, from its pin, until the answer. The provider judges every build Level 3, and the new
// build's evaluation lists the name it is reached at, so all five conditions of "verified" hold; the
// manifest names another home, which is information only.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shownOnIpfs } from '../support/e2e-helpers.js'
import { findChrome } from '../support/smoke-helpers.mjs'
import { answerAccepting, answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { updateApp } from '../apps/app-update/site.mjs'
import { buildsAt, eventually, launchPhase, markDocuments, marksAt, openTab, pinOf, profileOf, runsAsApp, startRig } from './app-update-support.js'
import { coverWords } from './first-visit-support.js'

const ORIGIN = 'https://app.eth'
const SHOWN = shownOnIpfs(`${ORIGIN}/`)
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 3 + 120_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:installed-app-moves-only-when-accepted] asks before a moved name changes an installed app, takes the new version on Yes in every tab, and asks nothing on the next start', async () => {
  await runPhase('eth-app-update-verified', async (check) => {
    const rig = await startRig({
      a: updateApp({ version: '1.0.0', build: 'A', net: true }),
      b: updateApp({ version: '1.0.1', build: 'B', net: true, domain: 'home.fixturens' })
    }, { a: 3, b: 3 }, { b: ['app.eth'] })
    const rootA = rig.gateway.roots['a']!
    const rootB = rig.gateway.roots['b']!
    try {
      // Phase 1: the first visit installs build A, with the person's consent to what it asks for.
      let app = await launchPhase(rig, { names: { 'app.eth': 'a' } })
      await stubNativeDialogs(app)
      let chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
      await answerAccepting(app)
      check('build A loads', (await waitForTab(chrome, { address: SHOWN, title: 'update fixture A' })).ok)
      check('the tab reloaded as the app', await eventually(async () => await runsAsApp(app, `${ORIGIN}/`), 30_000))
      check('the first visit pinned build A', await eventually(() => pinOf(app, ORIGIN)?.content?.cid === rootA, 25_000))
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // Phase 2: the name now points at build B. The page opened from the pin is still A.
      app = await launchPhase(rig, { names: { 'app.eth': 'b' }, reuse: profile })
      await stubNativeDialogs(app)
      chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
      const panel = await waitQuestion(app, 40_000)
      const asked = await readQuestion(panel)
      check(`the panel asks whether to switch (${asked.message})`, asked.message.endsWith('has updated the Web3site to a new version. Do you want to switch to the new version?'))
      check(`it offers Yes and Not now (${asked.buttons.join(', ')})`, [...asked.buttons].sort().join(',') === 'Not now,Yes')
      check('it gives both versions and the level', asked.detail.includes('Version 1.0.0 to 1.0.1') && asked.detail.includes('Level 3'))
      check('it keeps the manifest\'s home as information', asked.detail.includes('This Web3site names home.fixturens as its home.'))
      check('the pin still holds build A while the question is open', pinOf(app, ORIGIN)?.content?.cid === rootA)
      await openTab(app, `${ORIGIN}/`)
      check('a second tab runs build A from the pin', await eventually(async () => (await buildsAt(app, `${ORIGIN}/`)).filter((build) => build === 'A').length === 2))

      // The question belongs to the first tab: a tab switch hides it, and going back shows it again.
      await chrome.locator('.tab').first().click()
      await waitQuestion(app)
      check('both tabs run a document the update has not replaced yet', await markDocuments(app, `${ORIGIN}/`) === 2)
      // The new build's script arrives slowly, so the update is on screen for a while.
      rig.gateway.delayNext('b', 'app.js', 4_000)
      await answerQuestion(app, 'Yes')
      check('the tab says it is updating the moment Yes is given, with both versions', await eventually(async () => {
        const words = await coverWords(app)
        return words?.title === 'Updating Update fixture' && words.detail === 'Version 1.0.0 to 1.0.1. The site reloads when the new version is ready.'
      }, 10_000))
      check('Yes pinned build B', await eventually(() => pinOf(app, ORIGIN)?.content?.cid === rootB, 30_000))
      check('both tabs show build B', await eventually(async () => {
        const builds = await buildsAt(app, `${ORIGIN}/`)
        return builds.length === 2 && builds.every((build) => build === 'B')
      }, 30_000))
      check('every tab loaded a new document, not the one it had', (await marksAt(app, `${ORIGIN}/`)).join() === 'false,false')
      check('the cover is gone once the new page is ready', await eventually(async () => await coverWords(app) === null, 15_000))
      check('the pin records the new version', pinOf(app, ORIGIN)?.version === '1.0.1')
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // Phase 3: a relaunch finds nothing to ask.
      app = await launchPhase(rig, { names: { 'app.eth': 'b' }, reuse: profile })
      await stubNativeDialogs(app)
      chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
      check('build B opens', (await waitForTab(chrome, { address: SHOWN, title: 'update fixture B' })).ok)
      check('nothing is asked about the app', await questionGone(app))
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

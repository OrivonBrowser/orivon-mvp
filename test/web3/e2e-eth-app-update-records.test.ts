// An app installed from a name's content.ipfs record follows that record and no other. The name also carries an owner's
// contenthash: moving only the contenthash asks nothing, and the update check never reads the content it names. Moving
// content.ipfs asks, the question says which record the version comes from, and Yes moves every tab.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shownOnIpfs } from '../support/e2e-helpers.js'
import { answerAccepting, answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { updateApp } from '../apps/app-update/site.mjs'
import { buildsAt, checkedAtOf, eventually, launchPhase, openTab, pinOf, profileOf, runsAsApp, startRig } from './app-update-support.js'

const ORIGIN = 'https://app.eth'
const SHOWN = shownOnIpfs(`${ORIGIN}/`)
const RECORD_LINE = 'This version comes from its content.ipfs record.'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 3 + 150_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:installed-app-follows-its-record] follows the record an app was installed from: a moved contenthash asks nothing, a moved content.ipfs asks and names the record', async () => {
  await runPhase('eth-app-update-records', async (record) => {
    // A step that never comes (a question that is not raised) throws before runPhase prints, so each check is also shown as it is made.
    const check = (name: string, pass: boolean): void => { console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}`); record(name, pass) }
    const rig = await startRig({
      a: updateApp({ version: '1.0.0', build: 'A', net: true }),
      b: updateApp({ version: '1.0.1', build: 'B', net: true, domain: 'home.fixturens' }),
      c: updateApp({ version: '1.0.2', build: 'C', net: true, domain: 'home.fixturens' })
    }, { a: 3, b: 3, c: 3 }, { b: ['app.eth'], c: ['app.eth'] })
    const rootA = rig.gateway.roots['a']!
    const rootB = rig.gateway.roots['b']!
    const rootC = rig.gateway.roots['c']!
    try {
      // Phase 1: the name has a content.ipfs record only, so the first visit installs build A from it.
      let app = await launchPhase(rig, { names: { 'app.eth': { 'content.ipfs': 'a' } } })
      await stubNativeDialogs(app)
      let chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
      await answerAccepting(app)
      check('build A loads', (await waitForTab(chrome, { address: SHOWN, title: 'update fixture A' })).ok)
      check('the tab reloaded as the app', await eventually(async () => await runsAsApp(app, `${ORIGIN}/`), 30_000))
      check('the first visit pinned build A', await eventually(() => pinOf(app, ORIGIN)?.content?.cid === rootA, 25_000))
      check('the pin remembers the record it came from', pinOf(app, ORIGIN)?.content?.record === 'ipfs')
      const profile = profileOf(app)
      const checkedBefore = checkedAtOf(app, ORIGIN) ?? 0
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // Phase 2: the owner now sets a contenthash naming build B, and content.ipfs is unchanged. Walked as a whole, the name
      // would load B first; held to the record the app came from, it still leads to A.
      const asked = rig.gateway.requests.length
      app = await launchPhase(rig, { names: { 'app.eth': { contenthash: 'b', 'content.ipfs': 'a' } }, reuse: profile })
      await stubNativeDialogs(app)
      chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
      check('build A opens from its pin', (await waitForTab(chrome, { address: SHOWN, title: 'update fixture A' })).ok)
      // The check of build A's own record reads no block (its root is the pin's), so only a check that followed the contenthash would show: a read of B, and a question. The check is seen to run (its record is rewritten) before an absence is waited out.
      check('the update check ran', await eventually(() => (checkedAtOf(app, ORIGIN) ?? 0) > checkedBefore, 40_000))
      await chrome.waitForTimeout(3_000)
      check('nothing is asked about the app', await questionGone(app))
      check('the content the contenthash names was never read', !rig.gateway.requests.slice(asked).some((request) => request.includes(rootB)))
      check('the pin still holds build A', pinOf(app, ORIGIN)?.content?.cid === rootA)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // Phase 3: content.ipfs now names build C. The question names the record, and Yes moves every tab.
      app = await launchPhase(rig, { names: { 'app.eth': { contenthash: 'b', 'content.ipfs': 'c' } }, reuse: profile })
      await stubNativeDialogs(app)
      chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
      const panel = await waitQuestion(app, 40_000)
      const question = await readQuestion(panel)
      check(`the panel asks whether to switch (${question.message})`, question.message.endsWith('has updated the Web3site to a new version. Do you want to switch to the new version?'))
      check('it gives both versions', question.detail.includes('Version 1.0.0 to 1.0.2'))
      check(`it says the version comes from the content.ipfs record (${question.detail})`, question.detail.includes(RECORD_LINE))
      check('it offers the version content.ipfs names, not the contenthash\'s', !question.detail.includes('1.0.1'))
      await openTab(app, `${ORIGIN}/`)
      check('a second tab runs build A from the pin', await eventually(async () => (await buildsAt(app, `${ORIGIN}/`)).filter((build) => build === 'A').length === 2))
      // The question belongs to the first tab: a tab switch hides it, and going back shows it again.
      await chrome.locator('.tab').first().click()
      await answerQuestion(app, 'Yes')
      check('Yes pinned build C', await eventually(() => pinOf(app, ORIGIN)?.content?.cid === rootC, 30_000))
      check('both tabs show build C', await eventually(async () => {
        const builds = await buildsAt(app, `${ORIGIN}/`)
        return builds.length === 2 && builds.every((build) => build === 'C')
      }, 30_000))
      check('the pin keeps the record', pinOf(app, ORIGIN)?.content?.record === 'ipfs')
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

// An app the person has just allowed is served live, file by file, until its files are kept: the page's request goes to the shell, which reads the file from the
// verifier's server, checked against the leaf the app declared. Every file of that load is read from one mount of the site. A mount proves the name and reads the
// root of the content before it opens anything, so an app whose files each had one of their own would take that long for each: a minute or two for a few dozen files.
// One file the page never asks for is held back by the content store, so the app's files cannot all be kept and the load is served live to its end.
// The app asks for a broad permission (any computer on the internet), because a site that holds one is held back from a source nothing can check, and so is mounted
// apart from the website it was before the answer: its files find no mount already there to join. It is published under a name in the web3 update rig and visited by it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-allowed-app-one-mount.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, pinOf, readsOfBlock, startRig } from './app-update-support.js'
import { pageValue, withDeclaredTree } from './first-visit-support.js'

const NAME = 'one-mount-app.eth'
const SCRIPTS = Array.from({ length: 16 }, (_, index) => `part-${String(index)}.js`)
/** Listed by the app and asked for by no page: held back, it keeps the app from being kept whole. */
const HELD = 'later.bin'
/** The mounts the answer may start: the app's own load, and the reads made beside it that no page asked for (its manifest, its caching). */
const MOUNTS_AFTER_THE_ANSWER = 4

/** What the page was granted, asked by a script of its own: a call from the test's own code is no page's, and is refused. */
const READ_GRANTS = "window.readGrants = async () => await window.orivon.app.grants().then((all) => 'granted:' + all.map((grant) => grant.capability).join(), (error) => 'rejected:' + String(error && error.code))"

const files = (): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>One mount app</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>One mount app${SCRIPTS.map((path) => `<script src="${path}"></script>`).join('')}</body>`,
  ...Object.fromEntries(SCRIPTS.map((path, index) => [path, `(window.__ran = window.__ran || []).push(${String(index)})${index === 0 ? `\n${READ_GRANTS}` : ''}`])),
  [HELD]: 'a file the page asks for later',
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'allowed.app.one.mount', name: 'One mount app', version: '1.0.0', entry: 'index.html', assets: [...SCRIPTS, HELD], capabilities: { net: { tcp: { connect: ['*:*'] } } } })
})

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS + 180_000
afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:allowed-app-files-come-from-one-mount] reads every file of an app just allowed a broad permission from one mount of its site, not from one mount a file', async () => {
  await runPhase('allowed-app-one-mount', async (check) => {
    const rig = await startRig({ many: await withDeclaredTree(files()) }, {})
    const release = rig.gateway.hold('many', HELD)
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [NAME]: 'many' } })
      const running = app
      await stubNativeDialogs(running)
      const chrome = findChrome(running)
      const ran = async (): Promise<boolean> => (await pageValue(running, `https://${NAME}/`, '(window.__ran || []).length')) === SCRIPTS.length
      const mounts = (): number => readsOfBlock(rig, rig.gateway.roots['many']!)

      await clickAddressBarRetrying(chrome, NAME)
      await waitQuestion(running, 60_000)
      check('the website ran every script before the answer', await waitFor(ran, 60_000))
      const before = mounts()
      check(`the website was opened by reading its root (${String(before)} times)`, before >= 1)

      await pageValue(running, `https://${NAME}/`, 'window.__website = true')
      const answeredAt = Date.now()
      await answerQuestion(running, 'Grant all')
      const isAnotherDocument = async (): Promise<boolean> => (await pageValue(running, `https://${NAME}/`, 'window.__website === undefined')) === true
      check('the page loads again as the app, and runs every script', await waitFor(async () => await isAnotherDocument() && await ran(), 90_000))
      const held = async (): Promise<unknown> => await pageValue(running, `https://${NAME}/`, 'window.readGrants()')
      check(`it holds what was allowed (${String(await held())})`, await waitFor(async () => (await held()) === 'granted:tcp.connect', 20_000))
      check('its files are not kept yet, so each was read from the site', pinOf(running, `https://${NAME}`) === undefined)
      const after = mounts() - before
      check(`the app's ${String(SCRIPTS.length + 1)} files came from no more than ${String(MOUNTS_AFTER_THE_ANSWER)} mounts (its root was read ${String(after)} times, in ${String(Date.now() - answeredAt)} ms)`, after <= MOUNTS_AFTER_THE_ANSWER)
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      release()
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

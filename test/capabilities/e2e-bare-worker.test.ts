// A Pear desktop app's Bare worker as a process, end to end in the real shell: the page asks `orivon.bare.run`, the gates
// decide, a real `bare` process of the pinned runtime starts, talks over its IPC connection and ends, and whatever stops it
// leaves no process behind. The app is test/apps/bare-echo/, served from a loopback address (a question at the top warning
// level, two presses to allow) and from the fixture gateway under an IPNS key (no question where the key is on the allow-list).
//
// Each test is one scenario of the feature's definition of done. A refusal is read from the page's own call and from the
// report's Bare group (`orivon://report`), and a process is looked at by the pid the report names, with the process table of
// the system, never by killing anything by name. Nothing is shown and nothing launches outside the harness.
//
// Needs the pinned Bare runtime fetched (`node scripts/build/fetch-bare-runtime.mjs`) and the e2e build:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/capabilities/e2e-bare-worker.test.ts
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { EOL } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { noNativeDialogs, questionGone, readQuestion } from '../support/question-support.js'
import { captureState, checkState, panelFits, prepareWindow } from '../support/qa-visual.js'
import type { Rect } from '../support/qa-visual.js'
import { ABSENCE_SETTLE_MS, delay, tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { appDataRoot } from '../../src/broker/grants/origin-hash.js'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { BARE_WORKER_BUTTONS, BARE_WORKER_QUESTION_MESSAGE, BARE_WORKER_QUESTION_TITLE } from '../../src/main/consent/bare-worker-words.js'
import {
  allowLabel, allowListReadAt, allowWithTwoPresses, appFiles, bareRow, bareRunning, bareUnder, declineWorker, flipBareRow, goneWithin, onlyWorker, openAppCard, openIpnsApp, openLoopbackApp,
  pageFacts, pointAtAllow, press, pressAt, pressRun, readBareReport, reloadPage, startWorker, waitForFact, waitForRun, waitForWorkerQuestion, writeAllowList
} from './bare-worker-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 10 + APP_CLOSE_RACE_MS + 120_000

/** What echo.js prints of its arguments: Bare ends a printed line as the system does. */
const ARGUMENTS_LINE = `["a","b"]${EOL}`

/** The two places that name the page's origin, masked because its port changes every run: the address bar, and the question's own line, which the band of the highest level puts lower than on other questions. */
const ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 21 }
const ORIGIN_LINE: Rect = { x: 188, y: 102, width: 240, height: 20 }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:bare-worker-starts-and-talks-over-ipc] a loopback page is asked at the highest warning level, one press does not allow and two do, and its worker echoes over IPC, prints its arguments and exits 0 when the page ends the IPC', async () => {
  await runPhase('bare-worker-loopback-allowed', async (check) => {
    const loopback = await openLoopbackApp()
    const { app, chrome, url } = loopback
    try {
      await prepareWindow(app)
      const rootPid = app.process().pid as number
      check('the shell runs no worker before the page asks', (await bareUnder(rootPid)).length === 0)

      // 1. The question: the top warning level, its band, its words and its two buttons.
      await press(app, url, 'run')
      const panel = await waitForWorkerQuestion(app)
      const said = await readQuestion(panel)
      const band = (await panel.locator('.q-risk-band').allTextContents()).join('|')
      check(`the question is at the highest warning level, with its band (${JSON.stringify({ band, warning: said.warning })})`, said.warning && band === 'Highest risk')
      check(`it asks ${JSON.stringify(BARE_WORKER_QUESTION_TITLE)} and says what the program can do (${JSON.stringify(said.title)})`, said.title === BARE_WORKER_QUESTION_TITLE && said.message === BARE_WORKER_QUESTION_MESSAGE)
      check(`it offers Don't allow and Allow (press twice) (${JSON.stringify(said.buttons)})`, JSON.stringify(said.buttons) === JSON.stringify(BARE_WORKER_BUTTONS))
      check(`it names the origin and the programs it may start (${JSON.stringify({ origin: said.origin, detail: said.detail })})`, said.origin.includes(new URL(loopback.served.origin).host) && said.detail.includes('Programs it may start: echo.js'))
      const fit = await panelFits(panel)
      check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
      checkState(check, await captureState(app, 'bare-worker-question-loopback', {
        expected: 'A question panel floats under the address pill with a solid red band across the top of the card reading "HIGHEST RISK" in white capitals. Under it the origin of a page on this computer (127.0.0.1 and a port), the title "Let this page run a program on your computer?" and, in red, the message that the page is not from a developer Orivon knows. Three detail lines follow ("Run a program on your computer with everything you can do on it", "Programs it may start: echo.js", and that its files come from this page\'s own server), then two buttons, "Don\'t allow", filled and holding the focus, and a quiet "Allow (press twice)". The page behind it is the Bare echo app with its row of buttons. Nothing is cut.',
        action: 'Opened the app on a loopback address, accepted its install question, and pressed Run echo.js.',
        ignore: [ADDRESS, ORIGIN_LINE]
      }))

      // 2. One press does not allow, whether the window for a second press is still open or has lapsed.
      const at = await pointAtAllow(panel)
      await pressAt(panel, at, 1)
      check('the first press changes the button to say press again', await waitFor(async () => (await allowLabel(panel)) === 'Press again', 5_000))
      check('the window for the second press lapses and the button is itself again', await waitFor(async () => (await allowLabel(panel)) === BARE_WORKER_BUTTONS[1], 5_000))
      check('the question is still on screen after one press', !(await questionGone(app)))
      check('the page has not been answered and no process runs', !('run' in ((await pageFacts(app, url)) ?? {})) && (await bareUnder(rootPid)).length === 0)

      // 3. Two presses allow.
      await pressAt(panel, at, 2)
      const run = await waitForFact(app, url, 'run')
      check(`the second press allows, and run resolves (${JSON.stringify(run)})`, JSON.stringify(run) === JSON.stringify({ ok: true }))
      check('the question is gone', await waitFor(() => questionGone(app), 5_000))

      // 4. The worker is a real process, named by the report, under the pinned runtime.
      const reading = await readBareReport(app, chrome)
      const worker = onlyWorker(reading)
      check(`the report names one worker: a page on this computer, its entry, a pid (${JSON.stringify(worker)})`, worker.kind === 'loopback' && worker.key === null && worker.entry === 'echo.js')
      check(`the report says the runtime verifies (${JSON.stringify(reading.runtime)})`, reading.runtime.state === 'ready' && reading.runtime.version !== null)
      check(`the pid is a bare process under the shell (${worker.pid})`, (await bareUnder(rootPid)).includes(worker.pid))
      const facts = await pageFacts(app, url)
      check(`the page sees the runtime's version (${JSON.stringify(facts?.['versions'])})`, (facts?.['versions'] as { bare?: string } | null)?.bare === reading.runtime.version)

      // 5. Its arguments, its IPC connection and its exit.
      const stdout = await waitForFact(app, url, 'stdout')
      check(`its standard output carries Bare.argv.slice(2) as JSON (${JSON.stringify(stdout)})`, stdout === ARGUMENTS_LINE)
      await press(app, url, 'ping')
      const echo = await waitForFact(app, url, 'echo')
      check(`the IPC connection echoes what the page writes (${JSON.stringify(echo)})`, echo === 'echo:ping')
      check('the worker is still running while the page has not ended the IPC', await bareRunning(worker.pid) && !('exit' in ((await pageFacts(app, url)) ?? {})))
      await press(app, url, 'endIpc')
      const ended = await waitForFact(app, url, 'ipcEnded')
      check(`ending the page's end of the IPC ends the worker's readable (${JSON.stringify(ended)})`, ended === true)
      const exit = await waitForFact(app, url, 'exit')
      check(`exit() resolves with code 0 and no signal (${JSON.stringify(exit)})`, JSON.stringify(exit) === JSON.stringify({ code: 0, signal: null }))
      const closed = await waitForFact(app, url, 'closed')
      check(`closed resolves once the process has ended and the streams have (${JSON.stringify(closed)})`, JSON.stringify(closed) === JSON.stringify({ ok: true }))
      check('the process is gone', await goneWithin(worker.pid, 10_000))
      check('the report lists no worker any more', (await readBareReport(app, chrome)).workers.length === 0)

      // 6. The grant lasts the session: the next start is not asked, and an entry the manifest does not list is refused.
      await press(app, url, 'runOther')
      const other = await waitForFact(app, url, 'runOther') as { ok: boolean, error?: { code?: string, message?: string } }
      check(`an entry the manifest does not list is refused invalid, naming its gate (${JSON.stringify(other)})`, !other.ok && other.error?.code === 'invalid' && /entry gate refused/.test(other.error.message ?? ''))
      await delay(ABSENCE_SETTLE_MS)
      check('and nothing was asked, nothing runs', await questionGone(app) && (await bareUnder(rootPid)).length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await loopback.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:bare-worker-is-refused-where-the-origin-does-not-allow-it] an IPNS key that is not on the allow-list is refused denied at the consent gate, with no question and no process', async () => {
  await runPhase('bare-worker-refused-unlisted-key', async (check) => {
    const ipns = await openIpnsApp({ listed: false })
    const { app, chrome, url } = ipns
    try {
      const rootPid = app.process().pid as number
      const answer = await startWorker(app, url)
      check(`run is refused denied, and the message names the consent gate (${JSON.stringify(answer)})`, !answer.ok && answer.error?.code === 'denied' && /^the consent gate refused: only an app published under a listed key/.test(answer.error.message))
      await delay(ABSENCE_SETTLE_MS)
      check('nothing was asked', await questionGone(app))
      const reading = await readBareReport(app, chrome)
      check(`the report says the list holds another key (${JSON.stringify(reading.allowList)})`, reading.allowList.state === 'fresh' && reading.allowList.keys === 1)
      check(`the report records the refusal at the consent gate (${JSON.stringify(reading.refusals)})`, reading.refusals.some((refusal) => refusal.gate === 'consent' && refusal.code === 'denied' && refusal.kind === 'other'))
      check('no worker is listed and no process runs', reading.workers.length === 0 && (await bareUnder(rootPid)).length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await ipns.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a loopback page the person does not allow is refused denied at the consent gate, starts no process, is not asked again while it stands, and is asked again once it is reloaded', async () => {
  await runPhase('bare-worker-loopback-declined', async (check) => {
    const loopback = await openLoopbackApp()
    const { app, chrome, url } = loopback
    try {
      const rootPid = app.process().pid as number
      const before = await pressRun(app, url)
      await waitForWorkerQuestion(app)
      await declineWorker(app)
      const answer = await waitForRun(app, url, before)
      check(`run is refused denied at the consent gate (${JSON.stringify(answer)})`, !answer.ok && answer.error?.code === 'denied' && /^the consent gate refused: the person did not allow/.test(answer.error.message))
      const reading = await readBareReport(app, chrome)
      check(`the report records it for a page on this computer (${JSON.stringify(reading.refusals)})`, reading.refusals.some((refusal) => refusal.gate === 'consent' && refusal.code === 'denied' && refusal.kind === 'loopback'))
      check('no worker is listed and no process runs', reading.workers.length === 0 && (await bareUnder(rootPid)).length === 0)

      // The no stands for this page: the next start is refused with no question.
      const again = await startWorker(app, url)
      check(`the next start is refused denied with nothing asked (${JSON.stringify(again)})`, !again.ok && again.error?.code === 'denied')
      await delay(ABSENCE_SETTLE_MS)
      check('and no question is on screen', await questionGone(app))

      // Loaded again, the page is asked again.
      await reloadPage(app, url)
      const afresh = await pressRun(app, url)
      await waitForWorkerQuestion(app)
      check('the reloaded page is asked again', true)
      await declineWorker(app)
      await waitForRun(app, url, afresh)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await loopback.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a listed publisher\'s app starts its worker with no question, from the pack it wrote under its own folder, and the worker echoes over IPC', async () => {
  await runPhase('bare-worker-listed-starts', async (check) => {
    const ipns = await openIpnsApp({ listed: true })
    const { app, chrome, url, userData, origin } = ipns
    try {
      const rootPid = app.process().pid as number
      await ipns.waitPinned()
      const answer = await startWorker(app, url)
      check(`run resolves with no question: the key is on the list (${JSON.stringify(answer)})`, answer.ok)
      check('and no question is on screen', await questionGone(app))
      const reading = await readBareReport(app, chrome)
      const worker = onlyWorker(reading)
      check(`the report names the worker by the publisher's key (${JSON.stringify(worker)})`, worker.kind === 'listed' && worker.key === ipns.key && worker.entry === 'echo.js')
      check(`the report says the list is fresh and holds the key (${JSON.stringify(reading.allowList)})`, reading.allowList.state === 'fresh' && reading.allowList.keys === 1)
      check(`the pid is a bare process under the shell (${worker.pid})`, (await bareUnder(rootPid)).includes(worker.pid))

      // The pack was written as regular files beside the app's own files folder, under the hash of its pack.json.
      const native = join(appDataRoot(userData, origin), 'native')
      const folders = existsSync(native) ? readdirSync(native) : []
      const packHash = createHash('sha256').update(appFiles()['worker/pack.json'] as string).digest('hex')
      const echoFile = join(native, packHash, 'echo.js')
      check(`the pack is under native/<sha256 of pack.json> (${JSON.stringify(folders)})`, folders.includes(packHash) && existsSync(echoFile) && statSync(echoFile).isFile() && readFileSync(echoFile, 'utf8') === appFiles()['worker/echo.js'])

      check('the worker prints its arguments', await waitForFact(app, url, 'stdout') === ARGUMENTS_LINE)
      await press(app, url, 'ping')
      check('and echoes over IPC', await waitForFact(app, url, 'echo') === 'echo:ping')
      await press(app, url, 'endIpc')
      check('exit() resolves code 0 once the page ends the IPC', JSON.stringify(await waitForFact(app, url, 'exit')) === JSON.stringify({ code: 0, signal: null }))
      check('the process is gone', await goneWithin(worker.pid, 10_000))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await ipns.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('the person turns off a listed app\'s permission: the running worker stops, the next start is refused, and the list\'s next read does not turn it back on', async () => {
  await runPhase('bare-worker-turned-off', async (check) => {
    const ipns = await openIpnsApp({ listed: true })
    const { app, chrome, url, userData, origin } = ipns
    try {
      const rootPid = app.process().pid as number
      await ipns.waitPinned()
      check('the app starts its worker', (await startWorker(app, url)).ok)
      const worker = onlyWorker(await readBareReport(app, chrome))

      const { settings, card } = await openAppCard(app, chrome, origin)
      const row = await bareRow(card)
      check(`the app's panel in Settings shows the row on, and says where it comes from (${JSON.stringify(row)})`, row.on && row.note.includes('Granted by Orivon\'s list of known developers'))
      await flipBareRow(card, false)
      const closed = await waitForFact(app, url, 'closed') as { ok: boolean, error?: { code?: string } }
      check(`the running worker's closed rejects revoked (${JSON.stringify(closed)})`, !closed.ok && closed.error?.code === 'revoked')
      check('its process is gone', await goneWithin(worker.pid, 10_000))
      check('the choice is kept in the profile', existsSync(join(userData, 'bare-worker-off.json')))
      check('the row now says it was turned off', (await bareRow(card)).note.includes('You turned this off'))

      const refused = await startWorker(app, url)
      check(`the next start is refused denied: running a worker is turned off for this app (${JSON.stringify(refused)})`, !refused.ok && refused.error?.code === 'denied' && /^the consent gate refused: running a worker is turned off/.test(refused.error.message))
      await delay(ABSENCE_SETTLE_MS)
      check('and nothing was asked', await questionGone(app))

      // The list is read again, and the key is still on it: the person's choice stands.
      const readAt = allowListReadAt(userData) ?? 0
      check('the list is read again', await waitFor(() => (allowListReadAt(userData) ?? 0) > readAt, 10_000))
      const stillRefused = await startWorker(app, url)
      check(`after that read the start is refused the same way (${JSON.stringify(stillRefused)})`, !stillRefused.ok && stillRefused.error?.code === 'denied' && /turned off/.test(stillRefused.error.message))
      check('and the report shows no process', (await readBareReport(app, chrome)).workers.length === 0 && (await bareUnder(rootPid)).length === 0)

      // Turned on again, the same app starts: the refusal was the person's choice and nothing else.
      await flipBareRow(card, true)
      const again = await startWorker(app, url)
      check(`turned back on, it starts again (${JSON.stringify(again)})`, again.ok)
      await press(app, url, 'endIpc')
      await settings.close()
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await ipns.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('in a private window a listed app\'s program is off, with no question, until the person turns it on there', async () => {
  await runPhase('bare-worker-private-window', async (check) => {
    const ipns = await openIpnsApp({ listed: true, privateWindow: true })
    const { app, chrome, url, origin } = ipns
    try {
      const rootPid = app.process().pid as number
      await ipns.waitPinned()
      const refused = await startWorker(app, url)
      check(`the start is refused denied at the consent gate (${JSON.stringify(refused)})`, !refused.ok && refused.error?.code === 'denied' && /^the consent gate refused: running a worker is turned off/.test(refused.error.message))
      await delay(ABSENCE_SETTLE_MS)
      check('nothing was asked, and no program runs', await questionGone(app) && (await bareUnder(rootPid)).length === 0)

      const { settings, card } = await openAppCard(app, chrome, origin)
      const row = await bareRow(card)
      check(`its row in Settings is off and says it is the private window (${JSON.stringify(row)})`, !row.on && row.note.includes('Off in a private window until you turn it on'))
      await flipBareRow(card, true)
      const started = await startWorker(app, url)
      check(`turned on there, it starts (${JSON.stringify(started)})`, started.ok)
      await press(app, url, 'endIpc')
      await settings.close()
    } finally {
      await ipns.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a key that leaves the allow-list stops its running worker and is refused at the next start; listed again, it starts again', async () => {
  await runPhase('bare-worker-unlisted', async (check) => {
    const ipns = await openIpnsApp({ listed: true })
    const { app, chrome, url, userData } = ipns
    try {
      const rootPid = app.process().pid as number
      await ipns.waitPinned()
      check('the app starts its worker', (await startWorker(app, url)).ok)
      const worker = onlyWorker(await readBareReport(app, chrome))

      writeAllowList(ipns.listFile, [ipns.otherKey])
      const closed = await waitForFact(app, url, 'closed') as { ok: boolean, error?: { code?: string } }
      check(`the running worker's closed rejects revoked once the list is read (${JSON.stringify(closed)})`, !closed.ok && closed.error?.code === 'revoked')
      check('its process is gone', await goneWithin(worker.pid, 10_000))
      check('the host recorded why it stopped it', new RegExp(`a worker ended: pid ${String(worker.pid)}, .*stopped \\(unlisted\\)`).test(mainOutput(app)))

      const refused = await startWorker(app, url)
      check(`the next start is refused denied at the consent gate (${JSON.stringify(refused)})`, !refused.ok && refused.error?.code === 'denied' && /^the consent gate refused: only an app published under a listed key/.test(refused.error.message))
      await delay(ABSENCE_SETTLE_MS)
      check('nothing was asked, and no process runs', await questionGone(app) && (await bareUnder(rootPid)).length === 0)

      // The grant is derived from the list at each start and never stored: the key listed again starts again.
      const readAt = allowListReadAt(userData) ?? 0
      writeAllowList(ipns.listFile, [ipns.key])
      check('the list is read again', await waitFor(() => (allowListReadAt(userData) ?? 0) > readAt, 10_000))
      const again = await startWorker(app, url)
      check(`listed again, the same app starts with no question (${JSON.stringify(again)})`, again.ok && await questionGone(app))
      await press(app, url, 'endIpc')
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await ipns.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('closing the page that started a worker ends the worker and leaves no process', async () => {
  await runPhase('bare-worker-page-closed', async (check) => {
    const loopback = await openLoopbackApp()
    const { app, chrome, url } = loopback
    try {
      const rootPid = app.process().pid as number
      const before = await pressRun(app, url)
      await allowWithTwoPresses(app)
      check('the page starts its worker', (await waitForRun(app, url, before)).ok)
      const worker = onlyWorker(await readBareReport(app, chrome))
      check(`its process runs under the shell (${worker.pid})`, (await bareUnder(rootPid)).includes(worker.pid))

      // A second tab keeps the window, and the app's own tab is closed from its close button.
      const [appTab] = await tabIds(chrome)
      await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('tab.new') })
      await chrome.click(`[data-id="${appTab as string}"] .close`)
      check('the process is gone once the page is', await goneWithin(worker.pid, 15_000))
      check(`the host ended it and says why (${mainOutput(app).split('\n').filter((line) => line.includes(`pid ${String(worker.pid)}`)).join(' | ').slice(0, 300)})`, new RegExp(`a worker ended: pid ${String(worker.pid)}, .*stopped \\((released|last-page)\\)`).test(mainOutput(app)))
      const reading = await readBareReport(app, chrome)
      check(`the report lists no worker and no handle is held (${JSON.stringify({ workers: reading.workers, handles: reading.handles })})`, reading.workers.length === 0 && reading.handles.held === 0)
      check('no Bare process is left under the shell', (await bareUnder(rootPid)).length === 0)
    } finally {
      await loopback.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('quitting Orivon ends a running worker and leaves no process', async () => {
  await runPhase('bare-worker-quit', async (check) => {
    const loopback = await openLoopbackApp()
    const { app, chrome, url } = loopback
    try {
      const before = await pressRun(app, url)
      await allowWithTwoPresses(app)
      check('the page starts its worker', (await waitForRun(app, url, before)).ok)
      const worker = onlyWorker(await readBareReport(app, chrome))
      check(`its process runs (${worker.pid})`, await bareRunning(worker.pid))

      // The shell quits by itself, and the process is looked at before the harness could kill anything: only the pid is left to ask about.
      await app.close()
      check('the process is gone once the shell has quit', await goneWithin(worker.pid, 15_000))
      check(`the host stopped it at quit (${mainOutput(app).split('\n').filter((line) => line.includes(`pid ${String(worker.pid)}`)).join(' | ').slice(0, 300)})`, new RegExp(`stopping a worker \\(quit\\), pid ${String(worker.pid)}`).test(mainOutput(app)))
    } finally {
      await loopback.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a start while the whole browser is on a tunnel is refused unavailable at the route gate, with no question, and starts no process', async () => {
  await runPhase('bare-worker-route', async (check) => {
    const socks = await startSocks5Fixture({ preferAuth: true })
    let loopback: Awaited<ReturnType<typeof openLoopbackApp>> | undefined
    try {
      loopback = await openLoopbackApp({
        seedProfile: async (userDataDir) => {
          writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'network.tunnel.everywhere': true } }))
        }
      })
      const { app, chrome, url } = loopback
      const rootPid = app.process().pid as number
      const answer = await startWorker(app, url)
      check(`run is refused unavailable, and the message names the route gate and the tunnel (${JSON.stringify(answer)})`, !answer.ok && answer.error?.code === 'unavailable' && /^the route gate refused: (this app|the whole browser) goes through a tunnel/.test(answer.error.message))
      const reading = await readBareReport(app, chrome)
      check(`the report records the refusal at the route gate (${JSON.stringify(reading.refusals)})`, reading.refusals.some((refusal) => refusal.gate === 'route' && refusal.code === 'unavailable'))
      check('nothing was asked', await questionGone(app))
      check('no worker is listed and no process runs', reading.workers.length === 0 && (await bareUnder(rootPid)).length === 0)
    } finally {
      await loopback?.close()
      await socks.close()
    }
  })
}, TEST_TIMEOUT_MS)

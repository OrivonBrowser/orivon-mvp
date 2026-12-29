// The AI agent's panel and the switch that ends its work, in the real shell, with the fixture agent of test/apps/integrations/agent-fixture/.
// A fresh profile has AI agents off: no host runs, and the side panel's entry says the browser's own agent is off and points to Settings.
// Adding the fixture agent says the question turns AI agents on, and does; the question about replacing the browser's own is answered
// Replace. The agent is then an entry of the side panel in every window: its panel page
// opens beside the page in the agent's own host session (never a second host), under a frame the browser draws (the agent's name and site,
// a full view, Stop), reaches the agent's hidden page over a BroadcastChannel, and has no network either. Stop, and the Settings switch
// turned off, each answer a code call the agent held open `closed`, end its panel and its host, and the agent starts fresh when opened
// again. The toolbar button is there with no agent set up, and in a private window, which says no agent is allowed there until the person
// allows one and then opens it. The bug report states the switch, the agent in use,
// whether a panel is open and how its work last ended.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ai-agent-panel.test.ts
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { runCommand, waitOverlay } from '../support/auth-support.js'
import { launchShell } from '../support/qa-helpers.js'
import { pickableDir } from '../support/pickable-dir.js'
import { answerQuestion, nativeDialogsAsked, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { addFrom, AGENT_NAMES, AGENT_OWNERS, BUILT_IN_NAME, installedOutcomes, NAME_A, ORIGIN_A, PRINCIPAL_A, REPLACE_TITLE, SITE_A, startAgentSites, storedSetting } from './ai-agent-support.js'
import {
  framedOverlay, holdCall, hostPages, hostState, live, PANEL_URL, panelPage, panelPages, recordScores, reportedAgent, scoreCalls, sidePanel, slowCallOpen,
  slowCallsWithdrawn, SLOW_SITE, toggleAgent, viewAt
} from './ai-agent-panel-support.js'
import { treeOf } from '../../src/packages/agent/e2e/builtin-agent-workspace-support.js'
import { seam } from './channel-support.js'
import { KINDS, startProbes } from './seal-probe-support.js'
import type { Kind } from './seal-probe-support.js'

/** Every way the probe page tries to leave that is not a navigation or a hint this build does not act on from a page. */
const ATTEMPTS: readonly Kind[] = KINDS.filter((kind) => kind !== 'navigation' && kind !== 'dns-prefetch' && kind !== 'preconnect')
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const aiSwitch = (page: Page) => page.locator('#row-ai-agent input[type=checkbox]')

/** Opens Settings in front, where the switch can be pressed (a tab behind another cannot be clicked), and presses the switch of the AI agent row. */
async function pressAgentSwitch (app: ElectronApplication, chrome: Page): Promise<void> {
  const page = await openSettings(app, chrome, '/integrations/type/ai-agent')
  await page.waitForSelector('#row-ai-agent .switch')
  await page.locator('#row-ai-agent .switch').click()
}

/** Runs every attempt of the probe page in the page `run` evaluates in, against loopback probes of its own, and says which kinds reached one. */
async function reached (run: (config: { kinds: readonly Kind[], ports: unknown, token: string }) => Promise<unknown>): Promise<{ report: Record<string, string>, reached: string[] }> {
  const probes = await startProbes()
  try {
    const report = await run({ kinds: ATTEMPTS, ports: probes.ports, token: Math.random().toString(36).slice(2, 10) }) as Record<string, string>
    await delay(ABSENCE_SETTLE_MS * 2)
    return { report, reached: probes.reached() }
  } finally {
    await probes.close()
  }
}

it('[app:ai-agent-panel-beside-page-framed-by-browser] [app:ai-agent-off-by-default-stop-and-switch-end-its-work] the AI agent is off in a fresh profile, adding it turns agents on, its panel opens beside the page under the browser\'s frame in every window with no network, and Stop and the switch end its work', async () => {
  await runPhase('ai-agent-panel', async (record) => {
    // Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it.
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
      record(name, pass, detail)
    }
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startAgentSites()
      app = await launchPhase(rig, { names: AGENT_NAMES, owners: AGENT_OWNERS })
      const running = app
      const chrome = findChrome(app)
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. a fresh profile: AI agents are off, no host runs, and the entry says the browser's own agent is off ----
      const settings = await openSettings(app, chrome, '/integrations/type/ai-agent')
      await settings.waitForSelector('#row-ai-agent')
      check('the switch of AI agents is there, on the AI agent place of Integrations, and off in a fresh profile', await settings.locator('#row-ai-agent').textContent().then((text) => (text ?? '').includes('AI agent')) && !(await aiSwitch(settings).isChecked()))
      check('and no agent host runs', (await live(app)).length === 0 && (await hostPages(app)).length === 0)
      check('the toolbar button is there while AI agents are off', await chrome.locator('#ai-agent').isVisible())

      await chrome.click('#ai-agent')
      const noAgent = await waitOverlay(app, 'side-panel')
      await noAgent.waitForSelector('.sp-notice:not([hidden])')
      const noAgentText = (await noAgent.locator('.sp-notice-text').textContent()) ?? ''
      check(`the entry names the browser's own agent and says AI agents are off, pointing to Settings (${noAgentText})`, noAgentText.includes(`${BUILT_IN_NAME} is your AI agent`) && noAgentText.includes('AI agents are off') && (await noAgent.locator('.sp-notice-link').textContent()) === 'Open Settings')
      check('the picker names the entry AI agent', (await noAgent.locator('.sp-picker-name').textContent()) === 'AI agent')
      await noAgent.locator('.sp-notice-link').click()
      check('its link takes Settings to the AI agent switch, which has the keyboard', await waitFor(async () => await settings.evaluate(() => document.getElementById('row-ai-agent')?.contains(document.activeElement) === true).catch(() => false), 30_000))
      await toggleAgent(app)
      check('the same key closes the panel again', await waitFor(async () => !(await sidePanel(running)).open, 10_000))

      // ---- 2. adding the agent says it turns AI agents on, and does ----
      await addFrom(app, ORIGIN_A)
      const adding = await waitQuestion(app)
      await adding.waitForSelector('.q:not(.arming)')
      const question = await readQuestion(adding)
      check(`the add question says adding the agent turns AI agents on (${question.message})`, question.message.includes('AI agents are off in your browser') && question.message.includes(`adding ${NAME_A} turns them on`))
      await answerQuestion(app, 'Add to browser')
      const replacing = await waitQuestion(app)
      await replacing.waitForSelector('.q:not(.arming)')
      check('the agent is added beside the browser\'s own, and the question asks to replace it', (await readQuestion(replacing)).title === REPLACE_TITLE)
      await answerQuestion(app, 'Replace')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      check('the switch is on in the profile once the agent is added', await waitFor(() => storedSetting(userData, 'ai.agent') === true, 20_000))
      await settings.reload()
      await settings.waitForSelector('#row-ai-agent')
      check('and the Settings row shows it on', await waitFor(async () => await aiSwitch(settings).isChecked(), 20_000))
      check('the toolbar button is still there', await chrome.locator('#ai-agent').isVisible())

      // ---- 3. the panel opens beside the page under the browser's frame ----
      await runCommand(chrome, 'aiAgent.toggle')
      const panel = await panelPage(app)
      const overlay = await framedOverlay(app)
      const shown = await sidePanel(app)
      check(`the side panel shows the agent's entry (${JSON.stringify(shown.guest)})`, shown.open && shown.view === 'ai:agent' && shown.guest?.id === 'ai:agent')
      check('the browser draws the agent\'s name and site, so a page cannot pass for the browser\'s own UI', (await overlay.locator('.sp-frame-name').textContent()) === NAME_A && (await overlay.locator('.sp-frame-site').textContent()) === SITE_A)
      check('with a Stop and a full view', (await overlay.locator('.sp-frame-stop').textContent()) === 'Stop' && (await overlay.locator('.sp-frame-full').textContent()) === 'Full view')
      const placed = await viewAt(app, PANEL_URL)
      check(`the agent's page sits in the panel's body, below the header and the frame (${JSON.stringify([placed, shown.body])})`,
        placed !== null && shown.body !== null && placed.x === shown.body.x && placed.y === shown.body.y && placed.width === shown.body.width && placed.height === shown.body.height && placed.visible && shown.body.y >= 40 + 32)
      check('beside the page: the panel takes the right of the window and the page keeps the rest', placed !== null && placed.x > 300 && placed.x + placed.width <= (await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getContentSize()[0] ?? 0)))
      check('the toolbar button is pressed', await waitFor(async () => (await chrome.locator('#ai-agent').getAttribute('aria-pressed')) === 'true', 10_000))
      check('one host serves the agent: its hidden page is up and so is the panel, in the same session', (await live(app)).join() === PRINCIPAL_A && (await hostPages(app)).filter((host) => host.url === PANEL_URL).length === 1 && (await hostPages(app)).filter((host) => host.url === `${ORIGIN_A}/index.html`).length === 1)

      // The panel and the host reach each other over a BroadcastChannel, and nothing else.
      check('the panel page and the agent\'s page reach each other: the page says hello and is acknowledged', await waitFor(async () => (await panel.evaluate(() => (window as unknown as { __panelState: () => { acknowledged: boolean } }).__panelState().acknowledged)), 20_000))
      await panel.evaluate(() => { (window as unknown as { askHost: (text: string) => void }).askHost('ping') })
      check('and a question comes back as the fixture\'s echo', await waitFor(async () => (await panel.locator('#answer').textContent()) === 'ping', 20_000))
      check('the hidden page heard both', (await hostState(app)).heard.join() === 'hello,ask')
      check('and the panel reads what the host stored, because they share a session', await panel.evaluate(() => (window as unknown as { __panelState: () => { local: string | null } }).__panelState().local) === 'yes')

      // The panel has no network either.
      const sealed = await reached(async (config) => await panel.evaluate(async (given) => await (window as unknown as { runSealProbe: (config: unknown) => Promise<unknown> }).runSealProbe(given), config))
      check(`nothing the panel page tries reaches the probe (${JSON.stringify(sealed.reached)})`, sealed.reached.length === 0)
      check(`and the panel ran every attempt (${Object.keys(sealed.report).length})`, ATTEMPTS.every((kind) => kind in sealed.report))

      // ---- 4. the full view widens the panel across the page, and goes back ----
      const side = await sidePanel(app)
      await overlay.locator('.sp-frame-full').click()
      check('Full view widens the panel across the page area', await waitFor(async () => (await sidePanel(running)).width > side.width + 200 && (await sidePanel(running)).guest?.full === true, 20_000))
      check('and the page of the agent follows it', await waitFor(async () => {
        const widened = await viewAt(running, PANEL_URL)
        return widened !== null && widened.width > (placed?.width ?? 0) + 200
      }, 20_000))
      check('the control now offers the way back', await waitFor(async () => (await overlay.locator('.sp-frame-full').textContent()) === 'Back to side', 20_000))
      await overlay.locator('.sp-frame-full').click()
      check('Back to side returns the panel to the width it had', await waitFor(async () => (await sidePanel(running)).width === side.width && (await sidePanel(running)).guest?.full === false, 20_000))

      // ---- 5. every window has the entry, and a second window's panel is a second view on the same host ----
      await runCommand(chrome, 'window.new')
      expect(await waitFor(async () => { try { await sidePanel(running, 1); return true } catch { return false } }, 30_000)).toBe(true)
      await toggleAgent(app, 1)
      expect(await waitFor(() => panelPages(running).length === 2, 30_000)).toBe(true)
      expect(await waitFor(async () => (await sidePanel(running, 1)).guest?.frame?.name === NAME_A, 30_000)).toBe(true)
      const second = await sidePanel(app, 1)
      check(`the second window's panel shows the agent too (${JSON.stringify(second.guest)})`, second.open && second.view === 'ai:agent' && second.guest?.frame?.name === NAME_A)
      check('and no second host starts for it', (await live(app)).join() === PRINCIPAL_A && (await hostPages(app)).filter((host) => host.url === `${ORIGIN_A}/index.html`).length === 1)
      await toggleAgent(app, 1)
      check('closing that panel ends its view and leaves the first window\'s', await waitFor(() => panelPages(running).length === 1, 20_000) && (await sidePanel(app, 0)).open)

      // ---- 6. Stop answers a call the agent held open closed, ends its panel and its host ----
      await recordScores(app, true)
      await holdCall(app, SLOW_SITE)
      check('the agent has a code call in flight that the router has not answered', await slowCallOpen(app))
      await overlay.locator('.sp-frame-stop').click()
      check('Stop withdraws the request at the router', await slowCallsWithdrawn(app))
      check('and ends the agent\'s host and its panel', await waitFor(async () => (await live(running)).length === 0 && (await hostPages(running)).length === 0 && panelPages(running).length === 0, 30_000))
      await overlay.waitForSelector('.sp-notice:not([hidden])')
      const stopped = (await overlay.locator('.sp-notice-text').textContent()) ?? ''
      check(`the entry says the agent was stopped and starts fresh (${stopped})`, stopped.includes(`${NAME_A} was stopped`) && stopped.includes('starts again, fresh') && (await overlay.locator('.sp-notice-link').textContent()) === 'Start it again')
      check('the Stop did not turn the switch off', storedSetting(userData, 'ai.agent') === true)
      const afterStop = await reportedAgent(app, chrome)
      check(`the report states it: the switch, the agent in use, no panel open and a Stop that ended a call (${JSON.stringify(afterStop)})`,
        afterStop.switchOn && afterStop.inUse === 'helper' && !afterStop.panelOpen && afterStop.lastEnd?.by === 'stop' && (afterStop.lastEnd.calls) >= 1 && afterStop.lastEnd.secondsAgo >= 0)

      // ---- 7. after Stop the agent starts fresh when it is opened again ----
      await overlay.locator('.sp-notice-link').click()
      const fresh = await panelPage(app)
      check('the next open starts a new host and a new panel', await waitFor(async () => (await live(running)).join() === PRINCIPAL_A, 30_000))
      check('its page is fresh: it remembers no call and has heard only this panel', await waitFor(async () => (await hostState(running)).calls.length === 0 && (await hostState(running)).heard.join() === 'hello', 20_000))
      check('and the panel reaches it again', await waitFor(async () => await fresh.evaluate(() => (window as unknown as { __panelState: () => { acknowledged: boolean } }).__panelState().acknowledged), 20_000))
      const reopened = await reportedAgent(app, chrome)
      check('the report now says a panel is open, and keeps how the work last ended', reopened.panelOpen && reopened.lastEnd?.by === 'stop')

      // ---- 8. the Settings switch turned off ends the work the same way ----
      const before = (await scoreCalls(app)).filter((call) => call.address === SLOW_SITE).length
      await holdCall(app, SLOW_SITE)
      check('the fresh agent has a call in flight', await waitFor(async () => (await scoreCalls(running)).filter((call) => call.address === SLOW_SITE && !call.aborted).length > 0 && (await scoreCalls(running)).filter((call) => call.address === SLOW_SITE).length > before, 30_000))
      await pressAgentSwitch(running, chrome)
      check('the switch off is stored (the file keeps no value for the default)', await waitFor(() => storedSetting(userData, 'ai.agent') !== true, 20_000))
      check('it withdraws the request at the router', await slowCallsWithdrawn(app))
      check('and ends the agent\'s host and its panel', await waitFor(async () => (await live(running)).length === 0 && (await hostPages(running)).length === 0 && panelPages(running).length === 0, 30_000))
      const offText = await waitFor(async () => ((await overlay.locator('.sp-notice-text').textContent()) ?? '').includes('AI agents are off'), 20_000)
      check('the entry says AI agents are off and points to Settings', offText && (await overlay.locator('.sp-notice-link').textContent()) === 'Open Settings')
      const afterOff = await reportedAgent(app, chrome)
      check(`the report states the switch off, no agent in use and how the work ended (${JSON.stringify(afterOff)})`, !afterOff.switchOn && afterOff.inUse === null && !afterOff.panelOpen && afterOff.lastEnd?.by === 'switch-off' && afterOff.lastEnd.calls >= 1)
      await delay(ABSENCE_SETTLE_MS)
      check('nothing starts the host again while the switch is off', (await live(app)).length === 0)

      // ---- 9. the switch on again brings the agent back, fresh ----
      await pressAgentSwitch(running, chrome)
      check('the switch on is stored', await waitFor(() => storedSetting(userData, 'ai.agent') === true, 20_000))
      check('the panel on the entry opens the agent again', await waitFor(async () => panelPages(running).length === 1 && (await live(running)).join() === PRINCIPAL_A, 30_000))

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // ---- 10. a private window says no agent is allowed there, and opens the agent once it is ----
      const installedFile = join(userData, 'integrations', 'installed.json')
      const installed = JSON.parse(readFileSync(installedFile, 'utf8')) as { entries: Array<{ id: string, privateWindows?: boolean }> }
      const privateWindow = await launchShell({ args: ['--orivon-private'], reuseProfile: userData })
      try {
        check('a private window has the AI agent entry and its toolbar button, with no agent allowed there', (await sidePanel(privateWindow.app)).accepts && await waitFor(async () => await privateWindow.chrome.locator('#ai-agent').isVisible(), 20_000))
        await privateWindow.chrome.click('#ai-agent')
        const notAllowed = await waitOverlay(privateWindow.app, 'side-panel')
        await notAllowed.waitForSelector('.sp-notice:not([hidden])')
        const notAllowedText = (await notAllowed.locator('.sp-notice-text').textContent()) ?? ''
        check(`the button opens the entry, which says no agent is allowed in private windows, with no link (${notAllowedText})`, notAllowedText.includes('No AI agent is allowed in private windows') && !(await notAllowed.locator('.sp-notice-link').isVisible()))
        await delay(ABSENCE_SETTLE_MS)
        check('and no page of the agent opens', panelPages(privateWindow.app).length === 0)
      } finally {
        await closeElectron(privateWindow.app, { keepProfile: true })
      }
      for (const entry of installed.entries) if (entry.id.endsWith('#helper')) entry.privateWindows = true
      writeFileSync(installedFile, JSON.stringify(installed))
      const allowed = await launchShell({ args: ['--orivon-private'], reuseProfile: userData })
      try {
        check('an agent allowed in private windows has its toolbar button there', await waitFor(async () => await allowed.chrome.locator('#ai-agent').isVisible(), 20_000))
        await allowed.chrome.click('#ai-agent')
        check('which opens the agent\'s page', await waitFor(() => panelPages(allowed.app).length === 1, 30_000))
      } finally {
        await closeElectron(allowed.app)
      }
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

const SAVED = [{ path: 'index.html', text: '<p>a</p>' }, { path: 'css/site.css', text: 'p {}' }]
const SAVED_TREE = { 'css/site.css': 'p {}', 'index.html': '<p>a</p>' }

it('[app:ai-agent-panel-saves-a-folder-only-where-the-person-picks] the panel of an agent the person added saves files into the folder they pick, only on their press, never outside it, over a file, through a link or into the browser\'s own data', async () => {
  await runPhase('ai-agent-panel-save', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
      record(name, pass, detail)
    }
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startAgentSites()
      app = await launchPhase(rig, { names: AGENT_NAMES, owners: AGENT_OWNERS })
      const running = app
      const chrome = findChrome(app)
      await stubNativeDialogs(app)
      await addFrom(app, ORIGIN_A)
      await (await waitQuestion(app)).waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      await (await waitQuestion(app)).waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Replace')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      await runCommand(chrome, 'aiAgent.toggle')
      const panel = await panelPage(app)
      const asked = async (): Promise<number> => (await nativeDialogsAsked(running)).filter((name) => name === 'showOpenDialog').length
      const answer = async (): Promise<string> => (await panel.locator('#saved').textContent()) ?? ''
      /** Presses Save with `files`, the folder the picker answers being `folder` (none: the person cancels), and reads the answer. */
      const press = async (files: unknown, folder?: string): Promise<{ outcome?: string, files?: number, words?: string }> => {
        await stubNativeDialogs(running, { open: folder === undefined ? [] : [folder] })
        await panel.evaluate((given) => { (window as unknown as { files: unknown }).files = given; document.getElementById('saved')!.textContent = '' }, files)
        await panel.locator('#save').click()
        expect(await waitFor(async () => (await answer()) !== '', 30_000)).toBe(true)
        return JSON.parse(await answer()) as { outcome?: string, files?: number, words?: string }
      }

      check('the agent\'s hidden page is given no way to save', await seam<string>(app, 'call', PRINCIPAL_A, 'hostHasPanelBridge') === 'undefined')

      // Every evaluate grants the page a press that lasts a few seconds: the call is made after the one that started it has run out.
      const folder = pickableDir('orivon-agent-panel-save-')
      await stubNativeDialogs(app, { open: [folder] })
      await panel.evaluate(() => {
        const page = window as unknown as { orivonAgentPanel?: { saveFolder: (files: unknown) => Promise<unknown> }, bare?: unknown }
        setTimeout(() => { page.orivonAgentPanel?.saveFolder([{ path: 'bare.txt', text: 'x' }]).then((result) => { page.bare = result }, (error: unknown) => { page.bare = { error: String(error) } }) }, 7000)
      })
      await panel.waitForFunction(() => (window as unknown as { bare?: unknown }).bare !== undefined, undefined, { timeout: 30_000, polling: 250 })
      const bare = JSON.stringify(await panel.evaluate(() => (window as unknown as { bare?: unknown }).bare))
      check(`with no fresh press nothing is saved and no picker opens (${bare})`, bare === JSON.stringify({ outcome: 'refused', words: 'Nothing is saved until you press Save as a folder.' }) && (await asked()) === 0)

      const escaped = await press([{ path: 'ok.txt', text: 'x' }, { path: '../escape.txt', text: 'x' }], folder)
      check(`a path out of the folder is refused before the picker opens (${JSON.stringify(escaped)})`, escaped.outcome === 'refused' && (await asked()) === 0 && !existsSync(join(dirname(folder), 'escape.txt')) && Object.keys(treeOf(folder)).length === 0)

      const saved = await press(SAVED, folder)
      check(`a press saves exactly the files into the folder the person picks (${JSON.stringify(saved)})`, saved.outcome === 'saved' && saved.files === 2 && JSON.stringify(treeOf(folder)) === JSON.stringify(SAVED_TREE) && (await asked()) === 1)
      const again = await press(SAVED, folder)
      check(`a second save overwrites nothing and says which file is there (${again.words ?? ''})`, again.outcome === 'refused' && again.words?.startsWith('The folder already holds a file named ') === true && (await asked()) === 1 && JSON.stringify(treeOf(folder)) === JSON.stringify(SAVED_TREE))

      const outside = pickableDir('orivon-agent-panel-outside-')
      const linked = pickableDir('orivon-agent-panel-link-')
      symlinkSync(outside, join(linked, 'css'), 'junction')
      const followed = await press(SAVED, linked)
      check(`a link in the folder is not followed (${followed.words ?? ''})`, followed.outcome === 'refused' && followed.words?.includes('link named css') === true && Object.keys(treeOf(outside)).length === 0 && !existsSync(join(linked, 'index.html')))

      const own = await press(SAVED, profileOf(app))
      check(`the browser's own data is never a place to save (${own.words ?? ''})`, own.outcome === 'refused' && own.words?.startsWith('That folder cannot be used: this folder holds Orivon\'s own data.') === true)
      check('cancelling the picker saves nothing and says so', (await press(SAVED)).outcome === 'cancelled')
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

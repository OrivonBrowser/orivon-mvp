// Saved logins as the browser's own vault Account behind PASSWORD_0_1. Two things a person or a page can observe from the
// real shell: the chooser names the Account that holds each login and fills from it, never listing another site's login
// or showing a password; and a page asking for PASSWORD_0_1 is treated exactly as it is for a code that does not exist,
// because only the browser may call it. A press in a real window moves the keyboard to the view under the pointer;
// Playwright's click does not, so the chooser spec presses through `pressOn`. The fixture servers listen on port 0.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { askUseTracked, callCode, readRows, registerBareSite, startAppServer } from '../integrations/use-support.js'
import type { AppServer } from '../integrations/use-support.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { pressOn, underVirtualDisplay, useRealFocus, webContentsFocused } from '../support/focus-helpers.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'

const SEAM = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
const ACCOUNT_LINE = 'Saved passwords (this computer)'

const FIELD = 'style="display:block;margin:12px;width:260px"'
const LOGIN = `<!doctype html><title>Sign in</title><body style="font:16px sans-serif"><form method="post" action="/welcome">
<input id="user" name="user" type="text" autocomplete="username" ${FIELD}><input id="pass" name="pass" type="password" autocomplete="current-password" ${FIELD}>
<button id="go" type="submit" style="margin:12px">Sign in</button></form></body>`

function handler (request: IncomingMessage, response: ServerResponse): void {
  if (request.method === 'POST') {
    request.resume()
    request.on('end', () => { html(response, '<!doctype html><title>Welcome</title><h1 id="ok">Welcome</h1>') })
    return
  }
  html(response, (request.url ?? '/').startsWith('/login') ? LOGIN : '<!doctype html><title>Other</title><p>Other</p>')
}

let site: FixtureServer
let elsewhere: FixtureServer
const apps: AppServer[] = []

beforeAll(async () => {
  site = await startServer(handler)
  elsewhere = await startServer(handler)
})

afterAll(async () => {
  await site.close()
  await elsewhere.close()
  await Promise.all(apps.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type App = ElectronApplication

const overlayPage = (app: App, name: string): Page | undefined => app.windows().find((w) => w.url().includes(`overlay=${name}`))
const shown = async (app: App, name: string): Promise<boolean> => await popoverShown(app, `overlay=${name}`)

async function waitShown (app: App, name: string): Promise<Page> {
  expect(await waitFor(async () => await shown(app, name)), `${name} shows`).toBe(true)
  expect(await waitFor(() => overlayPage(app, name) !== undefined)).toBe(true)
  const page = overlayPage(app, name) as Page
  await page.waitForSelector('.listbox-item')
  return page
}

async function visitFocused (app: App, chrome: Page, url: string): Promise<Page> {
  const view = await visit(app, chrome, url)
  await useRealFocus(app, view)
  return view
}

/** An answer that closes the overlay ends its page while the click is still being reported: that is the answer arriving, not a failure. */
const closing = async (action: Promise<unknown>): Promise<void> => { await action.catch((error: unknown) => { if (!/closed|detached|destroyed/i.test(String(error))) throw error }) }

/** Saves `user` and `pass` for the site by signing in and answering the prompt. */
async function saveLogin (app: App, chrome: Page, origin: string, user: string, pass: string): Promise<void> {
  const view = await visitFocused(app, chrome, `${origin}/login`)
  await view.click('#user')
  await view.fill('#user', user)
  await view.fill('#pass', pass)
  await view.click('#go')
  await view.waitForSelector('#ok')
  expect(await waitFor(async () => await shown(app, 'password-save'))).toBe(true)
  const prompt = overlayPage(app, 'password-save') as Page
  await prompt.waitForSelector('.btn.primary')
  await closing(prompt.click('.btn.primary'))
  expect(await waitFor(async () => !(await shown(app, 'password-save')))).toBe(true)
}

it.skipIf(!underVirtualDisplay())('the chooser names the Account that holds each login, lists only this site\'s, shows no password, and fills from that Account', async () => {
  const { app, chrome } = await launchShell({ env: SEAM })
  try {
    await saveLogin(app, chrome, elsewhere.origin, 'bob', 'pw-bob')
    await saveLogin(app, chrome, site.origin, 'ada', 'pw-one')

    const login = await visitFocused(app, chrome, `${site.origin}/login`)
    expect(await waitFor(async () => await chrome.evaluate(() => { const key = document.querySelector<HTMLElement>('#password-key'); return key !== null && !key.hidden }))).toBe(true)
    await chrome.click('#password-key')
    const chooser = await waitShown(app, 'password-fill')
    expect(await chooser.locator('.listbox-item .item-title').allTextContents()).toEqual(['ada'])
    expect(await chooser.locator('.listbox-item .pf-account').allTextContents()).toEqual([ACCOUNT_LINE])
    // The page of the chooser never held a password, and shows nothing of the other site's login.
    expect(await chooser.evaluate(() => document.documentElement.outerHTML)).not.toMatch(/pw-one|pw-bob/)
    expect(await chooser.evaluate(() => document.body.innerText)).not.toContain('bob')

    await closing(pressOn(app, chooser, '.listbox-item'))
    expect(await waitFor(async () => (await login.inputValue('#pass')) === 'pw-one')).toBe(true)
    expect(await login.inputValue('#user')).toBe('ada')
    expect(await waitFor(async () => !(await shown(app, 'password-fill'))), 'the chooser closes').toBe(true)
    await delay(ABSENCE_SETTLE_MS)
    expect(await webContentsFocused(app, login.url()), 'the page has the keyboard').toBe(true)

    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

/** What a site is shown and told when it asks for `code`, with the code's own name taken out so two codes can be compared. */
async function askedFor (app: App, chrome: Page, code: string): Promise<{ question: string, outcome: unknown, called: unknown, sheet: boolean }> {
  const server = await startAppServer()
  apps.push(server)
  // The same manifest for every code, so what differs between two answers is the code.
  await registerBareSite(app, server.origin, 'vault-probe')
  const view = await visit(app, chrome, `${server.origin}/`)
  const asked = askUseTracked(server, view, [code])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const said = await readQuestion(panel)
  const rows = await readRows(panel)
  await answerQuestion(app, said.buttons[0] ?? '')
  const outcome = await asked.outcome
  await delay(ABSENCE_SETTLE_MS)
  const sheet = !(await questionGone(app))
  if (sheet) await answerQuestion(app, 'Cancel')
  const called = await callCode(server, view, code, 'reveal', ['account', server.origin, 'id'])
  const scrub = (value: unknown): string => JSON.stringify(value).replaceAll(code, 'CODE').replaceAll(server.origin, 'ORIGIN')
  return { question: scrub({ ...said, rows }), outcome: JSON.parse(scrub(outcome)) as unknown, called: JSON.parse(scrub(called)) as unknown, sheet }
}

it('a page asking for PASSWORD_0_1 is asked, answered and held back exactly as for a code that does not exist', async () => {
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    const unknown = await askedFor(app, chrome, 'XMR_0_1')
    const passwords = await askedFor(app, chrome, 'PASSWORD_0_1')
    expect(passwords).toEqual(unknown)
    // Not a handle with functions, and not a call that gets anywhere.
    expect(passwords.outcome).not.toMatchObject({ handles: [{ functions: expect.arrayContaining(['reveal']) }] })
    expect(passwords.called).toEqual({ error: 'no-handle' })
    expect(passwords.question).not.toMatch(/password|login/i)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

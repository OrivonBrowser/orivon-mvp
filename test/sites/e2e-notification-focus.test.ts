// A page cannot bring its tab forward with `window.focus()`, or with a notification click it made up itself: only a
// click the system reports on its notification does (../../src/preload/notification-focus.ts). No notification is
// shown to a desktop here: the shell gets a session bus address nothing listens on.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/sites/e2e-notification-focus.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startAppServer, type AppServer } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, tabIds, waitFor } from '../support/smoke-helpers.mjs'

let server: AppServer

beforeAll(async () => { server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>chat</title><body>chat</body>' } }) })
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:page-cannot-take-the-focus] a background tab stays behind whatever its page calls or dispatches', async () => {
  const { app, chrome } = await launchShell({
    env: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent/orivon-e2e-bus' },
    seedProfile: async (dir: string) => { await writeFile(join(dir, 'notification-decisions.json'), JSON.stringify({ version: 1, origins: { [server.origin]: 'allow' } })) }
  })
  try {
    const page = await visit(app, chrome, `${server.origin}/`)
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('tab.new') })
    expect(await waitFor(async () => (await tabIds(chrome)).length === 2)).toBe(true)
    const active = async (): Promise<string | null> => await chrome.locator('.tab.active').getAttribute('data-id')
    const front = await active()
    await page.evaluate(() => {
      window.focus()
      const note = new Notification('hello')
      note.onclick = () => { window.focus() }
      note.dispatchEvent(new Event('click'))
      window.focus()
    })
    await delay(ABSENCE_SETTLE_MS)
    expect(await active()).toBe(front)
    expect(await page.evaluate(() => [Notification.permission, typeof Notification.requestPermission, new Notification('x') instanceof Notification])).toEqual(['granted', 'function', true])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

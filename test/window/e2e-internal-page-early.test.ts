// A page of Orivon's own opened the moment the first window shows, while web pages may not load yet: its calls are
// answered, so it draws what the profile holds. The channel of those pages is registered before their table of
// domains is built (`src/main/pages/internal-ipc.ts`), and a call made in between waits for it.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, waitFor, waitForChromeView } from '../support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 180_000
/** Long enough that the page is read while web pages are still held. */
const HOLD_MS = 30_000
const HOME = 'https://home.example/'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('draws the settings the profile holds on a page opened as soon as the window shows', async () => {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_TEST_WEB_READY_DELAY_MS: String(HOLD_MS) },
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'home.url': HOME } }))
    },
    chrome: false,
    webReady: false
  })
  try {
    const chrome = await waitForChromeView(app) as unknown as Page | undefined
    if (chrome === undefined) throw new Error('the first window has no chrome view')
    await chrome.waitForSelector('#address', { state: 'attached' })
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/behavior') })
    expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://settings')))).toBe(true)
    const settings = app.windows().find((window) => window.url().startsWith('orivon://settings')) as Page
    await settings.waitForSelector('#row-home-url input.text')
    expect(await settings.inputValue('#row-home-url input.text')).toBe(HOME)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

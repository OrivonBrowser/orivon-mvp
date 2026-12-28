// A site opened by its name with no manifest at its root is an ordinary website: the first visit reads the
// root for one, finds none and installs nothing, so a popup the site opens on another such site keeps its link back
// and the two pages exchange postMessage. A wiki whose pen hands its pages to an editor published the same way is the
// shape that needs it (DecentraWiki, in orivon-ports). Driven through the web3 update rig, so nothing leaves the
// machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-published-website-popup.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { activeTabInfo, findChrome, findViewShowing, tabViews, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { launchPhase, startRig } from './app-update-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 6 + APP_CLOSE_RACE_MS + 60_000
const PAYLOAD = { pages: ['first', 'second'], size: 3 }
const OPENER_ORIGIN = 'https://opener.eth'
const RECEIVER_ORIGIN = 'https://other.eth'
/** The address a name shows in the bar: any scheme but https (what the content is read as), then exactly the name and a slash. */
const SHOWN_AS = (name: string): RegExp => new RegExp(`^(?!https:)[a-z][a-z0-9+.-]*://${name.replaceAll('.', '\\.')}/$`)

const OPENER_SCRIPT = `window.log = []
document.getElementById('open').addEventListener('click', () => {
  const opened = window.open(document.getElementById('open').dataset.target, '_blank')
  window.log.push({ opened: opened !== null })
  window.addEventListener('message', (event) => {
    if (event.source !== opened) return
    window.log.push({ from: event.origin, type: event.data && event.data.type })
    if (event.data && event.data.type === 'ready') opened.postMessage({ type: 'payload', payload: ${JSON.stringify(PAYLOAD)} }, event.origin)
  })
})
`
const RECEIVER_SCRIPT = `window.received = null
window.hadOpener = window.opener !== null
window.addEventListener('message', (event) => {
  if (event.source !== window.opener || !event.data || event.data.type !== 'payload') return
  window.received = { from: event.origin, payload: event.data.payload }
  window.opener.postMessage({ type: 'received' }, event.origin)
})
if (window.opener) window.opener.postMessage({ type: 'ready' }, '*')
`

/** What `read` finds once it finds something; the suite's `waitFor` answers only true or false. */
async function found<T> (read: () => Promise<T | false | null | undefined> | T | false | null | undefined, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value !== false && value !== null && value !== undefined) return value
    if (Date.now() >= deadline) throw new Error('timed out waiting for the page')
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:published-website-popup-keeps-opener] a site published with no manifest stays a website, and its popup on another keeps the link back', async () => {
  await runPhase('published-website-popup', async (check) => {
    const rig = await startRig({
      opener: {
        'index.html': '<!doctype html><meta charset="utf-8"><title>opener fixture</title><body><button id="open">open</button><script src="opener.js"></script></body>',
        'opener.js': OPENER_SCRIPT
      },
      other: {
        'index.html': '<!doctype html><meta charset="utf-8"><title>receiver fixture</title><body>receiver<script src="receiver.js"></script></body>',
        'receiver.js': RECEIVER_SCRIPT
      }
    }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { 'opener.eth': 'opener', 'other.eth': 'other' } })
      const running = app
      const chrome = findChrome(app)

      await clickAddressBarRetrying(chrome, `${OPENER_ORIGIN}/`)
      const opened = await waitForTab(chrome, { title: 'opener fixture' })
      check('the opening site loads', opened.ok)
      const shown = (await activeTabInfo(chrome)).address ?? ''
      check(`the bar shows the whole name and nothing else (${shown})`, SHOWN_AS('opener.eth').test(shown))
      const page = findViewShowing(app, chrome, `${OPENER_ORIGIN}/`)
      if (page === undefined) throw new Error('no view shows the opening site')
      await page.evaluate((target: string) => { (document.getElementById('open') as HTMLElement).dataset['target'] = target }, `${RECEIVER_ORIGIN}/`)
      await page.click('#open')

      // Re-found on every poll: the receiving tab's page is the one that runs the receiver.
      const received = await found(async () => {
        const view = (tabViews(running, chrome) as Page[]).find((v) => v.url().startsWith(RECEIVER_ORIGIN))
        if (view === undefined) return null
        return await view.evaluate(() => {
          const w = window as unknown as { received: unknown, hadOpener: boolean }
          return w.received === null || w.received === undefined ? null : { received: w.received, hadOpener: w.hadOpener }
        }).catch(() => null)
      })
      check('[app:published-website-popup-keeps-opener] the popup on the other published site has window.opener', received.hadOpener)
      expect(received.received).toEqual({ from: OPENER_ORIGIN, payload: PAYLOAD })
      const log = await found(async () => {
        const entries: Array<{ type?: string }> = await page.evaluate(() => (window as unknown as { log: Array<{ type?: string }> }).log).catch(() => [])
        return entries.some((entry) => entry.type === 'received') ? entries : null
      })
      expect(log).toEqual([{ opened: true }, { from: RECEIVER_ORIGIN, type: 'ready' }, { from: RECEIVER_ORIGIN, type: 'received' }])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

// An installed app is asked for a site permission as a website is, and the person's answer is kept, whether it holds a grant or not.
// and so is one that holds grants: its manifest decides only the kinds it declares. Both are served
// from the loader's cache, and the page asks for the same thing: the person's location. What the app's own
// `permissions.query` reads for those permissions is checked with it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-site-permissions.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { Manifest } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS, seedSiteAnswers, visit } from '../support/qa-helpers.js'
import { delay, findViewShowing, popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { serveApp } from '../node-runtime/pinned-app.js'

const BARE = 'https://app-site-permissions-bare-e2e.orivon.test'
const GRANTED = 'https://app-site-permissions-granted-e2e.orivon.test'

const PAGE = '<!doctype html><title>site permissions</title><body><button id="geo">geo</button><button id="notify">notify</button><script src="/app.js"></script></body>'
const SCRIPT = `window.__r = {}
document.getElementById('geo').addEventListener('click', () => {
  navigator.geolocation.getCurrentPosition(() => { window.__r.geo = 'position' }, (e) => { window.__r.geo = 'code' + e.code })
})
document.getElementById('notify').addEventListener('click', () => { Notification.requestPermission().then((result) => { window.__r.notify = result }) })`

let app: ElectronApplication
let chrome: Page

const manifestOf = (id: string, capabilities: Manifest['capabilities']): Manifest => ({ orivonApiVersion: 0, id: `app.orivon.behaviour.${id}`, name: `Behaviour ${id}`, version: '1.0.0', entry: 'index.html', capabilities })
const files = { '/index.html': new TextEncoder().encode(PAGE), '/app.js': new TextEncoder().encode(SCRIPT) }
const promptShown = async (): Promise<boolean> => await popoverShown(app, 'overlay=site-prompt')
const promptPage = (): Page | undefined => app.windows().filter((w) => w.url().includes('overlay=site-prompt') && !w.isClosed()).at(-1)

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  expect(await serveApp(app, BARE, manifestOf('site-permissions-bare', {}), null, files)).toEqual({ granted: true, registered: true })
  const connect = ['site-permissions.test:9']
  expect(await serveApp(app, GRANTED, manifestOf('site-permissions-granted', { net: { tcp: { connect } } }), 'tcp.connect', files, connect)).toEqual({ granted: true, registered: true })
}, 180_000)

afterAll(async () => {
  await app.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function open (origin: string): Promise<Page> {
  await clickAddressBarRetrying(chrome, `${origin}/`)
  expect((await waitForTab(chrome, { address: `${origin}/` })).ok).toBe(true)
  expect(await waitFor(() => findViewShowing(app, chrome, `${origin}/`) !== undefined)).toBe(true)
  const page = findViewShowing(app, chrome, `${origin}/`) as Page
  await page.waitForLoadState('load')
  return page
}

const result = async (page: Page): Promise<unknown> => {
  expect(await waitFor(async () => await page.evaluate(() => (window as unknown as { __r: Record<string, unknown> }).__r.geo !== undefined))).toBe(true)
  return await page.evaluate(() => (window as unknown as { __r: Record<string, unknown> }).__r.geo)
}

it('[app:installed-app-without-grants-is-asked-as-a-website] an installed app that holds no grant is asked for a site permission, and its answer is kept', async () => {
  const view = await open(BARE)
  expect(await promptShown()).toBe(false)
  await view.click('#geo')
  expect(await waitFor(async () => await promptShown())).toBe(true)
  const prompt = promptPage() as Page
  // The overlay is shown before its page has drawn the question (the page loads cold), so wait for the buttons before reading its words.
  await prompt.waitForSelector('.site-prompt .btn-row')
  expect(await prompt.locator('.origin').allTextContents()).toEqual([BARE])
  expect(await prompt.locator('.sp-text').allTextContents()).toEqual(['wants to know your location'])
  await prompt.waitForSelector('.site-prompt:not(.arming)')
  await prompt.click('.btn-row .btn:text-is("Block")')
  expect(await result(view)).toBe('code1')

  await view.reload()
  await view.waitForLoadState('load')
  await view.click('#geo')
  expect(await result(view)).toBe('code1')
  await delay(300)
  expect(await promptShown()).toBe(false)
}, QA_TEST_TIMEOUT_MS)

// The location was blocked by the test above, so this app has one stored answer and nothing else. Its page is still showing: opening the address again would navigate it under the first read.
it('[app:permission-query-reads-prompt-when-a-request-would-ask] an installed app that holds no grant reads prompt for a permission it would be asked about, and what the person decided for the rest', async () => {
  const view: Page = (findViewShowing(app, chrome, `${BARE}/`) as Page | undefined) ?? await open(BARE)
  const state = async (name: string): Promise<string> => await view.evaluate(async (permission) => (await navigator.permissions.query({ name: permission } as never)).state, name)
  for (const name of ['camera', 'microphone', 'clipboard-read', 'midi', 'idle-detection', 'window-management']) expect(await state(name)).toBe('prompt')
  expect(await state('geolocation')).toBe('denied')
  expect(await state('notifications')).toBe('prompt')
  expect(await view.evaluate(() => Notification.permission)).toBe('default')
  // Reading is not asking: no question opened, and nothing was stored for the kinds that were only read.
  await delay(300)
  expect(await promptShown()).toBe(false)
}, QA_TEST_TIMEOUT_MS)

/** Presses `selector` in the page, reads the question's line, and answers it. */
async function answer (view: Page, selector: string, label: 'Allow' | 'Block'): Promise<string[]> {
  await view.click(selector)
  expect(await waitFor(async () => await promptShown())).toBe(true)
  const prompt = promptPage() as Page
  await prompt.waitForSelector('.site-prompt:not(.arming)')
  const lines = [...await prompt.locator('.origin').allTextContents(), ...await prompt.locator('.sp-text').allTextContents()]
  await prompt.click(`.btn-row .btn:text-is("${label}")`)
  expect(await waitFor(async () => !await promptShown())).toBe(true)
  return lines
}

it('[app:app-with-grants-is-asked-as-a-website] an app that holds grants is asked for a location and for notifications as a website is, and its answers are kept', async () => {
  const view = await open(GRANTED)
  expect(await answer(view, '#geo', 'Block')).toEqual([GRANTED, 'wants to know your location'])
  expect(await result(view)).toBe('code1')
  expect(await view.evaluate(() => Notification.permission)).toBe('default')
  expect(await answer(view, '#notify', 'Allow')).toEqual([GRANTED, 'wants to show notifications'])
  expect(await waitFor(async () => await view.evaluate(() => (window as unknown as { __r: { notify?: string } }).__r.notify) === 'granted')).toBe(true)

  await view.reload()
  await view.waitForLoadState('load')
  expect(await view.evaluate(() => Notification.permission)).toBe('granted')
  await view.click('#geo')
  expect(await result(view)).toBe('code1')
  await delay(300)
  expect(await promptShown()).toBe(false)
}, QA_TEST_TIMEOUT_MS)

it('[app:app-answers-are-listed-beside-its-permissions] the site popup lists an app\'s answers after its own permissions, and taking one back asks again', async () => {
  const view = await open(GRANTED)
  await chrome.click('#site-permissions-btn')
  const found = (): Page | undefined => app.windows().filter((w) => w.url().includes('/site-info/') && !w.isClosed()).at(-1)
  expect(await waitFor(() => found() !== undefined)).toBe(true)
  const popover = found() as Page
  await popover.waitForSelector('.perm-select[data-kind="notifications"]')
  expect(await popover.locator('.permissions .section-heading').count()).toBe(0)
  expect(await popover.locator('.perm-select[data-kind="notifications"]').inputValue()).toBe('allow')
  await popover.locator('.perm-select[data-kind="notifications"]').selectOption('default')
  expect(await waitFor(async () => await view.evaluate(() => Notification.permission) === 'default')).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:app-content-rules-apply] a person\'s block of images for a site stops an installed app\'s images too', async () => {
  const blocked = 'https://site-permissions-noimages-e2e.orivon.test'
  const open = 'https://site-permissions-images-e2e.orivon.test'
  const launched = await launchShell({ seedProfile: async (dir: string) => { await seedSiteAnswers(dir, { [blocked]: { images: 'block' } }) } })
  try {
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWmjpQAAAABJRU5ErkJggg==', 'base64'))
    const files = { '/index.html': new TextEncoder().encode('<!doctype html><title>images</title><body><img id="i" src="/i.png">'), '/i.png': png }
    const widthAt = async (origin: string, name: string): Promise<number> => {
      expect(await serveApp(launched.app, origin, manifestOf(name, {}), null, files)).toEqual({ granted: true, registered: true })
      const view = await visit(launched.app, launched.chrome, `${origin}/`)
      expect(await waitFor(async () => await view.evaluate(() => (document.getElementById('i') as HTMLImageElement).complete))).toBe(true)
      return await view.evaluate(() => (document.getElementById('i') as HTMLImageElement).naturalWidth)
    }
    expect(await widthAt(open, 'site-permissions-images')).toBe(1)
    expect(await widthAt(blocked, 'site-permissions-noimages')).toBe(0)
  } finally {
    await closeElectron(launched.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

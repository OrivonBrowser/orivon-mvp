// The pages of an address in a scheme a protocol integration serves, read through the protocol's row, in the real shell. With the protocol of
// test/apps/integrations/fixture-protocol/ added, `fixproto://hello/` loads the page the row reads for `hello`, from the origin of the row's own
// spelling of the name:
//   - the answer's status, body and the headers the core lets through are the page's; what the core sets is never replaced, the answer's policy narrows
//     the core's, a range is served from chunks, an answer with no size is held whole, a redirect lands on the address it names and a page cannot
//     install a service worker;
//   - a name the row spells another way is sent to that spelling, one it refuses or cannot be a host is an error page, and a label reached directly
//     is held to the spelling;
//   - each way a row can fail is a page that says so, with the row's own words under the row's name; an answer that breaks a rule is a refusal of the source;
//   - while a name is slow the loading screen says which integration is working and what it reports;
//   - with the protocol removed the pages it served say that no integration serves the scheme.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-serving.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, findViewShowing, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { overlayShown, shoot, waitOverlay } from '../support/auth-support.js'
import { openIntegrations, pressRowMenu } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, profileOf, startRig, ownedByPublisher } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startInstall } from './install-seam-support.js'
import { installedOutcomes, NAME_A, ORIGIN_A, protocolRows, SITE_A } from './protocol-support.js'
import { probe, readPage, readScreen, shownPage } from './protocol-serving-support.js'

const SLOW_MS = 12_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 16 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 4 + SLOW_MS * 2 + 600_000
const HELLO = 'https://hello.fixproto.orivon'
const MIB = 1024 * 1024
const BIG = 3 * MIB
const STREAM = 1536 * 1024
const DROPPED = ['strict-transport-security', 'alt-svc', 'clear-site-data', 'service-worker-allowed', 'refresh', 'link', 'x-powered-by', 'x-orivon-anything', 'set-cookie']
const INVALID = 'Not a name or address Orivon can look up'
/** The token a mount of a row that names no version puts at the end of its pages' entity tag. */
const MOUNT_TOKEN = /#([A-Za-z0-9_-]{16})"$/

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** What a page for the address says when the row cannot give it: the browser's title, the row's own words under its name, and whether it offers another try. */
interface FailureCase {
  readonly address: string
  readonly prefix: string
  readonly title: string
  readonly says?: string
  readonly detail?: string
  readonly retry?: boolean
}

const FAILURES: readonly FailureCase[] = [
  { address: 'fixproto://nobody/', prefix: 'https://nobody.fixproto.orivon/', title: 'Nothing here', says: 'There is no nobody in fixproto://.' },
  { address: 'fixproto://down/', prefix: 'https://down.fixproto.orivon/', title: 'Cannot check this site right now', says: 'The table is offline.', retry: true },
  { address: 'fixproto://locked/', prefix: 'https://locked.fixproto.orivon/', title: 'This kind of site is not supported', says: 'This name is not for you.' },
  { address: 'fixproto://odd/', prefix: 'https://odd.fixproto.orivon/', title: 'This kind of site is not supported', says: 'Nobody here reads this kind of name.' },
  { address: 'fixproto://a_b/', prefix: 'https://fixproto.orivon/a_b', title: INVALID, says: 'A name of fixproto:// cannot hold an underscore.' },
  { address: `fixproto://${'a'.repeat(70)}/`, prefix: `https://fixproto.orivon/${'a'.repeat(70)}`, title: INVALID, detail: 'to be a host of its own' },
  { address: 'fixproto://liar/', prefix: 'https://liar.fixproto.orivon/', title: 'Cannot verify this site', detail: 'status' },
  { address: 'fixproto://liar/over', prefix: 'https://liar.fixproto.orivon/over', title: 'Cannot verify this site', detail: 'past the size' }
]

it('[app:protocol-answer-is-the-page-under-the-core-headers] [app:protocol-failures-say-who-and-why] a claimed scheme\'s page is the answer its row gives, under the headers the core sets, and each way the row can fail is a page that says so', async () => {
  await runPhase('protocol-serving', async (check) => {
    const rig = await startRig({ a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A, slowMs: SLOW_MS })) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE_A]: 'a' }, owners: ownedByPublisher(SITE_A) })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const go = async (address: string): Promise<void> => { await clickAddressBarRetrying(chrome, address) }

      // ---- 1. the protocol is added ----
      await startInstall(app, ORIGIN_A)
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      check(`the protocol is added (${JSON.stringify(protocolRows(userData))})`, JSON.stringify(protocolRows(userData)) === JSON.stringify([[NAME_A, 'fixproto', 'on']]))

      // ---- 2. the page of a name: the row's own page, from the origin of its spelling ----
      await go('fixproto://Hello/')
      const typed = await waitForTab(chrome, { address: 'fixproto://hello/' }, 30_000)
      const hello = await shownPage(app, chrome, `${HELLO}/`)
      check(`the bar shows the row's spelling and the page is the row's (${JSON.stringify([typed.info, hello])})`, typed.ok && hello?.title === 'hello' && hello.text.includes('Hello from fixproto.'))
      const view = findViewShowing(app, chrome, `${HELLO}/`) as Page

      // ---- 3. the status, headers and body the answer carries, under the core's ----
      const headers = await probe(view, '/headers')
      const h = headers.headers
      check(`the headers an answer may carry are sent (${JSON.stringify(h)})`, headers.status === 200 && h['content-language'] === 'it' && h['referrer-policy'] === 'no-referrer' && h['x-frame-options'] === 'SAMEORIGIN' && h['access-control-allow-origin'] === '*')
      check(`the ones it may not carry are not (${JSON.stringify(DROPPED.filter((name) => h[name] !== undefined))})`, DROPPED.every((name) => h[name] === undefined) && !(await view.evaluate(() => document.cookie)).includes('fixture=1'))
      check(`what the core sets stays its own: nosniff, no check, the row, the root and the token of the mount that read the page as the entity tag (${JSON.stringify(h)})`, h['x-content-type-options'] === 'nosniff' && h['x-orivon-loaded-under'] === 'unchecked-https' && /^"p[0-9a-f]{31}\/fixproto:hello#[A-Za-z0-9_-]{16}"$/.test(h.etag ?? '') && h['cache-control'] === 'no-cache')
      const policy = h['content-security-policy'] ?? ''
      check(`the answer's policy is sent beside the core's (${policy})`, policy.startsWith("treat-as-public-address; frame-ancestors 'self'") && policy.includes("img-src 'self'"))
      check('and its body is the page', headers.text === 'the headers this page was answered with')
      check('a request that holds the entity tag is answered with no body', (await probe(view, '/page', { 'if-none-match': h.etag ?? '' })).status === 304)

      const gone = await probe(view, '/gone')
      check(`a status of the content's own is served with its body, never cached (${JSON.stringify([gone.status, gone.text.slice(0, 60), gone.headers['cache-control'], gone.headers.etag])})`, gone.status === 404 && gone.text.includes('<title>the content says 404</title>') && gone.headers['cache-control'] === 'no-store' && gone.headers.etag === undefined)
      const boom = await probe(view, '/boom')
      const none = await probe(view, '/none')
      const missing = await probe(view, '/nothing-here')
      check(`so are 500, 204 with no body and a path the row has not (${JSON.stringify([boom.status, none.status, none.bytes, missing.status, missing.bytes])})`, boom.status === 500 && none.status === 204 && none.bytes === 0 && missing.status === 404 && missing.bytes === 0)
      const old = await probe(view, '/old')
      check(`a redirect to a path of the page lands on that path (${old.url})`, old.redirected && old.url === `${HELLO}/page` && old.text.includes('A page of hello'))
      const echo = await probe(view, '/echo?a=1&b=two%20words')
      check(`the query reaches the row as written (${echo.text})`, echo.text === 'a=1&b=two%20words')

      // ---- 4. ranges are read from the row in chunks, and an answer with no size is held whole ----
      const whole = await probe(view, '/big', {}, 0)
      check(`a body of ${String(BIG)} bytes is sent whole, with its length (${JSON.stringify([whole.status, whole.bytes, whole.headers['content-length'], whole.letters])})`, whole.status === 200 && whole.bytes === BIG && whole.headers['content-length'] === String(BIG) && whole.letters)
      const small = await probe(view, '/big', { range: 'bytes=1048570-1048589' }, 1048570)
      check(`a range across the first chunk's end is 206 with the bytes at those places (${JSON.stringify([small.status, small.headers['content-range'], small.bytes, small.letters])})`, small.status === 206 && small.headers['content-range'] === `bytes 1048570-1048589/${String(BIG)}` && small.bytes === 20 && small.letters)
      const wide = await probe(view, '/big', { range: 'bytes=1000000-2200000' }, 1000000)
      check(`a range of more than one chunk is read from more than one (${JSON.stringify([wide.status, wide.headers['content-range'], wide.bytes, wide.letters])})`, wide.status === 206 && wide.bytes === 1200001 && wide.letters)
      const outside = await probe(view, '/big', { range: 'bytes=99999999-' })
      check(`a range past the end is 416 with the length (${JSON.stringify([outside.status, outside.headers['content-range']])})`, outside.status === 416 && outside.headers['content-range'] === `bytes */${String(BIG)}`)
      const stream = await probe(view, '/stream', {}, 0)
      const tail = await probe(view, '/stream', { range: 'bytes=1572860-1572863' }, 1572860)
      check(`an answer that does not say its size is served as a file of the size it turned out to have (${JSON.stringify([stream.bytes, stream.headers['content-length'], stream.letters, tail.status, tail.headers['content-range'], tail.bytes, tail.letters])})`, stream.bytes === STREAM && stream.headers['content-length'] === String(STREAM) && stream.letters && tail.status === 206 && tail.headers['content-range'] === `bytes 1572860-1572863/${String(STREAM)}` && tail.bytes === 4 && tail.letters)

      // ---- 5. the answer's policy narrows the core's, and no page installs a service worker ----
      const narrowed = await view.evaluate(async (path) => await new Promise<string | null>((resolve) => {
        const frame = document.createElement('iframe')
        frame.onload = () => { resolve(frame.contentDocument?.title ?? null) }
        frame.src = path
        document.body.append(frame)
      }), '/narrowed')
      const widened = await view.evaluate(async (path) => await new Promise<string | null>((resolve) => {
        const frame = document.createElement('iframe')
        frame.onload = () => { resolve(frame.contentDocument?.title ?? null) }
        frame.src = path
        document.body.append(frame)
      }), '/wide')
      check(`a page whose answer forbids scripts runs none, and one that does not runs its own (${JSON.stringify([narrowed, widened])})`, narrowed === 'narrowed' && widened === 'ran')
      const worker = await view.evaluate(async () => {
        if (navigator.serviceWorker === undefined) return 'no service worker in this page'
        return await navigator.serviceWorker.register('/sw.js').then(() => 'registered', (error: unknown) => `refused: ${String(error)}`)
      })
      check(`a service worker is refused (${worker})`, worker.startsWith('refused'))

      // ---- 6. the spelling: typed another way, reached directly, or not one the row spells ----
      await go('fixproto://HELLO/page')
      check('a name typed in capitals loads from the row\'s spelling', (await waitForTab(chrome, { address: 'fixproto://hello/page' }, 30_000)).ok && (await shownPage(app, chrome, `${HELLO}/page`))?.title === 'page')
      await go('fixproto://hi/')
      check('a name the row spells as another is sent to that one', (await waitForTab(chrome, { address: 'fixproto://hello/' }, 30_000)).ok && (await shownPage(app, chrome, `${HELLO}/`))?.title === 'hello')
      await go('https://hi.fixproto.orivon/')
      const direct = await shownPage(app, chrome, 'https://hi.fixproto.orivon/')
      check(`a label reached directly is held to the row's spelling (${JSON.stringify(direct)})`, direct?.title === INVALID && direct.text.includes('fixproto://hello'))
      await go('fixproto://hello/gone')
      const own = await shownPage(app, chrome, `${HELLO}/gone`)
      check(`the content's own 404 is shown as the page, not replaced by an error page of the browser's (${JSON.stringify(own)})`, own?.title === 'the content says 404')
      await go('fixproto://hello/old')
      check('a redirect of the page lands on the address it names', (await waitForTab(chrome, { address: 'fixproto://hello/page' }, 30_000)).ok)
      await go('fixproto://hello/away')
      check('and one to another address of the scheme is shown as that address', (await waitForTab(chrome, { address: 'fixproto://hello/page' }, 30_000)).ok && (await shownPage(app, chrome, `${HELLO}/page`))?.title === 'page')

      // ---- 7. each way a row can fail is a page that says who and why ----
      for (const failure of FAILURES) {
        await go(failure.address)
        const shown = await shownPage(app, chrome, failure.prefix)
        const said = shown?.says ?? ''
        check(`${failure.address.slice(0, 40)}: ${failure.title} (${JSON.stringify(shown)})`, shown !== undefined && shown.title === failure.title
          && (failure.says === undefined || (said.includes(NAME_A) && said.includes(failure.says)))
          && (failure.detail === undefined || shown.text.includes(failure.detail))
          && shown.retry === (failure.retry === true))
        const held = (tabViews(app, chrome) as Page[]).find((candidate) => candidate.url().startsWith(failure.prefix))
        if (failure.retry === true && held !== undefined) await shoot(app, chrome, held, 'protocol-failure')
      }

      // ---- 8. a slow name: the loading screen says which integration is working and what it reports ----
      await go('fixproto://slow/')
      const screen = await waitOverlay(app, 'loading-screen')
      const seen: string[] = []
      let by = ''
      const reported = await waitFor(async () => {
        const reading = await readScreen(screen)
        seen.push(reading.detail)
        by = reading.by
        return /^Reading block [2-4] of 4$/.test(reading.detail)
      }, SLOW_MS)
      await shoot(app, chrome, screen, 'protocol-loading')
      check(`the screen shows the row's own line under its name (${JSON.stringify({ by, seen: [...new Set(seen)] })})`, reported && by.includes(NAME_A))
      const slow = await waitForTab(chrome, { address: 'fixproto://slow/' }, SLOW_MS * 2)
      check(`the page loads once the row has mounted (${JSON.stringify(slow.info)})`, slow.ok && (await shownPage(app, chrome, 'https://slow.fixproto.orivon/'))?.title === 'hello')
      check('and the loading screen goes', await waitFor(async () => !await overlayShown(running, 'loading-screen'), 20_000))
      // The name that was slow is a second mount of the same row: its page has the tag of its own root and a token of its own, never the one `hello` carries.
      const slowTag = (await probe(findViewShowing(app, chrome, 'https://slow.fixproto.orivon/') as Page, '/headers')).headers.etag ?? ''
      const helloToken = MOUNT_TOKEN.exec(h.etag ?? '')?.[1]
      const slowToken = MOUNT_TOKEN.exec(slowTag)?.[1]
      check(`a page of a second mount of the row carries a token of its own (${JSON.stringify([h.etag, slowTag])})`, /^"p[0-9a-f]{31}\/fixproto:slow#/.test(slowTag) && helloToken !== undefined && slowToken !== undefined && slowToken !== helloToken)

      // ---- 9. the protocol removed: a page it served says that no integration serves the scheme ----
      await go('fixproto://hello/')
      expect((await shownPage(app, chrome, `${HELLO}/`))?.title).toBe('hello')
      const page = await openIntegrations(app, chrome, '/type/protocol')
      await pressRowMenu(page.locator('.irow', { hasText: NAME_A }))
      await page.getByRole('menuitem', { name: 'Remove' }).click()
      await page.getByRole('button', { name: `Confirm removing ${NAME_A}` }).click()
      check('its row is gone', await waitFor(() => protocolRows(userData).length === 0, 30_000))
      const reloaded = await waitFor(async () => {
        const held = (tabViews(running, chrome) as Page[]).find((candidate) => candidate.url().startsWith(`${HELLO}/`))
        if (held === undefined) return false
        await held.reload({ waitUntil: 'load' })
        return (await readPage(held)).text.includes('No integration serves fixproto:// addresses.')
      }, 30_000)
      check('a reload of the page it served says that no integration serves fixproto:// addresses', reloaded)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

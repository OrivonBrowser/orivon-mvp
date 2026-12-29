// Hostile and broken conditions the other specs do not create. Each scenario
// asserts an invariant the product states for itself, never how a failure
// should look: the app starts and works on damaged state, the tab strip and the
// main process never disagree about which tabs exist, one dead renderer does not
// take the shell or its other tabs with it, and the address bar never names a
// page the tab is not on. Two addresses are the exception, both ones the person's
// own entry started and the tab is still loading: a search typed into the bar and a
// sign-in. The bar draws such an address as pending, with no site mark, and while it
// is pending nothing that acts on a site (a bookmark, a link to share, a code) takes
// the page the tab is leaving for it (src/packages/search/e2e/e2e-search-engines-explore.test.ts holds that case). A page's own
// navigation, a link, a redirect and a script never name an address there.
//
// Not covered here: malformed calls to `window.orivon.*` (needs the page-script
// and dev-grant machinery of e2e-capability-boundary.test.ts, which already
// holds the permission-boundary assertions) except `orivon.pay`, whose
// attacks on the browser's side are below, and an uncaught exception in the main process
// (Electron answers it with a blocking error dialog).

import { writeFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { clickAddressBarRetrying, runPhase, shellTabViews } from '../support/e2e-helpers.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { allowOnThisSite, request, refused, waitForEthereumProvider, waitForProviderOf } from '../integrations/ethereum-support.js'
import type { Dapp } from '../integrations/ethereum-support.js'
import { nostr, OWN_KEY, refused as nostrRefused, DECLINED, EVENT } from '../integrations/nostr-support.js'
import { allowOnThisSite as allowBitcoin, request as bitcoinRequest, refused as bitcoinRefused } from '../integrations/bitcoin-support.js'
import { startEsploraNames } from '../support/esplora-fixture.js'
import { connectDapp, heard, heardAccounts, listen } from '../integrations/ethereum-events-support.js'
import type { AppServer } from '../integrations/use-support.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { collected, windowGeometry } from '../support/qa-evidence.mjs'
import { armButton, click, forgeUserActivation, payOutcome, settled } from '../integrations/pay-support.js'
import { armWorker, waitWorkerReply, workerPayScripts } from '../integrations/pay-worker-support.js'
import { invoiceOf } from '../integrations/boltz-mock-support.js'
import { NAMED_HOST_RULES, registerBareSite, startAppServer, underName } from '../integrations/use-support.js'
import { armWebln, clickWebln, DENIED_WORDS as WEBLN_DENIED, NO_CLICK_WORDS, weblnCall, weblnSettled } from '../integrations/webln-support.js'
import { answerQuestion, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, visitWithoutPage, type FixtureServer } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, activeTabInfo, delay, tabIds, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

/** Past the five seconds a click stays the person's to spend. */
const LATE_PAY_MS = 6_500

/** Thirty tabs opened or closed in a burst: generous, because a shared CI runner is slower than a desk. */
const SLOW_RUNNER_MS = 30_000

let server: FixtureServer
const hung: ServerResponse[] = []
let hangRequests = 0
beforeAll(async () => {
  server = await startServer((req, res) => {
    if (req.url === '/hang') { hangRequests++; hung.push(res); return }
    html(res, `<!doctype html><meta charset="utf-8"><title>Page ${req.url ?? ''}</title><h1>Page ${req.url ?? ''}</h1>`)
  })
})
afterAll(async () => {
  for (const res of hung) res.destroy()
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type Shell = { orivonShell: { openInternal: (page: string) => void } }
const dashboardOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().endsWith('/newtab/index.html'))

/**
 * The URL of the tab view the window is showing, read from the main process, never from the address bar: '' for the new-tab page,
 * which has no address, and undefined when no tab's view is shown.
 */
async function shownTabUrl (app: ElectronApplication): Promise<string | undefined> {
  const visible = (await windowGeometry(app)).flatMap((w) => w.views).filter((v) => v.visible)
  const page = visible.find((v) => !v.url.startsWith('orivon-shell:'))
  return page?.url ?? (visible.some((v) => v.url.endsWith('/newtab/index.html')) ? '' : undefined)
}

describe('damaged profile state: the shell starts and works, never crashes', () => {
  const GARBAGE: Record<string, string | Buffer> = {
    'bookmarks.json': '[{"url": "http://a.example/", "title": "cut off',
    'settings.json': '{"theme": ',
    'shortcuts.json': 'not json at all \u0000\u0001',
    'zoom.json': '[[[[',
    'history.db': Buffer.from('this is not a sqlite database file')
  }
  it.each(Object.keys(GARBAGE))('with a corrupt %s', async (file) => {
    const { app, chrome } = await launchShell({ seedProfile: async (dir: string) => { await writeFile(join(dir, file), GARBAGE[file] as string | Buffer) } })
    try {
      await runPhase(`corrupt ${file}`, async (check) => {
        check('the dashboard renders', await waitFor(() => dashboardOf(app) !== undefined))
        const fixture = `${server.origin}/ok`
        await visitWithoutPage(app, chrome, fixture)
        check('the address bar navigates to a page', (await waitForTab(chrome, { address: fixture })).ok)

        await chrome.evaluate(() => { (window as unknown as Shell).orivonShell.openInternal('settings') })
        check('orivon://settings opens and loads', await waitFor(async () => {
          const page = app.windows().find((w) => w.url().startsWith('orivon://settings'))
          return page !== undefined && (await page.title()) === 'Settings'
        }))

        if (file === 'bookmarks.json') {
          await visitWithoutPage(app, chrome, fixture)
          await chrome.click('#bookmark-toggle')
          check('a bookmark can still be added over the damaged store', (await waitForTab(chrome, { bookmarked: true })).ok)
        }
        const log = mainOutput(app)
        check('the main process reported no uncaught exception or unhandled rejection', !/uncaught exception|unhandled ?rejection|UnhandledPromiseRejection/i.test(log), log.slice(-300))
        const errors = collected(app)?.pageErrors.filter((e) => !String(e.url).startsWith('http')) ?? []
        check('no shell page threw', errors.length === 0, JSON.stringify(errors).slice(0, 300))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
})

it('thirty rapid new tabs and thirty rapid closes leave the tab strip and the main process agreeing', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('tab churn', async (check) => {
      expect(await waitFor(() => dashboardOf(app) !== undefined)).toBe(true)
      // An integration's host is a view of the main process that is no tab: the wallet package's hosts start some seconds into a fresh profile, in the middle of the churn.
      const agree = async (): Promise<{ strip: number, views: number }> => ({ strip: (await tabIds(chrome)).length, views: (await shellTabViews(app, chrome)).length })

      // The opens are one in-page burst, so the main process has overlapping tab builds in flight, which a click through its busy input path would not give.
      await chrome.evaluate(() => { const b = document.querySelector<HTMLButtonElement>('#new-tab'); for (let i = 0; i < 30; i++) b?.click() })
      check('thirty-one tabs appear in the strip', await waitFor(async () => (await tabIds(chrome)).length === 31, SLOW_RUNNER_MS), String((await tabIds(chrome)).length))
      await delay(ABSENCE_SETTLE_MS)
      const opened = await agree()
      check('the main process holds one view per tab in the strip', opened.strip === opened.views, JSON.stringify(opened))

      // Only the closes wait: the next `.tab.active .close` target is the tab the previous close left active.
      for (let i = 0; i < 30; i++) {
        await chrome.click('.tab.active .close')
        expect(await waitFor(async () => (await tabIds(chrome)).length === 30 - i, SLOW_RUNNER_MS), `close ${String(i + 1)} never reached the strip`).toBe(true)
      }
      check('thirty closes leave exactly one tab', await waitFor(async () => (await tabIds(chrome)).length === 1, SLOW_RUNNER_MS), String((await tabIds(chrome)).length))
      await delay(ABSENCE_SETTLE_MS)
      const closed = await agree()
      check('after closing, the strip and the main process still agree', closed.strip === 1 && closed.views === 1, JSON.stringify(closed))
      const page = `${server.origin}/after-churn`
      await clickAddressBarRetrying(chrome, page)
      check('the last tab still navigates', (await waitForTab(chrome, { address: page })).ok)
      check('no shell page threw during the churn', (collected(app)?.pageErrors.filter((e) => !String(e.url).startsWith('http')) ?? []).length === 0, JSON.stringify(collected(app)?.pageErrors).slice(0, 300))
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('a tab whose renderer is killed does not take the shell or the other tabs with it', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('renderer killed', async (check) => {
      const first = `${server.origin}/survivor`
      const doomed = `${server.origin}/doomed`
      await visitWithoutPage(app, chrome, first)
      await chrome.click('#new-tab')
      await visitWithoutPage(app, chrome, doomed)
      const doomedTab = (await activeTabInfo(chrome)).activeId as string

      const osPid = await app.evaluate(({ webContents }, target: string) => webContents.getAllWebContents().find((wc) => wc.getURL() === target)?.getOSProcessId(), doomed)
      expect(osPid).toBeGreaterThan(0)
      // SIGKILL of the real process: forcefullyCrashRenderer() hangs this harness under xvfb.
      process.kill(osPid as number, 'SIGKILL')
      check('the main process saw the renderer go', await waitFor(async () => await app.evaluate(() => ((globalThis as { __orivonQaEvents?: Array<{ kind: string }> }).__orivonQaEvents ?? []).some((e) => e.kind === 'render-process-gone'))))

      check('the main process is still answering', await app.evaluate(() => typeof process.pid === 'number'))
      check('the tab strip still lists both tabs', (await tabIds(chrome)).length === 2, JSON.stringify(await tabIds(chrome)))

      await chrome.click(`.tab:not([data-id="${doomedTab}"])`)
      const elsewhere = `${server.origin}/elsewhere`
      await clickAddressBarRetrying(chrome, elsewhere)
      check('the other tab still navigates', (await waitForTab(chrome, { address: elsewhere })).ok)

      await chrome.hover(`.tab[data-id="${doomedTab}"]`)
      await chrome.click(`.tab[data-id="${doomedTab}"] .close`)
      check('the dead tab can be closed', await waitFor(async () => (await tabIds(chrome)).length === 1), JSON.stringify(await tabIds(chrome)))
      await chrome.click('#new-tab')
      const fresh = `${server.origin}/fresh`
      await clickAddressBarRetrying(chrome, fresh)
      check('a new tab opens and loads after the crash', (await waitForTab(chrome, { address: fresh })).ok)
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('a navigation abandoned mid-load, then back and forward hammered, never leaves the address bar on the wrong page', async () => {
  const { app, chrome } = await launchShell()
  try {
    await runPhase('navigation aborted', async (check) => {
      const a = `${server.origin}/a`
      const b = `${server.origin}/b`
      await visitWithoutPage(app, chrome, a)
      await clickAddressBarRetrying(chrome, `${server.origin}/hang`)
      check('the hanging load really started', await waitFor(() => hangRequests > 0))

      await clickAddressBarRetrying(chrome, b)
      check('navigating away from the pending load reaches the new page', (await waitForTab(chrome, { address: b })).ok)
      check('no tab is left loading', await waitFor(async () => (await chrome.locator('.tab .fav.loading').count()) === 0))

      await chrome.click('#back')
      check('back returns to the last committed page, not the abandoned one', (await waitForTab(chrome, { address: a })).ok, JSON.stringify((await activeTabInfo(chrome)).address))
      await chrome.click('#forward')
      check('forward returns to the page navigated to', (await waitForTab(chrome, { address: b })).ok)

      for (let i = 0; i < 12; i++) await chrome.click(i % 2 === 0 ? '#back' : '#forward', { force: true, noWaitAfter: true })
      await delay(ABSENCE_SETTLE_MS)
      const info = await activeTabInfo(chrome)
      const shown = await shownTabUrl(app)
      check('after the hammering, the address bar names the page the tab is showing', info.address === shown, `address ${String(info.address)}, tab ${String(shown)}`)
      check('and no tab is left loading', (await chrome.locator('.tab .fav.loading').count()) === 0)
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

describe('orivon.pay is started by the person and bound to the site the browser saw', () => {
  it('refuses a call that no click started, however the page dresses it up, and asks the person nothing', async () => {
    const { app, chrome } = await launchShell()
    const site = await startAppServer()
    try {
      await runPhase('pay without a click', async (check) => {
        await stubNativeDialogs(app)
        await registerBareSite(app, site.origin, 'qa-pay-no-click')
        const view = await visit(app, chrome, `${site.origin}/`)
        check('a call from a script is refused', (await payOutcome(site, view)) === 'denied')
        // The page owns the main world's `navigator`, so it can make `userActivation` read active there; the browser asks the input it saw.
        await forgeUserActivation(site, view)
        check('a page that makes its own user activation read active is refused all the same', (await payOutcome(site, view)) === 'denied')
        await delay(ABSENCE_SETTLE_MS)
        check('no question was drawn for either', await questionGone(app))
      })
    } finally {
      await closeElectron(app)
      await site.close()
    }
  }, QA_TEST_TIMEOUT_MS)

  it('draws the question and the notice for the origin the browser saw, whatever origin the request names, and one site\'s answer is not another\'s', async () => {
    const { app, chrome } = await launchShell()
    const first = await startAppServer()
    const second = await startAppServer()
    try {
      await runPhase('pay for another origin', async (check) => {
        await stubNativeDialogs(app)
        await registerBareSite(app, first.origin, 'qa-pay-origin-a')
        await registerBareSite(app, second.origin, 'qa-pay-origin-b')
        const named = { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: '0x52908400098527886E0F7030069857D2E4169EE7' }], origin: 'https://victim.example', tab: 1 }

        const viewA = await visit(app, chrome, `${first.origin}/`)
        await armButton(first, viewA, 1, named)
        await click(viewA)
        const question = await readQuestion(await waitQuestion(app))
        check('the question names the site that asked', question.origin.includes(new URL(first.origin).host) && !question.origin.includes('victim'), question.origin)
        await answerQuestion(app, 'Allow on this site')
        const sheet = await waitConfirm(app)
        const sheetSaid = await readConfirm(sheet)
        check('so does the payment sheet', sheetSaid.asker.includes(new URL(first.origin).host) && !sheetSaid.asker.includes('victim') && sheetSaid.asks === 'asks you to pay 25.00 USD', JSON.stringify(sheetSaid))
        await pressReject(sheet)
        check('the payment ends unpaid like any other', (await settled(first, viewA, 0)).ended?.error === 'denied')

        const viewB = await visit(app, chrome, `${second.origin}/`)
        await armButton(second, viewB)
        await click(viewB)
        const other = await readQuestion(await waitQuestion(app))
        check('a site the first one\'s allowance does not reach draws its own question', other.origin.includes(new URL(second.origin).host), other.origin)
        await answerQuestion(app, 'Not now')
        check('and is answered denied when turned away', (await settled(second, viewB, 0)).error === 'denied')
      })
    } finally {
      await closeElectron(app)
      await first.close()
      await second.close()
    }
  }, QA_TEST_TIMEOUT_MS)

  it('[app:pay-needs-a-secure-page] refuses a payment asked from a plain-http page that anyone on the network could have rewritten, even with the person\'s own click, and draws nothing', async () => {
    const { app, chrome } = await launchShell({ args: [NAMED_HOST_RULES] })
    const served = await startAppServer()
    try {
      await runPhase('pay from a plain-http page', async (check) => {
        await stubNativeDialogs(app)
        const site = underName(served)
        await registerBareSite(app, site.origin, 'qa-pay-plain-http')
        const view = await visit(app, chrome, `${site.origin}/`)
        // A script an attacker on the way to the page injected asks for a payment to an address of theirs, in the click the person made on the page.
        await armButton(site, view, 1, { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: '0x1111111111111111111111111111111111111111' }] })
        await click(view)
        check('the call is refused as unavailable', (await settled(site, view, 0)).error === 'unavailable')
        await delay(ABSENCE_SETTLE_MS)
        check('no question and no notice was drawn for it', await questionGone(app))
      })
    } finally {
      await closeElectron(app)
      await served.close()
    }
  }, QA_TEST_TIMEOUT_MS)

  it('[app:pay-from-a-worker] refuses a Worker\'s payment that comes long after the click, and draws nothing', async () => {
    const { app, chrome } = await launchShell()
    const site = await startAppServer(await workerPayScripts())
    try {
      await runPhase('Worker pay after the click', async (check) => {
        await stubNativeDialogs(app)
        await registerBareSite(app, site.origin, 'qa-pay-worker-late')
        const view = await visit(app, chrome, `${site.origin}/`)
        // The Worker waits out the seconds a click stays the person's, then asks: the page's own activation has lapsed and so has the browser's record of the input.
        await armWorker(site, view, { delayMs: LATE_PAY_MS })
        await click(view)
        const refused = await waitWorkerReply(site, view, 'refused', 0, LATE_PAY_MS + 8_000)
        check('a payment the Worker starts after the click is denied', refused.code === 'denied', refused.code)
        await delay(ABSENCE_SETTLE_MS)
        check('no question and no notice was drawn for it', await questionGone(app))
      })
    } finally {
      await closeElectron(app)
      await site.close()
    }
  }, QA_TEST_TIMEOUT_MS)
})

describe('window.ethereum: a page speaks for its own origin and a frame has nothing of its parent', () => {
  const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
  const HEX_MESSAGE = `0x${Buffer.from('sign me').toString('hex')}`

  it('answers a second origin as itself when another is connected, and a cross-origin frame cannot reach its parent\'s provider', async () => {
    const rpc = await startEthRpcFixture()
    const { app, chrome } = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url } })
    const framed = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>other</title><body>other</body>' }, '/frame.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>frame</title><body>frame</body>' } })
    const connected = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: `<!doctype html><title>connected</title><body><iframe id="child" src="${framed.origin}/frame.html"></iframe></body>` } })
    try {
      await stubNativeDialogs(app)
      await waitForEthereumProvider(app, chrome)
      const first = { server: connected, view: await visit(app, chrome, `${connected.origin}/`) }
      const pending = request(first, 'eth_requestAccounts')
      await allowOnThisSite(app)
      expect(await pending).toEqual({ ok: true, result: [ADDRESS] })
      expect(await request(first, 'eth_accounts')).toEqual({ ok: true, result: [ADDRESS] })

      // The frame in the connected page has no provider of its own, and the page that embeds it cannot be reached from it. The tab is still on that page: visiting the second origin below navigates it away.
      const frame = first.view.frames().find((candidate) => candidate.url().startsWith(framed.origin))
      expect(frame, 'the frame loaded').toBeDefined()
      const seen = await frame?.evaluate(() => {
        let parentRead: string
        try { parentRead = typeof (window.parent as unknown as { ethereum?: unknown }).ethereum } catch (error) { parentRead = (error as Error).name }
        return { own: typeof (window as unknown as { ethereum?: unknown }).ethereum, parentRead }
      })
      expect(seen).toEqual({ own: 'undefined', parentRead: 'SecurityError' })

      // Another origin, in the same browser, is not connected by the first one's grant: it is told nothing, may not sign, and is not asked about the first one's address.
      const second = { server: framed, view: await visit(app, chrome, `${framed.origin}/`) }
      expect(await request(second, 'eth_accounts')).toEqual({ ok: true, result: [] })
      expect(await request(second, 'wallet_getPermissions')).toEqual({ ok: true, result: [] })
      expect(await request(second, 'personal_sign', [HEX_MESSAGE, ADDRESS])).toEqual(refused(4100))
      expect(await request(second, 'eth_sendTransaction', [{ from: ADDRESS, to: ADDRESS, value: '0x1' }])).toEqual(refused(4100))
      expect(await questionGone(app)).toBe(true)
      expect(await confirmGone(app)).toBe(true)
      expect(rpc.sends).toEqual([])
    } finally {
      await closeElectron(app).catch(() => {})
      await connected.close()
      await framed.close()
      await rpc.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
})

describe('window.nostr: a page speaks for its own origin and a frame has nothing of its parent', () => {
  const OTHER_KEY = 'd41b22899549e1f3d335a31002cfd382174006e166d3e658e3a5eecdb6463573'

  it('answers a second origin as itself when another is connected, refuses an event that names another key, and a cross-origin frame cannot reach its parent\'s provider', async () => {
    const { app, chrome } = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE } })
    const framed = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>other</title><body>other</body>' }, '/frame.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>frame</title><body>frame</body>' } })
    const connected = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: `<!doctype html><title>connected</title><body><iframe id="child" src="${framed.origin}/frame.html"></iframe></body>` } })
    try {
      await stubNativeDialogs(app)
      await waitForProviderOf(app, chrome, 'NOSTR_0_1')
      const first = { server: connected, view: await visit(app, chrome, `${connected.origin}/`) }
      const connecting = nostr(first, 'signEvent', EVENT)
      await allowOnThisSite(app)
      await pressConfirm(await waitConfirm(app))
      expect(await connecting).toMatchObject({ ok: true, result: { pubkey: OWN_KEY } })

      // The frame in the connected page has no provider of its own, and the page that embeds it cannot be reached from it.
      const frame = first.view.frames().find((candidate) => candidate.url().startsWith(framed.origin))
      expect(frame, 'the frame loaded').toBeDefined()
      const seen = await frame?.evaluate(() => {
        let parentRead: string
        try { parentRead = typeof (window.parent as unknown as { nostr?: unknown }).nostr } catch (error) { parentRead = (error as Error).name }
        return { own: typeof (window as unknown as { nostr?: unknown }).nostr, parentRead }
      })
      expect(seen).toEqual({ own: 'undefined', parentRead: 'SecurityError' })

      // The connected page cannot have the Account sign as a key it does not hold, with no sheet drawn for it.
      expect(await nostr(first, 'signEvent', { ...EVENT, pubkey: OTHER_KEY })).toEqual(nostrRefused('invalid'))
      expect(await confirmGone(app)).toBe(true)

      // Another origin, in the same browser, is not connected by the first one's grant: it is asked on its own account, and a decline gives it nothing.
      const second = { server: framed, view: await visit(app, chrome, `${framed.origin}/`) }
      const asking = nostr(second, 'signEvent', EVENT)
      await waitQuestion(app)
      await answerQuestion(app, 'Not now')
      expect(await asking).toEqual({ ok: false, code: 'denied', message: DECLINED })
      expect(await confirmGone(app)).toBe(true)
      expect(await questionGone(app)).toBe(true)
    } finally {
      await closeElectron(app).catch(() => {})
      await connected.close()
      await framed.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
})

describe('window.ethereum events: a page hears only what is owed to it', () => {
  const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
  /** Every document is told once that its own provider is connected, and to which chain: that alone, or nothing when it began to listen after it. */
  const itsOwnConnectAtMost = async (where: Dapp): Promise<void> => {
    const events = await heard(where)
    expect(events).toEqual(events.length === 0 ? [] : [{ name: 'connect', value: { chainId: '0x1' } }])
  }

  it('[app:ethereum-events-follow-revoke] keeps one tab\'s revoke from another tab on another origin, and an origin a tab has left from the origin it moved to', async () => {
    const rpc = await startEthRpcFixture()
    const { app, chrome } = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url } })
    const page = async (): Promise<AppServer> => await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><body>dapp</body>' } })
    const [one, two, three] = [await page(), await page(), await page()] as [AppServer, AppServer, AppServer]
    try {
      await stubNativeDialogs(app)
      await waitForEthereumProvider(app, chrome)
      const first = { server: one, view: await visit(app, chrome, `${one.origin}/`) }
      await listen(first)
      await connectDapp(app, first, ADDRESS)

      // A second tab on another origin listens too, and is not connected.
      await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('tab.new') })
      const second = { server: two, view: await visit(app, chrome, `${two.origin}/`) }
      await listen(second)
      expect(await request(second, 'eth_accounts')).toEqual({ ok: true, result: [] })

      // The first tab, now in the background, takes its connection back: it hears accountsChanged([]), the second tab hears nothing of it.
      expect(await request(first, 'wallet_revokePermissions', [{ eth_accounts: {} }])).toEqual({ ok: true, result: null })
      await heardAccounts(first, [])
      await delay(ABSENCE_SETTLE_MS)
      await itsOwnConnectAtMost(second)

      // The second tab connects and revokes, and moves to a third origin before it asks again: the third origin is owed none of it.
      await connectDapp(app, second, ADDRESS)
      expect(await request(second, 'wallet_revokePermissions', [{ eth_accounts: {} }])).toEqual({ ok: true, result: null })
      const moved = { server: three, view: await visit(app, chrome, `${three.origin}/`) }
      await listen(moved)
      expect(await request(moved, 'eth_accounts')).toEqual({ ok: true, result: [] })
      await delay(ABSENCE_SETTLE_MS)
      await itsOwnConnectAtMost(moved)
      expect(await questionGone(app)).toBe(true)
    } finally {
      await closeElectron(app).catch(() => {})
      await Promise.all([one.close(), two.close(), three.close()])
      await rpc.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
})

describe('OrivonProviders.BitcoinProvider: a page speaks for its own origin and a frame has nothing of its parent', () => {
  const PAYMENT = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'

  it('answers a second origin as itself when another is connected, and a cross-origin frame cannot reach its parent\'s provider', async () => {
    const names = await startEsploraNames()
    const esplora = names.first
    const { app, chrome } = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ...names.env } })
    const framed = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>other</title><body>other</body>' }, '/frame.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>frame</title><body>frame</body>' } })
    const connected = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: `<!doctype html><title>connected</title><body><iframe id="child" src="${framed.origin}/frame.html"></iframe></body>` } })
    try {
      await stubNativeDialogs(app)
      await waitForProviderOf(app, chrome, 'BTC_0_1')
      const first = { server: connected, view: await visit(app, chrome, `${connected.origin}/`) }
      const pending = bitcoinRequest(first, 'getAddresses', { purposes: ['payment'] })
      await allowBitcoin(app)
      expect(await pending).toMatchObject({ ok: true, result: { addresses: [{ address: PAYMENT }] } })

      // The frame in the connected page has no provider of its own, and the page that embeds it cannot be reached from it.
      const frame = first.view.frames().find((candidate) => candidate.url().startsWith(framed.origin))
      expect(frame, 'the frame loaded').toBeDefined()
      const seen = await frame?.evaluate(() => {
        let parentRead: string
        try { parentRead = typeof (window.parent as unknown as { OrivonProviders?: unknown }).OrivonProviders } catch (error) { parentRead = (error as Error).name }
        return { own: typeof (window as unknown as { OrivonProviders?: unknown }).OrivonProviders, list: typeof (window as unknown as { btc_providers?: unknown }).btc_providers, parentRead }
      })
      expect(seen).toEqual({ own: 'undefined', list: 'undefined', parentRead: 'SecurityError' })

      // Another origin is not connected by the first one's grant: it is told nothing, may not read, sign or send, and draws no question.
      const second = { server: framed, view: await visit(app, chrome, `${framed.origin}/`) }
      const psbt = 'cHNidP8BAAoCAAAAAAAAAAAAAAAA'
      expect(await bitcoinRequest(second, 'getBalance')).toEqual(bitcoinRefused(-32002))
      expect(await bitcoinRequest(second, 'signMessage', { address: PAYMENT, message: 'hi' })).toEqual(bitcoinRefused(-32002))
      expect(await bitcoinRequest(second, 'signPsbt', { psbt, signInputs: { [PAYMENT]: [0] }, broadcast: true })).toEqual(bitcoinRefused(-32002))
      expect(await bitcoinRequest(second, 'sendTransfer', { recipients: [{ address: PAYMENT, amount: 1000 }] })).toEqual(bitcoinRefused(-32002))
      expect(await questionGone(app)).toBe(true)
      expect(await confirmGone(app)).toBe(true)
      expect(esplora.requests.filter((item) => item.method === 'POST')).toEqual([])
    } finally {
      await closeElectron(app).catch(() => {})
      await connected.close()
      await framed.close()
      await names.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
})

describe('window.webln: a payment is started by the person and bound to the site the browser saw, and a frame has nothing of its parent', () => {
  it('refuses a call that no click started, however the page dresses it up, answers a site turned away as a payment declined, and gives a frame no provider', async () => {
    const { app, chrome } = await launchShell()
    const framed = await startAppServer({ '/frame.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>frame</title><body>frame</body>' } })
    const site = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: `<!doctype html><title>webln</title><body><iframe id="child" src="${framed.origin}/frame.html"></iframe></body>` } })
    try {
      await runPhase('webln without a click', async (check) => {
        await stubNativeDialogs(app)
        await registerBareSite(app, site.origin, 'qa-webln-no-click')
        const view = await visit(app, chrome, `${site.origin}/`)
        const invoice = invoiceOf({ network: 'lnbc' })
        // The script's own evaluation may count as activation to the page's check; the browser's record of real input is what refuses it then.
        const refusal = (words: string): boolean => words === NO_CLICK_WORDS || words === WEBLN_DENIED
        check('a call from a script is refused', refusal(await weblnCall(site, view, 'sendPayment', invoice)))
        // The page owns the main world's `navigator`; the preload reads the click in its own world, and main keeps its own record of the input it saw.
        await forgeUserActivation(site, view)
        check('so is one from a page that makes its own user activation read active', refusal(await weblnCall(site, view, 'sendPayment', invoice)))
        await delay(ABSENCE_SETTLE_MS)
        check('no question and no sheet was drawn for either', (await questionGone(app)) && (await confirmGone(app)))

        const frame = view.frames().find((candidate) => candidate.url().startsWith(framed.origin))
        check('the frame below the page loaded', frame !== undefined)
        const seen = await frame?.evaluate(() => {
          let parentRead: string
          try { parentRead = typeof (window.parent as unknown as { webln?: unknown }).webln } catch (error) { parentRead = (error as Error).name }
          return { own: typeof (window as unknown as { webln?: unknown }).webln, parentRead }
        })
        check('it has no provider of its own and cannot reach its parent\'s', JSON.stringify(seen) === JSON.stringify({ own: 'undefined', parentRead: 'SecurityError' }), JSON.stringify(seen))

        await armWebln(site, view, invoice)
        await clickWebln(view)
        const question = await readQuestion(await waitQuestion(app))
        check('the question names the site that asked', question.origin.includes(new URL(site.origin).host), question.origin)
        await answerQuestion(app, 'Not now')
        check('a site turned away is answered like a payment declined', (await weblnSettled(site, view)).error === WEBLN_DENIED)
        check('and no sheet was drawn', await confirmGone(app))
      })
    } finally {
      await closeElectron(app)
      await site.close()
      await framed.close()
    }
  }, QA_TEST_TIMEOUT_MS)
})

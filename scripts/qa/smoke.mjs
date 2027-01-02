// Real smoke check for the shell: its own regression check, exercised against
// the actual built app via real clicks and typing, not injected commands.
//
// app.firstWindow() is not reliable here -- it depends on view-add order, an
// implementation detail, not a contract. Windows are matched by URL via
// app.windows() instead (docs/decisions/resolved-questions.md C6).
//
// ---------------------------------------------------------------------------
// THREE RULES THIS FILE IS HELD TO. Each was learned by getting it wrong.
// ---------------------------------------------------------------------------
//
// 1. IT REPORTS, IT DOES NOT JUST EXIT. Per CLAUDE.md's traps list: never
//    trust an exit code alone -- this script prints a JSON result and a
//    failure list; read them, not just the exit code. That used to be
//    breakable: a click on a selector that could not match blocked until
//    Playwright gave up, the throw escaped main(), and nothing printed at
//    all. Now every interaction is bounded and error-trapped, the body is
//    wrapped, AND the report is printed BEFORE teardown -- because app.close()
//    can itself throw, most plausibly when the app has already died, which is
//    exactly the case the last-tab checks exercise.
//
// 2. NEVER WAIT FOR A CONDITION THE PRE-ACTION STATE ALREADY SATISFIES.
//    waitFor() returns the instant its predicate holds, so if it held before
//    the action fired, the assertion is a no-op that reports green. This is
//    subtle and it bit this file twice: "wait until the tab is at about:blank"
//    after a hostile URL, when the tab was ALREADY at about:blank, and
//    "wait until windows === tabs + 1" after closing a tab, when that was
//    ALREADY true before the close. Both passed while the exact regression
//    they existed to catch was present. Either establish an observable
//    TRANSITION first (park the tab somewhere else), or settle and read once.
//
// 3. ABSENCE OF AN EVENT CANNOT BE POLLED FOR. A refusal is a navigation that
//    must NOT happen. Polling cannot express that -- only waiting out the
//    window in which it could have happened, then reading. That is the one
//    place a fixed delay is the correct instrument rather than a lazy one;
//    everywhere else, wait for the condition.
//
// HERMETIC BY CONSTRUCTION. The resolver is configured so that NOTHING but
// 127.0.0.1 resolves -- not a per-host blackhole that a future edit could
// step around. `npm run smoke` passes on an air-gapped machine, and a change
// that made it depend on the network fails loudly here rather than quietly
// phoning out.
//
// Launch config, waiting/polling and chrome-state readers live in
// test/support/smoke-helpers.mjs (split out 2026-08-28, code-guidelines.md Rule 2,
// when the chrome restyle's bookmark scenarios would have pushed this file
// past its 800-line test ceiling) -- this file is scenarios, that one is
// plumbing.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBookmarksJourney } from './smoke-bookmarks.mjs'
import { closeElectron, launchElectron, mainOutput } from '../../test/support/launch-electron.mjs'
import { emptyDesktopTables } from '../../test/support/launch-env.mjs'
import {
  ABSENCE_SETTLE_MS,
  activeTabFaviconSrc,
  bookmarkUrls,
  bookmarksBarMatches,
  delay,
  evaluateRetrying,
  findChrome,
  findViewShowing,
  HERMETIC_RESOLVER,
  mismatch,
  navigateThroughSelfDestroyingView,
  readTabDocument,
  tabIds,
  tabViews,
  waitFor,
  waitForTab
} from '../../test/support/smoke-helpers.mjs'

/** Where the omnibox sends non-address input on a fresh profile: the Web3 search engine
 * (src/main/browsing/search-engines.ts). Only used to build the expected URL. The page
 * cannot load offline, so no network is learned for the name and the bar shows it as its plain origin. */
const SEARCH_TEMPLATE = 'https://search.orivon.eth/?q='

// A 1x1 transparent PNG -- real bytes, real content-type, so the favicon
// scenario below exercises the actual fetch/cap/encode path
// (src/main/favicon.ts) rather than a stub.
const FAVICON_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
)

/**
 * Two independent origins (two ports, both loopback) from one call each --
 * called twice below so the favicon scenario can exercise a CROSS-origin
 * navigation hermetically, not just same-origin persistence.
 */
async function startFixtureServer () {
  const pages = {
    '/a': '<title>fixture-a</title><body>fixture A</body>',
    '/b': '<title>fixture-b</title><body>fixture B</body>',
    '/c': '<title>fixture-c</title><body>fixture C</body>',
    '/d': '<title>fixture-d</title><body>fixture D</body>',
    '/icon-page': '<title>fixture-icon</title><link rel="icon" href="/icon.png"><body>fixture icon page</body>',
    // A literal, parser-inserted <script> -- main-world-socket.ts's own
    // extension-code check attributes a window.orivon.* call to this
    // document's own URL only when the calling code is real page script,
    // never code Playwright's own evaluate() injects (measured live: such
    // code carries no fileName at any frame, not even a dynamically
    // createElement()'d <script>, which Chromium also attributes as
    // `<anonymous>`). The result crosses back out through a plain global
    // a plain evaluateRetrying() read can see, which needs no attribution.
    '/orivon-probe': '<title>fixture-orivon-probe</title><script>window.__orivonProbe = (async () => {' +
      'const out = {}\n' +
      'try { out.grants = await window.orivon.app.grants() } catch (e) { out.grantsCode = e?.code ?? String(e) }\n' +
      'try { await window.orivon.app.manifest(); out.manifest = "resolved" } catch (e) { out.manifestCode = e?.code ?? String(e); out.manifestName = e?.name }\n' +
      'try { await window.orivon.fs.readFile("x.txt"); out.fs = "resolved" } catch (e) { out.fsCode = e?.code ?? String(e) }\n' +
      'window.__orivonProbeResult = out\n' +
      '})()</script><body>fixture orivon probe</body>'
  }
  const server = createServer((req, res) => {
    if (req.url === '/icon.png') {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(FAVICON_PNG)
      return
    }
    const body = pages[req.url] ?? '<title>fixture-404</title>'
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return { server, urlFor: (path) => `http://127.0.0.1:${port}${path}` }
}

async function main () {
  const result = { checks: [], leakChecks: [], skipped: [] }
  const failures = []
  const check = (name, cond, detail) => {
    result.checks.push(detail === undefined ? { name, pass: cond } : { name, pass: cond, detail })
    if (!cond) failures.push(detail === undefined ? name : `${name} -- ${detail}`)
  }
  /** Records that a whole group of checks did not run, so a consumer can tell
   * a partial run from a full one instead of inferring it from a count. */
  const skip = (section, reason) => {
    result.skipped.push({ section, reason })
    check(`section "${section}" could run`, false, reason)
  }

  /**
   * A click that records a named failure instead of throwing when its selector
   * cannot match. Some selectors here are legitimately absent when something
   * upstream regressed (an empty tab strip has no `.close` button), and that
   * is exactly when this file's JSON result matters most.
   */
  const clickChecked = async (page, selector, name) => {
    try {
      await page.click(selector)
      return true
    } catch (e) {
      check(name, false, `click on \`${selector}\` failed: ${String(e).split('\n')[0]}`)
      return false
    }
  }

  const { server, urlFor } = await startFixtureServer()
  // A second, independent origin -- used only by the favicon scenario, to
  // exercise a genuine cross-origin navigation hermetically.
  const { server: server2, urlFor: urlFor2 } = await startFixtureServer()
  // The ordinary build reads this machine's own table of programs for a scheme before it adds the IPFS package's rows, and a row for a scheme another program
  // opens waits idle to be asked, which closes the Web3 search engine: an empty table keeps the run the same on every machine (test/support/launch-env.mjs).
  const desktopDir = await mkdtemp(join(tmpdir(), 'orivon-smoke-desktop-'))
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: emptyDesktopTables(desktopDir) })

  try {
    // The integrations the build installs by itself (src/main/preinstalled/) run their host page in a view nobody sees (offscreen, attached to no window:
    // src/main/integration-host/host-view.ts) from the first start, at a moment the shell does not fix. Playwright lists it beside the shell's pages. A host is told
    // by what it is, the surface its preload stands in the page (`window.orivonIntegration`), never by the name of its entry file, which each package chooses.
    // The counts below leave those hosts out, as they leave an overlay out; each is still leak checked.
    const hostPages = new WeakSet()
    const isInstalledHost = async (win) => {
      if (hostPages.has(win)) return true
      const standsSurface = await win.evaluate(() => typeof window.orivonIntegration === 'object').catch(() => false)
      if (standsSurface) hostPages.add(win)
      return standsSurface
    }
    const shellWindows = async () => {
      const kept = []
      for (const win of app.windows()) if (!(await isInstalledHost(win))) kept.push(win)
      return kept
    }
    const bothWindows = await waitFor(async () => (await shellWindows()).length === 2)
    check(
      'exactly two windows on launch (chrome + one default tab)',
      bothWindows,
      bothWindows ? undefined : `saw ${(await shellWindows()).length} window(s)`
    )

    const chrome = findChrome(app)

    /** Asserts the leak checks covered every window, not just whichever
     * happened to have attached -- otherwise a slow tab attach silently
     * shrinks the only security-relevant coverage in this file to nothing,
     * and still reports green. */
    const leakCheck = async (label, expectedWindows) => {
      // An overlay view is built on first use (the address dropdown after a typed address), so the count leaves it
      // out, except at launch, where no overlay may exist. Its own leak check still runs below. A hidden host that is
      // just opening shows its surface a moment later, so the count is given time to settle.
      let counted = []
      await waitFor(async () => {
        counted = (await shellWindows()).filter((win) => label === 'on launch' || !win.url().includes('/overlay/'))
        return counted.length === expectedWindows
      })
      const windows = app.windows()
      check(
        `leak checks cover all ${expectedWindows} windows (${label})`,
        counted.length === expectedWindows,
        counted.length === expectedWindows ? undefined : `saw ${counted.length}`
      )
      for (const win of windows) {
        let leak
        try {
          leak = await evaluateRetrying(win, () => ({
            url: location.href,
            leakedRequire: typeof globalThis.require,
            leakedProcess: typeof globalThis.process
          }))
        } catch (error) {
          // A hidden page that closed meanwhile has nothing left to leak; none of the counted windows may.
          if (win.isClosed() && !counted.includes(win)) continue
          throw error
        }
        result.leakChecks.push({ when: label, ...leak })
        check(`no require() leak in ${leak.url} (${label})`, leak.leakedRequire === 'undefined')
        check(`no process leak in ${leak.url} (${label})`, leak.leakedProcess === 'undefined')
      }
    }
    await leakCheck('on launch', 2)

    // ---- Start-up marks: one line, printed once the window is shown, its page and first tab have loaded and web pages may load -----
    const startupLine = () => /^\[orivon\]\[startup\] (\{.*\})$/m.exec(mainOutput(app))?.[1]
    const printedStartup = await waitFor(() => startupLine() !== undefined)
    check('the start prints its start-up marks once', printedStartup && (mainOutput(app).match(/^\[orivon\]\[startup\] /gm) ?? []).length === 1)
    if (printedStartup) {
      const startup = JSON.parse(startupLine())
      const missing = ['entry', 'launched', 'bootStart', 'appReady', 'afterReadyDone', 'storesLoaded', 'firstWindowCreated', 'chromeLoaded', 'windowShown', 'firstTabLoaded', 'afterWindowDone', 'webContentReady'].filter((name) => !Number.isInteger(startup.marks?.[name]))
      check('the start-up line is complete and holds the core marks, in whole milliseconds', startup.complete === true && missing.length === 0 && Object.keys(startup.hooks ?? {}).length > 0, missing.length === 0 ? JSON.stringify({ base: startup.base, hooks: Object.keys(startup.hooks ?? {}), marks: startup.marks }) : `missing ${missing.join(', ')}`)
    }

    // ---- New-tab dashboard: real content, and the privilege boundary ------
    // Owner override, 2026-08-28 -- replaces about:blank for a fresh tab
    // (src/main/tabs.ts's createTab()). The one existing tab at this point
    // in the run IS the dashboard; the very next section below navigates it
    // away, so this has to run first.
    const [dashboardView] = tabViews(app, chrome)
    check('the one tab open at launch is identifiable', dashboardView !== undefined)

    if (dashboardView !== undefined) {
      check(
        "the fresh tab's own URL is the dashboard, not about:blank",
        dashboardView.url().endsWith('/newtab/index.html'),
        `saw ${dashboardView.url()}`
      )

      const dashboardShell = await evaluateRetrying(dashboardView, () => ({
        hasGetBookmarks: typeof window.orivonNewTab?.getBookmarks,
        hasNavigate: typeof window.orivonNewTab?.navigate
      }))
      check(
        "the dashboard's own preload exposes orivonNewTab (getBookmarks, navigate)",
        dashboardShell.hasGetBookmarks === 'function' && dashboardShell.hasNavigate === 'function',
        JSON.stringify(dashboardShell)
      )

      const apps = await evaluateRetrying(dashboardView, () => ({
        dock: document.querySelectorAll('#dock [data-app]').length,
        all: new Set(Array.from(document.querySelectorAll('.apps-screen [data-app]')).map((el) => el.dataset.app)).size,
        unnamed: Array.from(document.querySelectorAll('#dock .app-tile, .apps-screen .app-tile')).filter((el) => el.disabled || (el.querySelector('.app-name')?.textContent ?? '') === '').length
      }))
      const shipped = JSON.parse(readFileSync(new URL('../../src/renderer/newtab/featured/featured.json', import.meta.url), 'utf8')).length
      check(
        'the dashboard shows the featured apps, some in the dock and every one in All apps, each a live tile with its name',
        apps.dock >= 3 && apps.all === shipped && apps.unnamed === 0,
        JSON.stringify({ ...apps, shipped })
      )

      // Real UI interaction on the dashboard's OWN page, not a direct
      // orivonNewTab.navigate() call -- exercises the exact path a user
      // takes (typing into #search-input), through the same
      // omnibox-parsing tabs.navigate() already gives the chrome's own
      // address bar.
      await dashboardView.click('#search-input')
      await dashboardView.fill('#search-input', urlFor('/a'))
      // Enter here destroys dashboardView itself -- see
      // navigateThroughSelfDestroyingView's own doc comment (smoke-helpers.mjs) for why.
      const { navigated: dashboardNavigated, view: afterNavigateView } =
        await navigateThroughSelfDestroyingView(app, chrome, dashboardView, '#search-input', 'Enter', urlFor('/a'))
      check(
        "the dashboard's search box navigates the tab away from the dashboard",
        dashboardNavigated
      )

      if (afterNavigateView === undefined) {
        check('a tab view exists after the dashboard navigated away from itself', false)
      } else {
        // Privilege boundary: once this SAME tab has left the dashboard, its
        // preload's own location check (src/preload/newtab.ts) must no
        // longer expose the privileged API -- confirms the check re-verifies
        // on every load, not just once at tab creation.
        const afterNavigate = await evaluateRetrying(afterNavigateView, () => ({
          hasOrivonNewTab: typeof window.orivonNewTab,
          hasOrdinaryOrivon: typeof window.orivon
        }))
        check(
          'orivonNewTab is no longer exposed once the tab has left the dashboard',
          afterNavigate.hasOrivonNewTab === 'undefined' && afterNavigate.hasOrdinaryOrivon === 'object',
          JSON.stringify(afterNavigate)
        )

        // Build step 2's IPC bridge, on THIS SAME tab -- the exact one
        // preload/newtab.ts's fallback branch used to leave at { version: 0 }
        // before surface/orivon.ts existed. This is a SHELL-WIRING check, not
        // a capability-enforcement one: docs/development/testing.md is
        // explicit that the dedicated capability e2e test (not yet built)
        // owns that claim. What this proves is narrower and still real --
        // ipcMain.handle(CONTROL_CHANNEL) is registered, an origin WAS
        // derived from the sender frame (a null origin denies before ever
        // reaching the broker), and an OrivonError's .code and .name survive
        // contextBridge intact, which src/contracts/errors.ts's closed enum
        // depends on absolutely and which nothing in this repository
        // establishes anywhere else.
        // Navigates to a fixture page whose OWN literal <script> makes these
        // calls (scripts/qa/smoke.mjs's own startFixtureServer, '/orivon-probe'):
        // a window.orivon.* call made from code Playwright's evaluate()
        // itself injects has no page frame at all (measured live -- not
        // even a dynamically created <script> element gets one, Chromium
        // attributes it `<anonymous>`), so main-world-socket.ts's
        // extension-code check refuses it the same way it refuses any
        // other caller it cannot attribute, correctly. Reading the result
        // back out is a plain property read, which needs no attribution.
        await afterNavigateView.goto(urlFor('/orivon-probe'))
        await waitFor(async () => await evaluateRetrying(afterNavigateView, () => window.__orivonProbeResult !== undefined))
        const control = await evaluateRetrying(afterNavigateView, () => window.__orivonProbeResult)
        check(
          'orivon.app.grants round-trips ok with no grants registered for this origin',
          Array.isArray(control.grants) && control.grants.length === 0,
          JSON.stringify(control)
        )
        check(
          "an OrivonError's code and name survive contextBridge (orivon.app.manifest with no manifest registered)",
          control.manifestCode === 'internal' && control.manifestName === 'OrivonError',
          JSON.stringify(control)
        )
        check(
          'orivon.fs.readFile is denied before this origin holds an fs grant',
          control.fsCode === 'denied',
          JSON.stringify(control)
        )
      }
    } else {
      skip('new-tab dashboard', 'no tab view was open at launch to test')
    }

    /** Types into the address bar and presses Enter, then waits for the shell
     * to report every field the caller is about to assert. The typing itself
     * is error-trapped so a regression in `#address` is a named failure rather
     * than an abort. */
    const navigateTo = async (input, expected) => {
      try {
        await chrome.click('#address')
        await chrome.fill('#address', input)
        await chrome.press('#address', 'Enter')
      } catch (e) {
        check(`address bar accepts typing (${input.slice(0, 40)})`, false, String(e).split('\n')[0])
        return { ok: false, info: undefined }
      }
      return waitForTab(chrome, expected)
    }

    /** check() over a waitForTab() result, with "wanted X, saw Y" on failure. */
    const checkTab = (name, expected, { ok, info }) =>
      check(name, ok, ok ? undefined : mismatch(expected, info))

    const wantA = { address: urlFor('/a'), title: 'fixture-a' }
    checkTab('address-bar navigation loaded fixture A (URL and title)', wantA, await navigateTo(urlFor('/a'), wantA))

    const wantB = { address: urlFor('/b'), title: 'fixture-b', backDisabled: false }
    checkTab(
      'address-bar navigation loaded fixture B, and back became enabled',
      wantB,
      await navigateTo(urlFor('/b'), wantB)
    )

    await clickChecked(chrome, '#back', 'the back button is clickable')
    const wantBack = { address: urlFor('/a'), title: 'fixture-a', forwardDisabled: false }
    checkTab(
      'back button returned to fixture A, and forward became enabled',
      wantBack,
      await waitForTab(chrome, wantBack)
    )

    await clickChecked(chrome, '#forward', 'the forward button is clickable')
    const wantFwd = { address: urlFor('/b'), title: 'fixture-b' }
    checkTab('forward button returned to fixture B', wantFwd, await waitForTab(chrome, wantFwd))

    // Resize check -- verifies chrome + tab bounds actually track a window
    // resize (its size events call layoutAll() in src/main/shell/window.ts),
    // via each view's OWN rendered viewport rather than reaching into
    // main-process internals.
    // 76, not 104: nothing is bookmarked yet and an empty bookmarks bar is
    // not rendered, so the chrome is two rows here. Both numbers live in
    // src/main/shell/window-layout.ts (CHROME_TOP_ROWS, CHROME_HEIGHT) and
    // style.css too.
    const CHROME_HEIGHT = 76
    const targetWidth = 900
    const targetHeight = 700
    await app.evaluate(({ BaseWindow }, { w, h }) => {
      BaseWindow.getAllWindows()[0].setContentBounds({ x: 0, y: 0, width: w, height: h })
    }, { w: targetWidth, h: targetHeight })

    const resized = await waitFor(async () =>
      (await evaluateRetrying(chrome, () => window.innerWidth)) === targetWidth
    )
    const chromeViewport = await evaluateRetrying(chrome, () => ({ w: window.innerWidth, h: window.innerHeight }))
    check(
      `chrome view tracks resize (width ${chromeViewport.w} === ${targetWidth})`,
      resized && chromeViewport.w === targetWidth
    )

    const [tabView] = tabViews(app, chrome)
    if (tabView === undefined) {
      check('a tab view exists to check resize on', false)
    } else {
      const tabViewport = await evaluateRetrying(tabView, () => ({ w: window.innerWidth, h: window.innerHeight }))
      check(
        `tab view width tracks resize (${tabViewport.w} === ${targetWidth})`,
        tabViewport.w === targetWidth
      )
      // The height the window got, not the one asked for: macOS keeps a window inside the visible screen, and a
      // screen shorter than targetHeight gets a shorter window.
      const contentHeight = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].getContentBounds().height)
      check(
        `tab view height is window height minus CHROME_HEIGHT (${tabViewport.h} === ${contentHeight - CHROME_HEIGHT})`,
        tabViewport.h === contentHeight - CHROME_HEIGHT
      )
    }

    // ---- Two tabs: back/forward per tab, no cross-tab history leak -------
    // Everything above exercised a single tab. back()/forward()
    // (src/main/tabs.ts) act on ONE tab's own navigationHistory -- prove that
    // switching tabs shows each tab exactly as it was left, in both
    // directions, after driving the OTHER tab's history around.
    //
    // Scope note, so this is not read as more than it is: each WebContentsView
    // owns its navigationHistory by construction, so a literal shared-history
    // regression is not reachable from the current code. What these checks
    // genuinely guard is the layer that CAN regress -- activateTab() and the
    // ShellState push that repaints the toolbar for the newly active tab.
    // Storage isolation is a different property with no coverage here: every
    // tab shares session.defaultSession (no `partition` in tabs.ts), which is
    // correct at build step 1 and becomes a real requirement at step 4.
    const newTabClicked = await clickChecked(chrome, '#new-tab', 'the new-tab button is clickable')
    const twoTabs = newTabClicked && await waitFor(async () => (await tabIds(chrome)).length === 2)
    check('opening a new tab makes two tabs', twoTabs)

    if (!twoTabs) {
      skip('two tabs + last-tab close', 'the tab strip never reached two tabs')
    } else {
      const [tab1Id, tab2Id] = await tabIds(chrome)

      // Wait for the new tab to actually BE the active one before typing.
      // The renderer's submit handler reads currentState.activeTabId
      // (src/renderer/main.ts), so typing before that push lands would
      // navigate tab 1 and blame tab 2 for the result.
      const wantNewActive = { activeId: tab2Id }
      checkTab(
        'the new tab becomes the active one before anything is typed into it',
        wantNewActive,
        await waitForTab(chrome, wantNewActive)
      )

      const wantC = { activeId: tab2Id, address: urlFor('/c'), title: 'fixture-c' }
      checkTab('tab 2 address-bar navigation loaded fixture C', wantC, await navigateTo(urlFor('/c'), wantC))

      const wantD = { activeId: tab2Id, address: urlFor('/d'), title: 'fixture-d' }
      checkTab('tab 2 address-bar navigation loaded fixture D', wantD, await navigateTo(urlFor('/d'), wantD))

      await clickChecked(chrome, '#back', 'the back button is clickable with two tabs open')
      checkTab('tab 2 back returned to fixture C', wantC, await waitForTab(chrome, wantC))

      await clickChecked(chrome, '#forward', 'the forward button is clickable with two tabs open')
      checkTab('tab 2 forward returned to fixture D', wantD, await waitForTab(chrome, wantD))

      // Switch to tab 1 with a real click on the tab strip (this file's "real
      // clicks, not injected commands" rule), addressed by id rather than by
      // ":not(.active)". Tab 1 was left at the TIP of about:blank -> /a -> /b
      // by the single-tab checks above (it went back to A, then forward to B
      // again) -- so back is available and forward is not.
      await clickChecked(chrome, `[data-id="${tab1Id}"] .title`, 'tab 1 is clickable in the tab strip')
      const wantTab1 = {
        activeId: tab1Id,
        title: 'fixture-b',
        address: urlFor('/b'),
        backDisabled: false,
        forwardDisabled: true
      }
      checkTab(
        "switching to tab 1 shows it exactly as left -- tab 2's navigation did not reach it",
        wantTab1,
        await waitForTab(chrome, wantTab1)
      )

      // Reverse direction, asserting the SAME five fields -- "exactly as left"
      // has to mean the same thing both ways. Tab 2 sits at the tip of
      // about:blank -> /c -> /d, so back is available and forward is not; an
      // earlier draft omitted forwardDisabled here, which is the one field a
      // history leak would move.
      await clickChecked(chrome, `[data-id="${tab2Id}"] .title`, 'tab 2 is clickable in the tab strip')
      const wantTab2 = {
        activeId: tab2Id,
        title: 'fixture-d',
        address: urlFor('/d'),
        backDisabled: false,
        forwardDisabled: true
      }
      checkTab(
        'switching back to tab 2 shows it exactly as left -- visiting tab 1 did not reach it',
        wantTab2,
        await waitForTab(chrome, wantTab2)
      )

      // Tabs created after launch go through the same createTab() path, but
      // nothing had re-checked the privilege boundary on one.
      await leakCheck('with a second tab open', 3)

      // Both tabs are left open here -- the close-everything check
      // (A16, resolved) runs LAST in this file, once nothing after it
      // needs `app`/`chrome` alive. See that section's own header for why.
    }

    // ---- Address-bar text that is not a URL resolves to a search ---------
    // Owner decision: non-address input is searched on the Web3 by default
    // (Orivon Search), and on the Web2 (DuckDuckGo) when the person switches.
    //
    // What this check proves, precisely: parseOmniboxInput's `search` branch
    // reaches loadURL with the exact right target, through the real
    // renderer -> IPC -> TabManager path. What it does NOT prove, and cannot,
    // is that the engine answered -- the address bar shows the address the
    // search is loading (pending) from the moment its load starts, and after
    // that the tab's webContents.getURL(), and Chromium commits the REQUESTED
    // url even when it serves an error page instead. An earlier version of this check
    // claimed to exercise a real network round trip and forbade "mocking" it;
    // that claim was false -- it passed identically with DNS blackholed, which
    // is how the discrepancy was found. Making it a genuine round-trip test
    // would mean asserting the LOADED PAGE, and would forfeit running offline.
    const SEARCH_QUERY = 'orivon browser smoke check'
    // Built the same way production builds it (omnibox.ts), rather than
    // re-implementing the encoding -- hand-rolled variants diverge on !'()*~
    const expectedSearchUrl = `${SEARCH_TEMPLATE}${new URLSearchParams({ q: SEARCH_QUERY }).toString().slice(2)}`

    // Nothing is known yet of where the engine name's page lives, so the bar
    // shows the name bare, with no scheme.
    const wantSearch = { address: expectedSearchUrl.replace(/^https:\/\//, '') }
    // The bar shows the name while the page of the name is still waiting for its first check by the ENS and Ethereum light client packages, which the
    // run has no network for, so the check ends in the page that says so after the packages' retries. This item reads the address the bar shows
    // meanwhile, not the commit of the results page: it says nothing of those seconds, and the wait is the one of a loopback page.
    const search = await navigateTo(SEARCH_QUERY, wantSearch)

    checkTab('a plain-text address-bar entry resolves to an Orivon Search search, not a URL', wantSearch, search)
    // The query sits in the address's own query string, as Orivon Search reads it.
    const q = new URLSearchParams(search.info?.address?.split('?')[1] ?? '').get('q')
    check(
      'the search query carries the exact typed text',
      q === SEARCH_QUERY,
      q === SEARCH_QUERY ? undefined : `q read ${JSON.stringify(q ?? null)}`
    )

    // ---- Dangerous schemes typed into the address bar are refused --------
    // The address bar is chrome-privileged input: a scheme the shell will
    // navigate to here is a sandbox escape or a local-file disclosure one
    // keystroke away (src/main/omnibox.ts's own header; security-model.md
    // T1/T10). parseOmniboxInput is unit tested as a pure function, but
    // nothing exercised the WIRING -- renderer -> IPC ->
    // TabManager.resolveTarget -> loadURL. That gap is the dangerous one: a
    // change adding scheme pass-through in tabs.ts (T23's magnet: handling
    // lands in exactly this code path) keeps every unit test green while
    // re-opening the hole. Confirmed by mutation.
    //
    // TWO THINGS MAKE THIS CHECK REAL, and both were absent from the first
    // version, which passed while /etc/passwd rendered in the tab:
    //
    //   1. The tab is PARKED on a real fixture page before each hostile input,
    //      so the refusal is an observable TRANSITION (fixture -> about:blank)
    //      rather than a state the tab was already in. Rule 2 in the header.
    //   2. After the transition, it SETTLES and reads once, because a refusal
    //      is the absence of a navigation and absence cannot be polled for.
    //      A pass-through deferred by 300ms slipped past the version without
    //      this. Rule 3 in the header.
    //
    // Each case asserts BOTH the shell's view and the tab's own location -- a
    // check that trusted the toolbar alone would be blind to T25 -- and, where
    // a payload could execute without moving `location`, that it did not.
    const HOSTILE_INPUTS = [
      { input: "javascript:document.title='PWNED-JS'", marker: 'PWNED-JS' },
      { input: 'data:text/html,<title>PWNED-DATA</title>', marker: 'PWNED-DATA' },
      // A file with a host (a share) is no local file: it is refused as every file: address was, while a path or empty-host file: address typed here opens the file in a tab of its own.
      { input: 'file://nas/share/passwd', marker: undefined },
      // about:blank would be indistinguishable from the fallback, but
      // about:config is not: rejected it lands on about:blank, passed through
      // it commits an about: page. Names Orivon has a page for (about:version)
      // open that page instead, so a name with none is the one to type.
      { input: 'about:config', marker: undefined }
    ]

    for (const { input, marker } of HOSTILE_INPUTS) {
      const scheme = input.split(':')[0]

      const parked = await navigateTo(urlFor('/a'), wantA)
      checkTab(`the tab is parked on a real page before typing ${scheme}:`, wantA, parked)

      // Grab the view WHILE it is identifiable by the parked URL. The page
      // object stays valid across the navigation that follows, so the read
      // below is guaranteed to be of the tab that was typed into.
      const view = findViewShowing(app, chrome, urlFor('/a'))
      check(`the parked tab view is identifiable before typing ${scheme}:`, view !== undefined)

      const refused = await navigateTo(input, { address: '' })
      await delay(ABSENCE_SETTLE_MS)
      const seen = await readTabDocument(view)
      const landedSafe = refused.ok && seen?.href === 'about:blank'

      check(
        `the address bar refuses ${scheme}: and falls back to the new-tab page`,
        landedSafe,
        landedSafe
          ? undefined
          : `address bar read ${JSON.stringify(refused.info?.address)}, tab location ${JSON.stringify(seen?.href)}`
      )
      if (marker !== undefined) {
        check(
          `${scheme}: payload did not execute in the tab`,
          seen !== undefined && seen.title !== marker,
          seen?.title === marker ? `tab title became ${JSON.stringify(marker)}` : undefined
        )
      }
    }

    // ---- Bookmarks bar: the whole journey, in smoke-bookmarks.mjs -------
    await runBookmarksJourney({ app, chrome, check, checkTab, clickChecked, navigateTo, urlFor, wantA })

    // ---- Real favicons: fetched, rendered as data:, cleared on origin change
    // Chrome bugfix round, 2026-08-28 (src/main/favicon.ts). Two independent
    // hermetic origins (urlFor/urlFor2) so the cross-origin clear is a real
    // transition, not a same-origin persistence that happens to look right.
    const parkedNoFavicon = await navigateTo(urlFor('/a'), wantA)
    checkTab('parked on a page with no declared favicon before the favicon check', wantA, parkedNoFavicon)
    check(
      'a page with no declared favicon shows the generic globe, not a fetched image',
      await waitFor(async () => (await activeTabFaviconSrc(chrome)) === null)
    )

    const wantIcon1 = { address: urlFor('/icon-page'), title: 'fixture-icon' }
    checkTab(
      'navigated to a page that declares a real favicon',
      wantIcon1,
      await navigateTo(urlFor('/icon-page'), wantIcon1)
    )
    check(
      "the real favicon renders as a data: URL, never the site's own http(s) URL",
      await waitFor(async () => {
        const src = await activeTabFaviconSrc(chrome)
        return typeof src === 'string' && src.startsWith('data:image/')
      })
    )

    const wantIcon2 = { address: urlFor2('/icon-page'), title: 'fixture-icon' }
    checkTab(
      'navigated to a SECOND, independent origin that also declares a favicon',
      wantIcon2,
      await navigateTo(urlFor2('/icon-page'), wantIcon2)
    )
    check(
      'the favicon still renders correctly right after a cross-origin navigation',
      await waitFor(async () => {
        const src = await activeTabFaviconSrc(chrome)
        return typeof src === 'string' && src.startsWith('data:image/')
      })
    )

    const wantBackToNoFavicon = { address: urlFor('/a'), title: 'fixture-a' }
    checkTab(
      'navigated back to the original origin\'s no-favicon page',
      wantBackToNoFavicon,
      await navigateTo(urlFor('/a'), wantBackToNoFavicon)
    )
    check(
      'the stale favicon is cleared on a cross-origin navigation, not carried over as a leftover <img>',
      await waitFor(async () => (await activeTabFaviconSrc(chrome)) === null)
    )

    // ---- A16, resolved: closing the last tab closes the window -----------
    // Owner decision, 2026-08-28 (docs/open-questions.md A16) -- overrules
    // this file's own prior "CURRENT BEHAVIOUR, pending A16, not a spec"
    // framing; that framing is gone, this is now a specification.
    //
    // MUST RUN LAST. On this platform (non-darwin), the window closing
    // fires index.ts's window-all-closed -> app.quit(), so nothing after
    // this point can use `chrome` or `app` again -- there is no window
    // left to read state from, and the process itself may already be
    // exiting.
    const finalTabIds = await tabIds(chrome)
    check('at least one tab is open going into the close-everything check', finalTabIds.length > 0)

    for (const id of finalTabIds) {
      await clickChecked(chrome, `[data-id="${id}"] .close`, `tab ${id}'s close button is clickable`)
    }

    // Windows, not pages: on macOS the app stays without a window, and the hidden hosts of the packages it carries stay with it. Where
    // it quits instead, nothing is left to ask, and Playwright has no page of it either.
    const windowsLeft = async () => {
      try { return await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length) } catch { return app.windows().length }
    }
    const windowClosed = await waitFor(async () => (await windowsLeft()) === 0)
    check(
      'closing the last tab closes the window (A16)',
      windowClosed,
      windowClosed ? undefined : `${await windowsLeft()} window(s) remain`
    )
  } catch (e) {
    // The header of this file promises a JSON result and a failure list. A
    // throw is exactly when they are most useful, so it becomes a check rather
    // than replacing the output with a stack trace.
    check('the smoke script ran to completion without throwing', false, String(e?.stack ?? e))
  }

  // REPORT BEFORE TEARDOWN. app.close() can throw -- most plausibly when the
  // app has already died, which is the scenario the last-tab checks exercise
  // -- and a throw there would discard everything collected above.
  console.log(JSON.stringify(result, null, 2))
  if (failures.length > 0) {
    console.error('\nSmoke check FAILED:')
    for (const f of failures) console.error(`  - ${f}`)
  }

  try {
    await closeElectron(app) // never a bare app.close(): only this removes the temp profile (A159)
  } catch (e) {
    console.error('teardown: closeElectron failed (results stand):', String(e).split('\n')[0])
  }
  server.close()
  server2.close()
  await rm(desktopDir, { recursive: true, force: true })

  if (failures.length > 0) process.exit(1)
  console.log('\nSmoke check passed.')
}

main().catch((e) => {
  console.error('Smoke check crashed before it could report:', e)
  process.exit(1)
})

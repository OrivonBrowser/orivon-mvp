// The confirmation sheet and the wash behind it, in the running shell. The wash is proven first, with the display's own
// pointer and keyboard (they pass through the window's view stack, which a debugger's input never does): over an
// ordinary tab it takes a click, a middle click, a wheel turn and a key, and the page counts none of
// them, while the same input before and after reaches the page.
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { focusWebContents, underVirtualDisplay } from '../support/focus-helpers.js'
import { inputListeners, setCover, tabCentre, useDisplayInputOn } from '../support/confirm-support.js'
import { html, launchShell, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'

const E2E_TIMEOUT_MS = 180_000
const servers: FixtureServer[] = []

afterAll(async () => {
  for (const server of servers) await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A page that counts what it hears, by kind. */
const COUNTING_PAGE = `<!doctype html><meta charset="utf-8"><title>Counting page</title>
<body style="margin:0;height:100vh;font:16px sans-serif"><h1>Counting page</h1>
<script>
window.__seen = {}
for (const kind of ['mousedown', 'mouseup', 'click', 'auxclick', 'wheel', 'keydown', 'keyup']) {
  window.addEventListener(kind, () => { window.__seen[kind] = (window.__seen[kind] || 0) + 1 }, true)
}
</script></body>`

async function serveCountingPage (): Promise<string> {
  const server = await startServer((_request, response) => { html(response, COUNTING_PAGE) })
  servers.push(server)
  return server.origin
}

const heard = async (page: Page): Promise<Record<string, number>> => await page.evaluate(() => ({ ...(window as unknown as { __seen: Record<string, number> }).__seen }))

it.skipIf(!underVirtualDisplay())('the wash over a tab takes the click, the middle click, the wheel and the keys, and the page hears none of them', async () => {
  const origin = await serveCountingPage()
  const { app, chrome } = await launchShell()
  try {
    const page = await visit(app, chrome, `${origin}/`)
    await focusWebContents(app, page.url())
    const centre = await tabCentre(app)

    // The same input reaches the page when nothing covers it, so the count below can tell.
    useDisplayInputOn(centre)
    expect(await waitFor(async () => { const seen = await heard(page); return (seen['click'] ?? 0) >= 1 && (seen['auxclick'] ?? 0) >= 1 && (seen['wheel'] ?? 0) >= 1 && (seen['keydown'] ?? 0) >= 1 })).toBe(true)
    const before = await heard(page)
    const idle = await inputListeners(app, origin)

    await setCover(app, true)
    expect(await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover'))).toBe(true)
    // Its page has loaded and reported itself drawn, and the tab's page now drops what is sent to it.
    await delay(1_000)
    expect(await inputListeners(app, origin)).toEqual({ keys: idle.keys + 1, mouse: idle.mouse + 1 })

    useDisplayInputOn(centre)
    await delay(ABSENCE_SETTLE_MS)
    expect(await heard(page)).toEqual(before)

    await setCover(app, false)
    expect(await waitFor(async () => !(await popoverShown(app, 'overlay=confirm-cover')))).toBe(true)
    expect(await inputListeners(app, origin)).toEqual(idle)
    await focusWebContents(app, page.url())
    useDisplayInputOn(centre)
    expect(await waitFor(async () => { const seen = await heard(page); return (seen['click'] ?? 0) > (before['click'] ?? 0) && (seen['keydown'] ?? 0) > (before['keydown'] ?? 0) })).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

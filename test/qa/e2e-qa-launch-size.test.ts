// A visual state is captured in a window of one fixed size, which `prepareWindow` sets. A window that opens at another size
// (a display smaller than that size, as the Windows runner's is, or a frame the size leaves out) is resized by the first state's
// own `prepareWindow`, and a resize closes every popover: a spec that opened one before its first state then captured a window
// without it, or pressed in a popover that was gone. `launchShell` sizes the window of a state's launch before it returns.

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { prepareWindow } from '../support/qa-visual.js'
import { ABSENCE_SETTLE_MS, delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Where a display of 1024 by 768 opens the window: the place the profile remembers. */
const SMALL_DISPLAY = { version: 1, bounds: { x: 0, y: 0, width: 1024, height: 768 }, maximized: false }

it('a launch that names a scheme is sized before the spec opens a popover, so its first state does not close it', async () => {
  const { app, chrome } = await launchShell({
    scheme: 'light',
    seedProfile: async (dir: string) => { await writeFile(join(dir, 'window-state.json'), JSON.stringify(SMALL_DISPLAY)) }
  })
  try {
    await chrome.click('#networks-btn')
    expect(await waitFor(async () => await popoverShown(app, '/networks/'))).toBe(true)
    // What every state does first: a window still at its opening size is resized here.
    await prepareWindow(app)
    // A popover closed by the resize cannot be polled for: settle, then read once.
    await delay(ABSENCE_SETTLE_MS)
    expect(await popoverShown(app, '/networks/')).toBe(true)
    expect(await chrome.evaluate(() => window.innerWidth)).toBe(1280)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

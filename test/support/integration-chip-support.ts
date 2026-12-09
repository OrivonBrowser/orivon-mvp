// The status chip in the address pill while a name is held, as a spec reads it, and the way a spec keeps a name held across several captures.
import type { Page } from 'playwright'
import { clickAddressBarRetrying } from './e2e-helpers.js'
import type { Check } from './qa-visual.js'
import { waitFor } from './smoke-helpers.mjs'

/** Whether the chip reads `words` within `timeoutMs`: shown, and with those words. */
export async function chipReads (chrome: Page, words = 'Asking your name resolver...', timeoutMs = 8_000): Promise<boolean> {
  return await waitFor(async () => await chrome.evaluate((expected) => {
    const button = document.querySelector<HTMLButtonElement>('#integration-chip button')
    return button !== null && !button.hidden && document.querySelector('#integration-chip .integration-chip-text')?.textContent === expected
  }, words), timeoutMs)
}

/**
 * Asks for `url` again while its name is held, and checks the chip says so. The name front answers a name still held when its client's wait for a connection is nearly over
 * (`ASK_MARGIN_MS` under Chromium's 30 s, `integration-opener.ts`) with an error, so a spec that captures several states of one held name asks again before each later one: every
 * state then has the front's whole time, however long the captures before it took.
 */
export async function askHeldNameAgain (chrome: Page, url: string, check: Check): Promise<void> {
  await clickAddressBarRetrying(chrome, url)
  check('the chip reads "Asking your name resolver..." again when the held name is asked for again', await chipReads(chrome))
}

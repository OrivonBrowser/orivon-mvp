// What the cross-type journey spec shares: the identifier a tree gets from the fixture gateway before the rig that serves it exists, the
// provider tree the journey site's score integration is published at, and the pages the journey reads (the chip, the site info, Integrations).
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { chooseCode, codeLine, openIntegrations } from '../support/integrations-page-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { bucketFile, bucketOf, shippedSourceFiles } from '../web3/score-provider-support.js'

export const PROVIDER_NAME = 'Journey score'

/** The identifier the fixture gateway gives `files`: the same for the same files, so a tree can name another before the rig holding both is started. */
export async function identifierOf (files: Record<string, string | Uint8Array>): Promise<string> {
  const probe = await startFixtureGateway({ tree: files }, {})
  try {
    return probe.roots['tree']!
  } finally {
    await probe.close()
  }
}

/**
 * The files of a Web3 Score provider, in the format its tooling publishes, that rates `pageId` at `level` under the name `name`, and every source Orivon
 * ships at Level 4: a page shows no more than the level of the source that loaded it, and the pages here are loaded through the gateways row.
 */
export async function providerTree (pageId: string, level: number, name: string): Promise<Record<string, string>> {
  return {
    'score/provider.json': JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 }),
    ...Object.fromEntries([...await shippedSourceFiles(4)].map(([path, body]) => [path.slice(1), body])),
    [`score/website/${bucketOf(pageId)}.json`]: bucketFile(pageId, level, [name])
  }
}

interface ChipState { readonly shown: boolean, readonly text: string }

/** The toolbar's status chip, as the person sees it now. */
export async function chipNow (chrome: Page): Promise<ChipState> {
  return await chrome.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>('#integration-chip button')
    return { shown: button !== null && !button.hidden, text: document.querySelector('#integration-chip .integration-chip-text')?.textContent ?? '' }
  })
}

export const chipShows = async (chrome: Page, text: string, within = 8_000): Promise<boolean> => await waitFor(async () => {
  const now = await chipNow(chrome)
  return now.shown && now.text === text
}, within)

export const chipGone = async (chrome: Page, within = 15_000): Promise<boolean> => await waitFor(async () => !(await chipNow(chrome)).shown, within)

/** The site info popover of the active tab: the text of its Uses page, where it names the source that loaded the page and the ones tried first. */
export async function loadedFromText (app: ElectronApplication, chrome: Page): Promise<string> {
  const popupOf = (): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/') && !w.isClosed())
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => popupOf() !== undefined, 5_000)) throw new Error('the site info did not open')
  const popup = popupOf() as Page
  await waitFor(async () => (await popup.evaluate(() => document.body.innerText)).includes('Loaded from'), 8_000)
  const text = await popup.evaluate(() => document.body.innerText)
  await chrome.click('#web3-score-btn')
  await waitFor(() => popupOf() === undefined, 5_000)
  await chrome.waitForTimeout(400)
  return text
}

/**
 * The names a type's page of Integrations lists, in order. The Nodes page draws the providers of one code at a time, so for it `code` is the code
 * whose providers are read; nothing is listed under a code the page has no line for. A page that draws no row (a private window carries no packet,
 * so the page of a type no installed integration serves holds nothing yet) lists nothing.
 */
export async function namesOfType (app: ElectronApplication, chrome: Page, type: string, code?: string): Promise<string[]> {
  const page = await openIntegrations(app, chrome, `/type/${type}`)
  await page.locator('.irow .row-name, .empty-state, .code-line').first().waitFor()
  if (code !== undefined) {
    if (await codeLine(page, code).count() === 0) return []
    await chooseCode(page, code)
  }
  const rows = page.locator('.irow .row-name')
  if (await rows.count() === 0 && !(await rows.first().waitFor({ timeout: 1_500 }).then(() => true, () => false))) return []
  return (await rows.allTextContents()).map((name) => name.trim())
}

/** One request of the Integrations page's own channel, as its buttons make it. */
export async function request (page: Page, command: object): Promise<unknown> {
  return await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)
}


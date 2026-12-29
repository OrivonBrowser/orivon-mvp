// The toolbar's status chip for a page that waits on the browser: a call to the person's Web3 Score provider that takes two
// seconds shows "Asking your Web3 Score provider..." from half a second in and is gone when the answer comes, and a call that
// answers sooner never shows it; a name whose resolver answers slowly shows "Asking your name resolver..." on the tab
// that is loading it, not on another tab, and the chip goes when the page loads. The resolver is a fixture packet listed beside the
// build's own for the launch, a name resolver that holds a name of its own back before it answers. The chip is read from the chrome's own
// page, and a recorder watches it change so that "never" and "within" are about every moment of the run, not one look.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-status-chip.test.ts
import { afterAll, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { delay, tabIds, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { listFixtureSite, writeListing } from './preinstalled-support.js'
import { askUseTracked, closeSiteInfo, readUses, registerBareSite, startAppServer } from './use-support.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from './use-support.js'

/** How long the chip waits before it shows. */
const SHOW_AFTER_MS = 500
const PROVIDER_DELAY_MS = 2_000
/** The name's resolution is held longer than the steps that look at the chip on each tab take. */
const NAME_DELAY_MS = 6_000
const SCORE_WORDS = 'Asking your Web3 Score provider...'
const NAME_WORDS = 'Asking your name resolver...'
/** The fixture resolver of the second test, listed as a packet of the build, and the name it holds back (a name that starts with `slow-` waits `NAME_DELAY_MS`). */
const RESOLVER_SITE = 'slow-resolver.eth'
const RESOLVER_FOLDER = 'fixturens'
const SLOW_NAME = 'slow-name.fixturens'
const RESOLVER_OWNER = { kind: 'owner' as const, owner: `0x${'a1'.repeat(20)}` }
/**
 * Two pages of a fixture gateway, so the second ask is not answered from what the first one learned. A score is asked about the content a typed address stands at now, which the reader has to
 * read: an address nothing serves names nothing and is answered at once, without asking the provider, so each is served.
 */
const PAGES = {
  first: { 'index.html': '<!doctype html><meta charset="utf-8"><title>first scored page</title><body>first</body>' },
  second: { 'index.html': '<!doctype html><meta charset="utf-8"><title>second scored page</title><body>second</body>' }
}
/** The answer reaches the chrome through a state push. */
const HIDES_WITHIN_MS = 500

const servers: Array<Pick<FixtureServer, 'close'>> = []
afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface ChipChange { readonly at: number, readonly shown: boolean, readonly text: string }

/** Records every time the chip appears or goes, with the words it carried and the time. */
async function recordChip (chrome: Page): Promise<void> {
  await chrome.evaluate(() => {
    const log: ChipChange[] = []
    ;(window as unknown as { __chipLog: ChipChange[] }).__chipLog = log
    const button = document.querySelector<HTMLButtonElement>('#integration-chip button')
    const words = document.querySelector<HTMLElement>('#integration-chip .integration-chip-text')
    if (button === null || words === null) throw new Error('the chip is not in the chrome')
    let last = !button.hidden
    new MutationObserver(() => {
      const shown = !button.hidden
      if (shown === last) return
      last = shown
      log.push({ at: Date.now(), shown, text: words.textContent ?? '' })
    }).observe(button, { attributes: true, attributeFilter: ['hidden'], childList: true, subtree: true, characterData: true })
  })
}

async function chipLog (chrome: Page): Promise<ChipChange[]> {
  return await chrome.evaluate(() => (window as unknown as { __chipLog: ChipChange[] }).__chipLog.slice())
}

async function chipNow (chrome: Page): Promise<{ shown: boolean, text: string }> {
  return await chrome.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>('#integration-chip button')
    return { shown: button !== null && !button.hidden, text: document.querySelector('#integration-chip .integration-chip-text')?.textContent ?? '' }
  })
}

const chipShows = async (chrome: Page, text: string): Promise<boolean> => await waitFor(async () => {
  const now = await chipNow(chrome)
  return now.shown && now.text === text
}, 5_000)

/** Where the chip and the level mark sit in the address pill while both show, in a window wide enough for both (the mark gives way under 540px). */
async function chipAndMarkEdges (chrome: Page): Promise<{ width: number, chipRight: number | null, markLeft: number | null }> {
  return await chrome.evaluate(() => {
    const chip = document.querySelector<HTMLButtonElement>('#integration-chip button')
    const mark = document.querySelector<HTMLButtonElement>('#web3-mark')
    const shown = (el: HTMLElement | null): el is HTMLElement => el !== null && !el.hidden && el.getClientRects().length > 0
    return {
      width: document.body.clientWidth,
      chipRight: shown(chip) ? chip.getBoundingClientRect().right : null,
      markLeft: shown(mark) ? mark.getBoundingClientRect().left : null
    }
  })
}

const chipGone = async (chrome: Page): Promise<boolean> => await waitFor(async () => !(await chipNow(chrome)).shown, 5_000)

/** The page asks its Web3 Score provider about `address` and reports when it asked and when the answer came. */
async function askScore (site: AppServer, view: Page, address: string): Promise<{ started: number, settled: number, answer: unknown }> {
  return await pageCall(site, view, async (about: string) => {
    const orivon = (window as unknown as { orivon: { use: (codes: string[]) => Promise<Array<Record<string, (address: string) => Promise<unknown>> | null>> } }).orivon
    const started = Date.now()
    const [handle] = await orivon.use(['WEB3_SCORE_0_1'])
    const answer = await handle?.['websiteScore']?.(about)
    return { started, settled: Date.now(), answer }
  }, address)
}

it('[app:use-wait-chip] a slow answer from the Web3 Score provider shows the chip after half a second and hides it on the answer; a quick one never shows it', async () => {
  let slow = true
  const asked: string[] = []
  const provider = await startServer((req, res) => {
    asked.push(req.url ?? '')
    const answer = (): void => {
      if (req.url === '/score/provider.json') res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ standard: 'orivon-web3-score/1', name: 'E2E provider', bucketHexChars: 2 }))
      else res.writeHead(404).end()
    }
    if (slow && (req.url ?? '').startsWith('/score/website/')) setTimeout(answer, PROVIDER_DELAY_MS)
    else answer()
  })
  servers.push(provider)
  const address = `${provider.origin}/score`
  const gateway = await startNamedGateway(PAGES)
  servers.push(gateway)
  const { app, chrome } = await launchShell({
    env: ipfsGatewayEnv(gateway),
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': address } }))
    }
  })
  try {
    const site = await startAppServer()
    servers.push(site)
    await registerBareSite(app, site.origin, 'use-status-chip')
    const view = await visit(app, chrome, `${site.origin}/`)

    // The chip is a polite live region from the start, and nothing shows before there is something to say.
    const region = await chrome.evaluate(() => {
      const el = document.getElementById('integration-chip')
      return { role: el?.getAttribute('role'), live: el?.getAttribute('aria-live') }
    })
    expect(region).toEqual({ role: 'status', live: 'polite' })
    expect((await chipNow(chrome)).shown).toBe(false)

    // The first ask is the question; Allow on this site is remembered, so the timed calls below ask nothing.
    const allowed = askUseTracked(site, view, ['WEB3_SCORE_0_1'])
    await waitQuestion(app)
    await answerQuestion(app, 'Allow on this site')
    expect(await allowed.outcome).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })
    await recordChip(chrome)

    const slowCall = askScore(site, view, `ipfs://${gateway.roots['first']!}`)
    expect(await chipShows(chrome, SCORE_WORDS)).toBe(true)

    // The chip sits before the level mark in the pill, so the spinner is on the mark's left.
    const edges = await chipAndMarkEdges(chrome)
    expect(edges.width, 'a window wide enough to hold the chip and the mark').toBeGreaterThan(540)
    expect(edges.chipRight, 'the chip shows').not.toBeNull()
    expect(edges.markLeft, 'the level mark shows beside the chip').not.toBeNull()
    expect(edges.chipRight as number, 'the chip ends at or before the mark begins').toBeLessThanOrEqual(edges.markLeft as number)

    // A click on the chip opens the site info popup on its Uses page, where the page's ask for the standard is listed.
    await chrome.click('#integration-chip button')
    expect(await waitFor(async () => app.windows().some((w) => w.url().includes('/site-info/') && !w.isClosed())), 'the site info popup opened').toBe(true)
    const popup = app.windows().find((w) => w.url().includes('/site-info/') && !w.isClosed()) as Page
    await popup.waitForSelector('#uses-list .use-row')
    expect((await readUses(popup)).map((row) => row.code)).toContain('WEB3_SCORE_0_1')
    await closeSiteInfo(app, popup)
    const slowDone = await slowCall
    expect(slowDone.answer).toMatchObject({ level: null })
    expect(await chipGone(chrome)).toBe(true)
    const slowLog = await chipLog(chrome)
    expect(slowLog.map((change) => change.shown)).toEqual([true, false])
    expect(slowLog[0]?.text).toBe(SCORE_WORDS)
    expect((slowLog[0]?.at ?? 0) - slowDone.started, 'the chip waited half a second before it showed').toBeGreaterThanOrEqual(SHOW_AFTER_MS)
    expect((slowLog[1]?.at ?? Infinity) - slowDone.settled, 'it went when the answer came').toBeLessThan(HIDES_WITHIN_MS)
    expect(slowDone.settled - slowDone.started, 'the provider held the answer').toBeGreaterThanOrEqual(PROVIDER_DELAY_MS)

    // A quick answer is over before the chip would show: nothing appears, not even for a frame.
    slow = false
    const quick = await askScore(site, view, `ipfs://${gateway.roots['second']!}`)
    expect(quick.settled - quick.started).toBeLessThan(SHOW_AFTER_MS)
    await delay(SHOW_AFTER_MS + 300)
    expect((await chipLog(chrome)).length, `the chip changed for a quick call (provider asked: ${asked.join(', ')})`).toBe(2)
    expect((await chipNow(chrome)).shown).toBe(false)
  } finally {
    await app.close().catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:use-wait-chip-name] a name whose resolver answers slowly shows the chip on the tab loading it and on no other, and the page loading ends it', async () => {
  const gateway = await startNamedGateway({ slow: { 'index.html': '<!doctype html><meta charset="utf-8"><title>slow name fixture</title><body>slow name</body>' } })
  servers.push(gateway)
  const plain = await startServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><meta charset="utf-8"><title>plain fixture</title><body>plain</body>')
  })
  servers.push(plain)
  const files = await withDeclaredTree(fixturensResolverFiles({
    appId: `orivon.${RESOLVER_FOLDER}`,
    names: { [SLOW_NAME]: { ownerDefault: { type: 'ipfs', value: `ipfs://${gateway.roots['slow']!}` } } },
    delayMs: NAME_DELAY_MS
  })) as Record<string, string>
  const listing = writeListing([], [await listFixtureSite(RESOLVER_SITE, [RESOLVER_FOLDER], files, RESOLVER_OWNER, RESOLVER_FOLDER)], undefined, true)
  const { app, chrome } = await launchShell({ env: { ...listing.env, ...ipfsGatewayEnv(gateway) } })
  try {
    await visit(app, chrome, `${plain.origin}/`)
    await recordChip(chrome)

    // A second tab starts the load. Its chip shows after half a second; the first tab, in front again, shows none.
    await chrome.click('#new-tab')
    await clickAddressBarRetrying(chrome, `https://${SLOW_NAME}/`)
    const [first, second] = (await tabIds(chrome)) as string[]
    expect(await chipShows(chrome, NAME_WORDS)).toBe(true)
    await chrome.click(`.tab[data-id="${first}"]`)
    expect(await chipGone(chrome), 'another tab of the window').toBe(true)
    await chrome.click(`.tab[data-id="${second}"]`)
    expect(await chipShows(chrome, NAME_WORDS), 'the tab that is loading, in front again').toBe(true)

    // The page loads: the chip is gone by then.
    const loaded = await waitForTab(chrome, { title: 'slow name fixture' }, NAME_DELAY_MS + 10_000)
    expect(loaded.ok, JSON.stringify(loaded.info)).toBe(true)
    expect(await chipGone(chrome)).toBe(true)
    expect((await chipLog(chrome)).map((change) => change.shown)).toEqual([true, false, true, false])
  } finally {
    await app.close().catch(() => {})
    listing.dispose()
  }
}, QA_TEST_TIMEOUT_MS * 2)

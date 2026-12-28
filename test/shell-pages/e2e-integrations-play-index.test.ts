// The index of Settings > Integrations, headed "Play with Ownership": the shelf of built-in packages (a card for IPFS with Open GUI and Info, one for a
// package with no page of its own with Info alone), "See all packages", the integration types as tiles that preview the packages providing each type,
// and the search box that lists integrations as the person types and opens one with Enter. Keyboard order: the search, the shelf's cards, the tiles.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-integrations-play-index.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { CODE, describeBuiltIns, entryPath, indexRow, installedRow, MINE, NODES, openIntegrations, seedInstalled } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { activeTabInfo, tabIds, waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const card = (page: Page, name: string) => page.locator(`.pwo-cap[data-package="${name}"]`)

/**
 * What makes Settings' scrolling area scroll sideways: nothing is meant to but the shelf, which clips its own cards. An element that reaches past the
 * area's right edge with no clipping ancestor under it is named by its tag and classes, so a failure says what to look at.
 */
const sidewaysOverflow = async (page: Page): Promise<string[]> => await page.evaluate(() => {
  const area = document.querySelector('.content')
  if (area === null) return ['no .content']
  const edge = area.getBoundingClientRect().right
  const clipped = (element: Element): boolean => {
    for (let at = element.parentElement; at !== null && at !== area; at = at.parentElement) if (getComputedStyle(at).overflowX !== 'visible') return true
    return false
  }
  const reaching = [...area.querySelectorAll('*')].filter((element) => element.getBoundingClientRect().right > edge + 1 && !clipped(element))
  const named = reaching.map((element) => `${element.tagName.toLowerCase()}.${element.className}`)
  return area.scrollWidth <= area.clientWidth ? [] : [`scrollWidth ${String(area.scrollWidth)} over ${String(area.clientWidth)}`, ...named.slice(0, 6)]
})

/** Two animation frames: the shelf's own scroll handler has run, so the arrows say what the shelf can do now. */
const afterFrames = async (page: Page): Promise<void> => {
  await page.evaluate(async () => { await new Promise<void>((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve() }) }) }) })
}

/** What the keyboard is on, in the words of the index: the search, the shelf, a card's link, an arrow, See all, the store link, or a tile. */
const focusedPart = async (page: Page): Promise<string> => await page.evaluate(() => {
  const element = document.activeElement
  if (!(element instanceof HTMLElement)) return 'none'
  if (element.matches('.pwo-input')) return 'search'
  if (element.matches('.pwo-shelf')) return 'shelf'
  if (element.matches('.pwo-arr')) return element.classList.contains('l') ? 'arrow-left' : 'arrow-right'
  if (element.closest('.pwo-cap') !== null) return 'card'
  if (element.matches('.pwo-store')) return 'store'
  if (element.closest('.pwo-seeall') !== null) return 'all'
  if (element.matches('a.index-row')) return 'tile'
  return `${element.tagName.toLowerCase()}.${element.className}`
})

it('is headed "Play with Ownership", with a card for IPFS that has Open GUI and Info and a card with Info alone, See all packages and the types as tiles', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome)
    expect(await page.locator('.integrations-head h2').textContent()).toBe('Play with Ownership')
    expect(await page.locator('.integrations-head .intro').textContent()).toBe('What your browser uses for each job. Sites ask for these; you choose who answers.')
    expect(await page.getByRole('button', { name: 'Add from a site…' }).isVisible()).toBe(true)
    // The condensed face is bundled and loads from the page's own files (its Content Security Policy allows no other source).
    const loaded = await page.evaluate(async () => (await document.fonts.load('700 40px "Barlow Semi Condensed"')).map((face) => face.status))
    expect(loaded.length).toBeGreaterThan(0)
    expect(loaded.every((status) => status === 'loaded')).toBe(true)

    const ipfs = card(page, 'orivon.ipfs')
    await ipfs.waitFor()
    expect(await ipfs.locator('.pwo-cname').textContent()).toBe('IPFS')
    const play = ipfs.getByRole('link', { name: 'Open GUI of IPFS' })
    expect(await play.getAttribute('href')).toBe('orivon://integrations/GUI/orivon.ipfs')
    expect(await play.textContent()).toBe('Open GUI')
    const info = ipfs.getByRole('link', { name: 'Info about IPFS' })
    expect(await info.getAttribute('href')).toBe('/integrations/package/orivon.ipfs')
    // IPFS is the card of the packet the build carries, so it says where it is offered from, as every installed package does, and its name is its site's own, so the mark is read out beside it; the built-in cards of the table say "Built in".
    expect(await ipfs.locator('.pwo-orig').evaluate((origin) => origin.firstChild?.textContent)).toBe('From ipfs.orivon.eth')
    expect(await ipfs.locator('.pwo-orig .pwo-verified .visually-hidden').textContent()).toBe('Verified name')
    expect(await ipfs.locator('.pwo-pair').count()).toBeGreaterThan(0)

    // A package whose integration is a dashboard (the ENS resolver's record page) offers its page beside Info, as IPFS does; one with no page of its own offers Info and nothing to open.
    const ens = card(page, 'orivon.ens')
    expect(await ens.getByRole('link', { name: 'Info about ENS' }).getAttribute('href')).toBe('/integrations/package/orivon.ens')
    expect(await ens.getByRole('link', { name: 'Open GUI of ENS' }).getAttribute('href')).toBe('orivon://integrations/GUI/orivon.ens')
    const nodes = card(page, 'orivon.nodes')
    await nodes.waitFor()
    expect(await nodes.getByRole('link', { name: /^Info about / }).count()).toBe(1)
    expect(await nodes.locator('.pwo-play').count()).toBe(0)
    expect(await page.locator('.pwo-cap .pwo-play').count()).toBeLessThan(await page.locator('.pwo-cap').count())

    const all = page.getByRole('link', { name: 'See all packages' })
    expect(await all.getAttribute('href')).toBe('/integrations/packages')

    // The types are tiles, Health the last and the wide one; the shelf and the tiles are the only things that hold the column.
    expect(await page.locator('.pwo-types h2').textContent()).toBe('Integration types')
    expect(await page.locator('ul.index-list').count()).toBe(2)
    expect(await page.locator('ul.index-list.pwo-wide a.index-row .index-label').allTextContents()).toEqual(['Health'])
    expect(await sidewaysOverflow(page)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('ends the shelf with "Find more in Orivon Store", which opens the store in a tab of its own and leaves the index where it is', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome)
    await card(page, 'orivon.ipfs').waitFor()
    const store = page.getByRole('link', { name: 'Find more in Orivon Store' })
    expect(await store.count()).toBe(1)
    expect(await store.getAttribute('href')).toBe('ipfs://store.orivon.eth')
    expect(await page.locator('.pwo-seeall a').allTextContents()).toEqual(['See all packages', 'Find more in Orivon Store'])
    const indexAddress = page.url()
    const before = (await tabIds(chrome)).length
    await store.click()
    expect(await waitFor(async () => (await tabIds(chrome)).length === before + 1)).toBe(true)
    // The tab is on the store's own name, written as the address bar writes any name under a top-level domain (src/protocols/README.md section Adding a protocol,
    // the descriptor): `ipfs://<name>/` once its records were found on IPFS, its own `https` URL when the source that loaded it names no scheme, and the bare name
    // while nothing was found or is known, which is what a name that does not resolve here keeps. Never a gateway, and never another host.
    let shown: unknown
    expect(await waitFor(async () => { shown = (await activeTabInfo(chrome)).address; return /^((ipfs|https):\/\/store\.orivon\.eth\/|store\.orivon\.eth)$/.test(String(shown)) }), String(shown)).toBe(true)
    expect(page.url()).toBe(indexAddress)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('keeps what a card holds inside the shelf: a verified package at its end, whose hidden label is absolutely placed, does not make the page scroll sideways', async () => {
  const { app, chrome } = await launchShell({ seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE)]) } })
  try {
    const page = await openIntegrations(app, chrome)
    // The packets the build carries read verified too: the card is the one the installed site offers, named by its host.
    const verified = card(page, 'example.site').filter({ has: page.locator('.pwo-verified') })
    await verified.waitFor()
    expect(await verified.locator('.pwo-orig').textContent()).toContain('site.example')
    expect(await verified.locator('.pwo-verified .visually-hidden').textContent()).toBe('Verified name')
    expect(await sidewaysOverflow(page)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('shows the marks of the packages that provide the network nodes on its tile, as many as there is room for, and lists the rest under "+N", IPFS among the ones it names', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome)
    await card(page, 'orivon.ipfs').waitFor()
    const tile = indexRow(page, 'Nodes')
    await tile.locator('.pwo-cm').first().waitFor()
    const chips = await tile.locator('.pwo-chp').evaluateAll((nodes) => nodes.map((node) => {
      const mark = node.querySelector('.pwo-cm')
      return {
        more: mark?.classList.contains('more') === true,
        title: mark?.getAttribute('title') ?? '',
        label: mark?.getAttribute('aria-label') ?? '',
        text: mark?.textContent ?? '',
        word: node.querySelector('.pwo-cn')?.textContent ?? '',
        src: mark?.querySelector('img.service-mark')?.getAttribute('src') ?? null
      }
    }))
    const shown = chips.filter((chip) => !chip.more)
    const more = chips.find((chip) => chip.more)
    // At most five packages are shown as chips; the rest are one "+N" whose title names them. The packages ahead of IPFS in the shelf's order take the room, so IPFS is named there.
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.length).toBeLessThanOrEqual(5)
    expect(more).toBeDefined()
    expect(more?.text).toMatch(/^\+\d+$/)
    expect(more?.word).toBe('more')
    expect(more?.label).toBe(more?.title)
    const left = /^(\d+) more: (.+)$/.exec(more?.title ?? '')
    expect(left, more?.title).not.toBeNull()
    const named = (left?.[2] ?? '').split(', ')
    expect(named).toHaveLength(Number(left?.[1]))
    expect(more?.text).toBe(`+${String(named.length)}`)
    expect([...shown.map((chip) => chip.title), ...named]).toContain('IPFS')

    // A chip says its package's name in short, and draws the mark its package's own card draws.
    const cardMarks = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.pwo-cap')].map((each) => [each.querySelector('.pwo-cname')?.textContent ?? '', each.querySelector('img.pwo-mark')?.getAttribute('src') ?? null])))
    for (const chip of shown) {
      expect(chip.label).toBe(chip.title)
      expect(chip.word, chip.title).not.toBe('')
      expect(chip.title.toLowerCase().endsWith(chip.word.toLowerCase()), chip.title).toBe(true)
      if (chip.src !== null) expect(chip.src, chip.title).toBe(cardMarks[chip.title])
    }
    const marked = tile.locator('.pwo-cm:not(.more) img.service-mark').first()
    expect(await marked.count()).toBe(1)
    expect(await waitFor(async () => await marked.evaluate((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('lists integrations as a name is typed, moves through them with the arrow keys, opens one with Enter and closes the list with Escape', async () => {
  const { app, chrome } = await launchShell()
  try {
    await describeBuiltIns(app, NODES)
    const page = await openIntegrations(app, chrome)
    await card(page, 'orivon.ipfs').waitFor()
    const box = page.getByRole('combobox', { name: 'Search integrations' })
    expect(await box.getAttribute('aria-expanded')).toBe('false')

    await box.fill('alpha')
    const options = page.getByRole('option')
    expect(await waitFor(async () => (await options.count()) === 1)).toBe(true)
    expect(await box.getAttribute('aria-expanded')).toBe('true')
    expect(await options.first().locator('.pwo-rn').textContent()).toBe('Alpha feed')
    expect(await options.first().locator('.pwo-rm').textContent()).toContain('Nodes')

    // Escape closes the list and leaves the page where it is; a second one is the page's.
    await box.press('Escape')
    expect(await box.getAttribute('aria-expanded')).toBe('false')
    expect(await page.locator('.pwo-res').isHidden()).toBe(true)
    expect(page.url()).toMatch(/orivon:\/\/settings\/integrations\/?$/)

    // Typing again lists it again; the arrow key makes the first result the active one, which the box names.
    await box.fill('feed')
    expect(await waitFor(async () => (await options.count()) >= 3)).toBe(true)
    await box.press('ArrowDown')
    const active = await box.getAttribute('aria-activedescendant')
    expect(active).toBe('pwo-result-0')
    expect(await page.locator(`#${active ?? ''}`).getAttribute('aria-selected')).toBe('true')
    await box.press('ArrowDown')
    expect(await box.getAttribute('aria-activedescendant')).toBe('pwo-result-1')
    await box.press('ArrowUp')
    await box.press('ArrowUp')
    // Up from the first goes round to the last.
    expect(await box.getAttribute('aria-activedescendant')).toBe(`pwo-result-${String((await options.count()) - 1)}`)

    await box.fill('alpha')
    expect(await waitFor(async () => (await options.count()) === 1)).toBe(true)
    await box.press('Enter')
    expect(await waitFor(() => page.url().endsWith(`/integrations${entryPath('builtin:alpha-feed')}`))).toBe(true)
    await page.locator('.integrations-body .back-link').waitFor()
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('lists at most eight results and counts the rest, and says so when nothing matches', async () => {
  const { app, chrome } = await launchShell()
  try {
    await describeBuiltIns(app, NODES)
    const page = await openIntegrations(app, chrome)
    await card(page, 'orivon.ipfs').waitFor()
    const box = page.getByRole('combobox', { name: 'Search integrations' })
    // "nodes" is a type's label: every network node answers it.
    await box.fill('nodes')
    const options = page.getByRole('option')
    expect(await waitFor(async () => (await options.count()) === 8)).toBe(true)
    expect(await page.locator('.pwo-rmore').textContent()).toMatch(/^\d+ more integrations? match(es)?$/)
    await box.fill('zzzz no such integration')
    expect(await waitFor(async () => await page.locator('.pwo-none').isVisible())).toBe(true)
    expect(await options.count()).toBe(0)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('is reached by Tab in order: the search, the shelf and its cards, See all packages, the store link, then the tiles; an arrow that cannot move is out of the tab order', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome)
    await card(page, 'orivon.ipfs').waitFor()
    await afterFrames(page)
    const arrow = async (side: 'l' | 'r'): Promise<{ hidden: boolean, tabIndex: number }> =>
      await page.locator(`.pwo-arr.${side}`).evaluate((button: HTMLButtonElement) => ({ hidden: button.hidden === true, tabIndex: button.tabIndex }))
    expect(await arrow('l')).toEqual({ hidden: true, tabIndex: -1 })
    expect(await arrow('r')).toEqual({ hidden: false, tabIndex: 0 })

    await page.locator('.pwo-input').focus()
    const seen: string[] = ['search']
    for (let presses = 0; presses < 400 && seen[seen.length - 1] !== 'tile'; presses++) {
      await page.keyboard.press('Tab')
      await afterFrames(page)
      const part = await focusedPart(page)
      if (seen[seen.length - 1] !== part) seen.push(part)
    }
    // The right arrow is only in the way while the shelf has room to move: at the last card it is gone.
    expect(seen.filter((part) => part !== 'arrow-right').join(',')).toBe('search,shelf,card,all,store,tile')
    expect(seen).not.toContain('arrow-left')
    expect(await page.evaluate(() => document.activeElement?.querySelector('.index-label')?.textContent)).toBe('Nodes')

    // The shelf has scrolled by the keyboard: the way back is offered, the way on is not.
    expect(await waitFor(async () => (await arrow('l')).hidden === false)).toBe(true)
    expect(await arrow('l')).toEqual({ hidden: false, tabIndex: 0 })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('scrolls the shelf by its arrows, and keeps the arrows that cannot move out of sight', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome)
    await card(page, 'orivon.ipfs').waitFor()
    await afterFrames(page)
    const left = page.locator('.pwo-arr.l')
    const right = page.locator('.pwo-arr.r')
    const at = async (): Promise<number> => await page.locator('.pwo-shelf').evaluate((row) => row.scrollLeft)
    expect(await left.isHidden()).toBe(true)
    await right.click()
    expect(await waitFor(async () => await at() > 0)).toBe(true)
    expect(await waitFor(async () => await left.isVisible())).toBe(true)
    // At the end of the shelf the way on is gone, and the progress thumb still says where the shelf is.
    await page.locator('.pwo-shelf').evaluate((row) => { row.scrollTo({ left: row.scrollWidth, behavior: 'instant' }) })
    expect(await waitFor(async () => await right.isHidden())).toBe(true)
    expect(await page.locator('.pwo-thumb').evaluate((thumb) => thumb.parentElement?.hidden)).toBe(false)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

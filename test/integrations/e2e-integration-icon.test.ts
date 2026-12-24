// The icon a site gives an integration, in the real shell: the question that adds one engine draws a picture the browser vetted and
// the Integrations page draws it beside the installed row, while a picture with a script in it, a copy of one of the browser's own
// marks, a picture beside the name of a built-in, a changed copy of a mark beside a name that only looks like a built-in's, a picture
// that nests its own shapes into billions, the name of the service a built-in's mark stands for with a trade mark sign or a second word joined to it and no picture at all
// are each left out of the question and drawn as the letter tile on the page. The site is the fixture of test/apps/integrations/icon-site/, whose names are made from a built-in row this
// spec describes to the browser and the mark that row names; the install is the real one driven through the test hook, and the question is read in the panel.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-icon.test.ts
import { readFileSync } from 'node:fs'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { INTEGRATION_LIMITS } from '../../src/contracts/index.js'
import { vetIcon } from '../../src/main/integrations/icon-vetting.js'
import { BUILTIN_MARK_FILES } from '../../src/main/integrations/builtins/mark-digests.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { builtIn, describeBuiltIns, openIntegrations } from '../support/integrations-page-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { iconSiteFiles, iconSiteNames } from '../apps/integrations/icon-site/site.mjs'
import { outcome } from './install-seam-support.js'

const SITE = 'iconsite.eth'
const ORIGIN = `https://${SITE}`
/** A built-in row the browser is told of, with the id of a mark it names: the names an installed integration may not carry beside an icon of its own. */
const BUILT_IN = { ...builtIn('Quartz feed', 'network-node', 'BTC_PRICE_0_1'), icon: 'quartzmark' }
const ICON_SITE_NAMES = iconSiteNames({ builtInName: BUILT_IN.name, markWord: BUILT_IN.icon })
/** One of the SVG marks the build bundles, as the browser lists them (`BUILTIN_MARK_FILES`). */
const BUNDLED_SVG = Object.keys(BUILTIN_MARK_FILES).find((file) => file.endsWith('.svg'))
const IDS = ['good', 'scripted', 'copied', 'named', 'plain', 'lookalike', 'fanout', 'marked', 'joined'] as const
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 2 + 240_000
const PNG_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function startInstall (app: ElectronApplication, only: string): Promise<void> {
  await app.evaluate((_, [url, ids]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string, ids?: string[]) => void } }).__orivonDevIntegrationInstall.install(url as string, [ids as string])
  }, [`${ORIGIN}/`, only] as const)
}

interface Drawn { readonly tag: string, readonly src: string, readonly decoded: boolean }

/** What the question drew beside its title: nothing, or an image and whether the browser decoded it. */
async function iconOfQuestion (panel: Page): Promise<Drawn | undefined> {
  return await panel.evaluate(() => {
    const img = document.querySelector('.q .q-icon')
    return img instanceof HTMLImageElement ? { tag: 'img', src: img.src, decoded: img.complete && img.naturalWidth > 0 } : undefined
  })
}

/** What the row named `name` draws as its tile: an image, or the letter tile. */
async function tileOfRow (page: Page, name: string): Promise<Drawn | undefined> {
  const row = page.locator('.irow', { has: page.locator('.row-name', { hasText: new RegExp(`^\\s*${name}\\s*$`) }) })
  if (await row.count() !== 1) return undefined
  return await row.locator('.row-tile').first().evaluate((tile) => ({ tag: tile.tagName.toLowerCase(), src: tile instanceof HTMLImageElement ? tile.src : '', decoded: tile instanceof HTMLImageElement && tile.complete && tile.naturalWidth > 0 }))
}

it('[app:integration-own-icon-vetted] a site\'s icon is drawn beside its integration when the browser vets it, and every other icon is the letter tile', async () => {
  await runPhase('integration-icon', async (check) => {
    expect(BUNDLED_SVG, 'the build bundles an SVG mark').toBeDefined()
    const builtInMark = readFileSync(new URL(`../../src/renderer/assets/integrations/${BUNDLED_SVG ?? ''}`, import.meta.url), 'utf8')
    check('the bundled mark is a picture the browser would otherwise draw, so only its being the browser\'s own keeps it out', vetIcon(new TextEncoder().encode(builtInMark), INTEGRATION_LIMITS.iconBytes).ok)
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ site: await withDeclaredTree(iconSiteFiles({ builtInMark, names: ICON_SITE_NAMES })) }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'site' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      await describeBuiltIns(app, [BUILT_IN])
      const userData = profileOf(app)

      const asked: Record<string, { title: string, icon: Drawn | undefined }> = {}
      for (const [index, id] of IDS.entries()) {
        await startInstall(app, id)
        const panel = await waitQuestion(app, 90_000)
        await panel.waitForSelector('.q:not(.arming)')
        asked[id] = { title: (await readQuestion(panel)).title, icon: await iconOfQuestion(panel) }
        await answerQuestion(app, 'Add to browser')
        const added = await outcome(app, index + 1)
        check(`${id} is added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 1)
      }
      check(`the question about the engine with a good picture is about that engine (${asked['good']?.title})`, asked['good']?.title === `Add ${ICON_SITE_NAMES.good} to your browser?`)
      check(`and draws the picture, as a data URL the panel decoded (${JSON.stringify(asked['good']?.icon?.src.slice(0, 40))})`, asked['good']?.icon !== undefined && PNG_URL.test(asked['good'].icon.src) && asked['good'].icon.decoded)
      for (const id of IDS.filter((each) => each !== 'good')) check(`the question about ${id} draws no picture`, asked[id]?.icon === undefined)
      check('every engine is in the registry', IDS.every((id) => readInstalledEntries(userData).some((entry) => entry.id === `${ORIGIN}#${id}`)))

      const chrome = findChrome(app)
      const page = await openIntegrations(app, chrome, '/type/search')
      await page.waitForSelector('.irow .row-name')
      check('the page lists every engine', await waitFor(async () => (await Promise.all(IDS.map(async (id) => await tileOfRow(page, ICON_SITE_NAMES[id])))).every((tile) => tile !== undefined), 15_000))
      const good = await tileOfRow(page, ICON_SITE_NAMES.good)
      check(`the page draws the good picture beside its engine (${JSON.stringify({ tag: good?.tag, src: good?.src.slice(0, 40), decoded: good?.decoded })})`, good?.tag === 'img' && PNG_URL.test(good.src) && good.decoded)
      for (const id of IDS.filter((each) => each !== 'good')) {
        const tile = await tileOfRow(page, ICON_SITE_NAMES[id])
        check(`${id} is the letter tile (${JSON.stringify(tile)})`, tile?.tag === 'div' && tile.src === '')
      }
      const sources = await page.locator('img').evaluateAll((all) => all.map((img) => (img as HTMLImageElement).getAttribute('src') ?? ''))
      check(`no picture the page draws is an address of the site or of the web (${sources.length})`, sources.every((src) => !/^https?:/i.test(src) && !src.includes(SITE)))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

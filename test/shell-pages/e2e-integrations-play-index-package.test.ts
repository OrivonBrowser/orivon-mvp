// A package a site offers, on the index of Settings > Integrations: one card on the shelf with its two members as pairs and where it comes from, no Open GUI,
// its picture asked for only when the card comes into view (the list the page reads carries none), its chips on the tiles of the types it holds (the letter
// tile, since its integrations name no mark), and the search finding its integrations by the package's title. The site is the fixture of
// test/apps/integrations/fixture-protocol/, with a search engine, a `package` block and a picture laid over its manifest.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-integrations-play-index-package.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { pngOf } from '../apps/integrations/icon-site/site.mjs'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { indexRow, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { outcome, startInstall } from '../integrations/install-seam-support.js'
import { ORIGIN_A, SITE_A } from '../integrations/protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS * 2 + 240_000
const PACKAGE_NAME = 'com.example.fixture.shelf'
const PICTURE = 'picture.png'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Listed { readonly ok: true, readonly packages: ReadonlyArray<{ readonly name: string, readonly hasPicture?: true, readonly picture?: string }> }
interface Picture { readonly ok: boolean, readonly picture?: string }

/** The fixture site that offers a protocol and a search engine, named `PACKAGE_NAME`, described by a `package` block and showing a picture. */
function offeringTwo (): Record<string, string | Uint8Array> {
  const files = fixtureProtocolSiteFiles({ appId: PACKAGE_NAME, protocolId: 'shelf', protocolName: 'Shelf protocol', scheme: 'fixshelf' })
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { assets: string[], integrations: unknown[] }
  const search = { type: 'search', id: 'finder', name: 'Shelf finder', url: 'https://finder.example/?q=%s' }
  return {
    ...files,
    [PICTURE]: pngOf(64, [200, 40, 120]),
    '.well-known/orivon.json': JSON.stringify({
      ...manifest,
      name: 'Shelf',
      assets: [...manifest.assets, PICTURE],
      package: { summary: 'Two things on one shelf', description: 'A protocol and a search engine.', picture: PICTURE },
      integrations: [...manifest.integrations, search]
    })
  }
}

const request = async (page: Page, command: object): Promise<unknown> =>
  await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)

it('draws the package a site offers as one card with its members, loads its picture when the card is in view, previews it on the tiles of its types and finds its integrations by the package title', async () => {
  await runPhase('play-index-package', async (check) => {
    const rig = await startRig({ a: await withDeclaredTree(offeringTwo()) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE_A]: 'a' }, owners: ownedByPublisher(SITE_A) })
      const running = app
      await stubNativeDialogs(running)
      await startInstall(running, ORIGIN_A)
      await waitQuestion(running, 90_000)
      await answerQuestion(running, 'Add to browser')
      const added = await outcome(running, 1)
      check(`the site is added with both of its integrations (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 2)

      const page = await openIntegrations(running, findChrome(running), '/')
      const listed = await request(page, { type: 'packages', pictures: false }) as Listed
      const own = listed.packages.find((each) => each.name === PACKAGE_NAME)
      check(`the list asked without pictures says the package has one and carries none (${JSON.stringify(own)})`, own?.hasPicture === true && own.picture === undefined)
      const asked = await request(page, { type: 'packagePicture', name: PACKAGE_NAME }) as Picture
      check('the picture is asked for by the package\'s name and comes back as an image the page can draw', asked.ok && /^data:image\/png;base64,/.test(asked.picture ?? ''))
      // A package the build holds that names no picture, read from the list the page was given: the list must hold one, or the check below would prove nothing.
      const bare = listed.packages.find((each) => each.name !== PACKAGE_NAME && each.hasPicture !== true)
      check(`the list holds a package that names no picture besides the one the site offers (${JSON.stringify(listed.packages.map((each) => each.name))})`, bare !== undefined)
      const none = await request(page, { type: 'packagePicture', name: bare?.name ?? '' }) as Picture
      check('a package with no picture answers ok and no picture', none.ok && none.picture === undefined)

      const card = page.locator(`.pwo-cap[data-package="${PACKAGE_NAME}"]`)
      await card.waitFor()
      check(`the card names the package by its manifest (${await card.locator('.pwo-cname').textContent() ?? ''})`, (await card.locator('.pwo-cname').textContent()) === 'Shelf')
      check('the card counts its two integrations', (await card.locator('.pwo-tag').textContent()) === '2 integrations')
      check('the card draws one pair for each kind of member, a protocol and a search engine', (await card.locator('.pwo-pair').count()) === 2)
      check('the card says where the package comes from, by the site', (await card.locator('.pwo-orig').textContent())?.startsWith(`From ${SITE_A}`) === true)
      check('no Open GUI: the package has no page of its own', (await card.locator('.pwo-play').count()) === 0)
      check('the card wears no Web3 mark while an integration of it is not at Level 4 (Web? while none is judged): the slot beside its name is there and hidden', (await card.locator('.pwo-cn1 .pwo-wm .web3-mark').count()) === 0 && (await card.locator('.pwo-cn1 .pwo-wm').evaluate((slot: HTMLElement) => slot.hidden)) === true)
      check('Info is a link to the package\'s own address', (await card.getByRole('link', { name: 'Info about Shelf' }).getAttribute('href')) === `/integrations/package/${PACKAGE_NAME}`)

      await card.scrollIntoViewIfNeeded()
      const picture = card.locator('img.pwo-picture')
      check('the picture arrives once the card is in view', await waitFor(async () => await picture.count() === 1 && await picture.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)))

      check('the card draws the letter tile of its name for the mark its integrations do not name', (await card.locator('.pwo-mk .pwo-mark.letter-tile').textContent()) === 'S' && (await card.locator('.pwo-mk img').count()) === 0)

      // A tile shows the first five packages that provide its type, the browser's own first; an added package is among the rest the "+N" chip names in its title.
      const namedOn = async (label: string): Promise<boolean> => {
        const tile = indexRow(page, label)
        await tile.locator('.pwo-chp').first().waitFor()
        const rest = await tile.locator('.pwo-cm.more').first().getAttribute('title', { timeout: 1_000 }).catch(() => null)
        return await tile.locator('.pwo-cm[title="Shelf"]').count() === 1 || rest?.split(': ')[1]?.split(', ').includes('Shelf') === true
      }
      check('the tile of the protocols names the package among its providers', await namedOn('Protocols'))
      check('so does the tile of the search engines', await namedOn('Search'))
      check('a tile of a type the package holds no member of does not', !(await namedOn('Dashboard')))

      const box = page.getByRole('combobox', { name: 'Search integrations' })
      await box.fill('shelf')
      const options = page.getByRole('option')
      check('the package\'s title finds both of its integrations', await waitFor(async () => (await options.allTextContents()).filter((text) => /Shelf (finder|protocol)/.test(text)).length === 2))
      const names = await page.locator('.pwo-ri .pwo-rn').allTextContents()
      check(`the results are the integrations, each with its type and package (${names.join(', ')})`, names.includes('Shelf finder') && names.includes('Shelf protocol'))
      check('a result names its package on its second line', (await page.locator('.pwo-ri .pwo-rm').allTextContents()).every((meta) => meta.includes('Shelf')))
      await box.press('Enter')
      check('Enter opens the first result\'s own page', await waitFor(() => page.url().includes('/integrations/entry/')))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

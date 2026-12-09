// What the specs of the package page share: the fixture sites that offer a package (one with a page of its own, one without, two that only a catalogue lists), the catalogue that lists them, how the package page is
// opened and found, and where main drew the page of an installed package, read from the window itself.
import type { ElectronApplication, Page } from 'playwright'
import type { Integration } from '../../src/contracts/index.js'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { pngOf } from '../apps/integrations/icon-site/site.mjs'
import { feedCid, feedText } from '../integrations/catalogue-support.js'
import { outcome, startInstall } from '../integrations/install-seam-support.js'
import { keepCatalogueFeed } from '../integrations/seed-support.js'
import { startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { installedRow, seedInstalled } from './integrations-page-support.js'
import { answerQuestion, waitQuestion } from './question-support.js'
import { waitFor } from './smoke-helpers.mjs'

export const SITE_GUI = 'pkgguia.eth'
export const SITE_PLAIN = 'pkgguib.eth'
export const SITE_LISTED = 'pkgguic.eth'
export const SITE_CLAIMED = 'pkgguid.eth'
export const ORIGIN_GUI = `https://${SITE_GUI}`
export const ORIGIN_PLAIN = `https://${SITE_PLAIN}`
export const ORIGIN_LISTED = `https://${SITE_LISTED}`
export const ORIGIN_CLAIMED = `https://${SITE_CLAIMED}`

/** The package whose site pins a page of its own. */
export const PKG_GUI = 'com.example.withpage'
/** The package whose site pins none. */
export const PKG_PLAIN = 'com.example.nopage'
/** A package only the catalogue lists, whose site calls it the same. */
export const PKG_LISTED = 'com.example.listed'
/** A name the catalogue gives a site that calls its package `PKG_ACTUAL`. */
export const PKG_CLAIMED = 'com.example.claimed'
export const PKG_ACTUAL = 'com.example.actual'

export const PAGE_FILE = 'gui.html'
export const PAGE_HEADING = 'The page of the package'
export const PAGE_URL = `${ORIGIN_GUI}/${PAGE_FILE}`
export const PACKAGE_NAMES = { [SITE_GUI]: 'gui', [SITE_PLAIN]: 'plain', [SITE_LISTED]: 'listed', [SITE_CLAIMED]: 'claimed' }
export const NO_GUI_WORDS = 'This package has no GUI'
export const MISSING_WORDS = 'This package exists but is not installed yet on your browser'
export const NONE_LISTED_WORDS = 'No package of this name is installed or listed in your catalogues.'

const PAGE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture package page</title></head><body style="font:16px sans-serif;margin:24px"><h1 id="package-page">${PAGE_HEADING}</h1><p>Drawn from the bundle its site pinned.</p></body></html>\n`

/** The icon a site's protocol integration names when `icon` is asked for. */
export const ICON_FILE = 'icon.png'

/**
 * The files of a site that offers a package through a protocol integration, named `appId`; with `gui` its manifest names a page of the package, which its bundle holds; with `icon` the protocol
 * integration names a picture its bundle holds, which the package's header draws; with `search` the site offers a search engine as well, an integration of another type in the same package.
 */
export function packageSiteFiles (options: { readonly appId: string, readonly scheme: string, readonly title: string, readonly gui?: boolean, readonly icon?: boolean, readonly search?: boolean }): Record<string, string | Uint8Array> {
  const { appId, scheme, title, gui = false, icon = false, search = false } = options
  const base = fixtureProtocolSiteFiles({ appId, protocolId: 'tool', protocolName: `${title} protocol`, scheme })
  const manifest = JSON.parse(base['.well-known/orivon.json'] as string) as { assets: string[], integrations: Array<Record<string, unknown>> }
  const [protocol, ...others] = manifest.integrations
  const assets = [...manifest.assets, ...(gui ? [PAGE_FILE] : []), ...(icon ? [ICON_FILE] : [])]
  const integrations = [
    icon ? { ...protocol, icon: ICON_FILE } : protocol,
    ...others,
    ...(search ? [{ type: 'search', id: 'engine', name: `${title} search`, url: `https://${scheme}.search.example/?q=%s` }] : [])
  ]
  return {
    ...base,
    ...(gui ? { [PAGE_FILE]: PAGE_HTML } : {}),
    ...(icon ? { [ICON_FILE]: pngOf(32, [30, 120, 220]) } : {}),
    '.well-known/orivon.json': JSON.stringify({ ...manifest, name: title, assets, integrations, package: { summary: `${title}, a package of the fixture`, ...(gui ? { gui: PAGE_FILE } : {}) } })
  }
}

/** The catalogue's entries: two sites it names by their names, one it names by a content address (which cannot be added), the second under a package name its site does not use. */
const ENTRIES = [
  { address: SITE_LISTED, name: 'Listed package', summary: 'A package only a catalogue lists.', package: PKG_LISTED, provides: { types: ['protocol'] } },
  { address: `ipfs://bafy${'a'.repeat(50)}`, name: 'Listed by content', summary: 'A copy that has no name to be added from.', package: PKG_LISTED, provides: { types: ['protocol'] } },
  { address: SITE_CLAIMED, name: 'Claimed package', summary: 'A site the catalogue gives a name it does not use.', package: PKG_CLAIMED, provides: { types: ['protocol'] } }
]

/** The four sites, served by the fixture gateway; with `guiIcon` the protocol of the one that has a page names a picture. */
export async function startPackageSites (options: { readonly guiIcon?: boolean } = {}): Promise<Rig> {
  return await startRig({
    gui: await withDeclaredTree(packageSiteFiles({ appId: PKG_GUI, scheme: 'fixgui', title: 'Paged', gui: true, icon: options.guiIcon === true })),
    plain: await withDeclaredTree(packageSiteFiles({ appId: PKG_PLAIN, scheme: 'fixplain', title: 'Plain' })),
    listed: await withDeclaredTree(packageSiteFiles({ appId: PKG_LISTED, scheme: 'fixlisted', title: 'Listed' })),
    claimed: await withDeclaredTree(packageSiteFiles({ appId: PKG_ACTUAL, scheme: 'fixclaimed', title: 'Claimed' }))
  }, {})
}

/** A profile that holds a catalogue row and the feed it names, kept as a read of it would have left it. */
export async function seedCatalogue (dir: string): Promise<void> {
  const feed = feedText('Fixture catalogue', ENTRIES)
  const catalogue: Integration = { type: 'catalogue', id: 'fixture-catalogue', name: 'Fixture catalogue', feed: `ipfs://${await feedCid(feed)}` }
  seedInstalled(dir, [installedRow(catalogue, 'catalogue', 'https://catalogue.example')], [], [])
  await keepCatalogueFeed(dir, feed)
}

/** The package page of any package, once the shell has opened it. */
export const packagePage = (app: ElectronApplication): Page | undefined => app.windows().find((window) => !window.isClosed() && window.url().startsWith('orivon://integrations/GUI/'))

/** Opens the package page of `name` from the chrome and returns it, drawn: its header is there and what the package is has been read. */
export async function openPackagePage (app: ElectronApplication, chrome: Page, name: string): Promise<Page> {
  const address = `orivon://integrations/GUI/${name}`
  await chrome.evaluate((path) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('package-gui', path) }, `/GUI/${name}`)
  const found = await waitFor(async () => packagePage(app)?.url() === address && (await packagePage(app)?.locator('.gui-name').textContent().catch(() => null)) === name, 30_000)
  if (!found) throw new Error(`the package page of ${name} did not open (${packagePage(app)?.url() ?? 'no page'})`)
  const page = packagePage(app) as Page
  await page.waitForFunction(() => document.querySelector('.gui-body')?.children.length !== 0 || document.querySelector('.gui-slot') !== null, undefined, { timeout: 30_000 })
  return page
}

/** The page main drew for an installed package, and the package page's own view, in window coordinates; null where there is none. */
export async function drawnBounds (app: ElectronApplication, pageUrl: string): Promise<{ readonly drawn: Rect | null, readonly page: Rect | null }> {
  return await app.evaluate(({ BaseWindow }, wanted) => {
    const find = (matches: (url: string) => boolean): Rect | null => {
      for (const window of BaseWindow.getAllWindows()) {
        for (const child of window.contentView.children) {
          const contents = (child as { webContents?: { isDestroyed: () => boolean, getURL: () => string } }).webContents
          if (contents === undefined || contents.isDestroyed() || !matches(contents.getURL())) continue
          const { x, y, width, height } = child.getBounds()
          return { x, y, width, height }
        }
      }
      return null
    }
    return { drawn: find((url) => url === wanted), page: find((url) => url.startsWith('orivon://integrations/GUI/')) }
  }, pageUrl)
}

export interface Rect { readonly x: number, readonly y: number, readonly width: number, readonly height: number }

/** The view of a page main drew, once Playwright has it. */
export const drawnPage = (app: ElectronApplication, pageUrl: string): Page | undefined => app.windows().find((window) => !window.isClosed() && window.url() === pageUrl)

/** Opens the package page of `name`, waits until main has drawn the package's own page at `pageUrl` over it, and returns that page. */
export async function openDrawnPackagePage (app: ElectronApplication, chrome: Page, name: string, pageUrl: string): Promise<Page> {
  await openPackagePage(app, chrome, name)
  if (!await waitFor(() => drawnPage(app, pageUrl) !== undefined, 60_000)) throw new Error(`the page of ${name} was not drawn at ${pageUrl}`)
  return drawnPage(app, pageUrl) as Page
}

/** Adds the site at `origin` through the one install question, the `count`th integration the profile holds, and reports whether the install finished. */
export async function addSite (app: ElectronApplication, origin: string, count: number): Promise<boolean> {
  await startInstall(app, origin)
  await waitQuestion(app, 90_000)
  await answerQuestion(app, 'Add to browser')
  return (await outcome(app, count)).outcome === 'installed'
}

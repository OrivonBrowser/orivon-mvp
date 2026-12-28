// What the specs of an Account's panel in the confirmation sheet share: a site that offers the fixture Account, a launch that installs it,
// the confirmation that names its panel, and the reads of where the sheet and the panel sit in the window.
import type { ElectronApplication, Page } from 'playwright'
import { closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { panelFixtureSiteFiles } from '../apps/integrations/panel-fixture/site.mjs'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { seam } from './channel-support.js'

export const PANEL_SITE = 'panelsite.eth'
export const PANEL_ORIGIN = `https://${PANEL_SITE}`
export const PANEL_PATH = '/panel.html'
export const PANEL_URL = `${PANEL_ORIGIN}${PANEL_PATH}`

export interface PanelRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly rig: Rig
  close: () => Promise<void>
}

/** A site other than the panel fixture's, by the name it is served at and its files. */
export interface SiteOverride { readonly name: string, readonly files: Record<string, string>, readonly appId: string }

/** Launches the shell on a site that offers the fixture Account, installs it and leaves its host stopped. */
export async function launchPanelSite (options: { readonly scheme?: 'light' | 'dark', readonly keyHeld?: string, readonly panel?: string | null, readonly others?: readonly object[], readonly ids?: readonly string[], readonly site?: SiteOverride, readonly args?: readonly string[], readonly env?: Record<string, string> } = {}): Promise<PanelRun> {
  const name = options.site?.name ?? PANEL_SITE
  const origin = `https://${name}`
  const files = options.site?.files ?? panelFixtureSiteFiles({ ...(options.keyHeld === undefined ? {} : { keyHeld: options.keyHeld }), ...(options.panel === undefined ? {} : { panel: options.panel }), ...(options.others === undefined ? {} : { others: [...options.others] }) })
  const rig = await startRig({ v1: await withDeclaredTree(files) }, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: { [name]: 'v1' }, owners: ownedByPublisher(name), ...(options.scheme === undefined ? {} : { scheme: options.scheme }), ...(options.args === undefined ? {} : { args: [...options.args] }), ...(options.env === undefined ? {} : { env: options.env }) })
    await devGrant(app, grantRequest(origin, manifestOf(options.site?.appId ?? 'app.orivon.integrations.panel', options.site?.name ?? 'Panel site')))
    const installed = await seam<{ outcome: string }>(app, 'install', `${origin}/`, options.ids ?? ['ledger'])
    if (installed.outcome !== 'installed') throw new Error(`the Account was not installed: ${JSON.stringify(installed)}`)
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  const running = app
  return {
    app: running,
    chrome: findChrome(running),
    rig,
    close: async () => {
      await closeElectron(running)
      await rig.close()
    }
  }
}

/** A high-risk confirmation whose body is the fixture Account's panel. */
export const PANEL_SPEC: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: 'Attila' },
  verb: 'send 0.50 ETH',
  code: 'ETH_0_1',
  facts: {
    headline: 'Send 0.50 ETH to 0x12ab...90ef',
    rows: [{ label: 'Network', value: 'Ethereum' }, { label: 'Fee', value: '0.0004 ETH' }, { label: 'Memo', value: 'thanks for the coffee', payload: true }],
    chips: [{ kind: 'caution', text: 'New address' }]
  },
  operationScore: { level: 3, provider: 'Attila' },
  risk: 'high',
  body: { kind: 'integration', origin: PANEL_ORIGIN, path: PANEL_PATH },
  operationId: 'op-7'
}

// The tallest head a site can make the sheet draw: the origin it asks from and the origin it asks for (each the longest the sheet keeps, 300 characters, with no space to break at), the
// longest name of the provider that scores it, a verb, a step and an operation score at theirs. With the facts below, the strip is cut to the least it keeps and the band scrolls as a whole.
const LONG_ORIGIN = `https://${'abcdefghij'.repeat(30)}`.slice(0, 300)
export const TALLEST_HEAD: Partial<ConfirmSpec> = {
  asker: { kind: 'site', origin: LONG_ORIGIN, scoreLevel: 4, provider: 'P'.repeat(60) },
  onBehalfOf: LONG_ORIGIN,
  verb: 'v'.repeat(80),
  step: 's'.repeat(80),
  operationScore: { level: 3, provider: 'Q'.repeat(60) }
}
/** The message of facts whose own lines are as tall as the sheet keeps them: several lines of the request's box. */
export const LONG_MESSAGE = `"${'a message the person signs and must be able to read to the end, which takes several lines of the request box. '.repeat(3)}"`
/** A headline of the sheet's cap in length, four chips of the longest words and that message: the strip's own lines take most of what it has, and the rows are longer than the room left. */
export const LONG_FACTS: ConfirmSpec['facts'] = {
  headline: 'Sign a message that has a headline long enough to take several lines in the facts strip of the sheet, one after another until it reaches the cap of the sheet'.slice(0, 160),
  rows: [{ label: 'Message', value: LONG_MESSAGE, payload: true }],
  chips: [0, 1, 2, 3].map((at) => ({ kind: 'caution' as const, text: `Chip ${String(at)} says a good deal more than a chip does, up to the cap of the sheet`.slice(0, 64) }))
}

export interface Place { readonly x: number, readonly y: number, readonly width: number, readonly height: number }

export interface WindowViews {
  /** The sheet's view, in the window's content. */
  readonly sheet: Place | null
  /** The panel's view, in the window's content, and whether it is shown. */
  readonly panel: (Place & { readonly visible: boolean }) | null
  /** Positions in the window's children: a view added later is drawn over one added earlier. */
  readonly sheetIndex: number
  readonly panelIndex: number
  /** The window's content, in the screen's pixels. */
  readonly content: Place
  readonly contentSize: { readonly width: number, readonly height: number }
}

/** Where the sheet and the panel sit in the first window now. */
export async function windowViews (app: ElectronApplication, panelUrl: string = PANEL_URL): Promise<WindowViews> {
  return await app.evaluate(({ BaseWindow }, address) => {
    const win = BaseWindow.getAllWindows()[0]
    if (win === undefined) throw new Error('no window')
    const children = win.contentView.children
    const find = (match: (url: string) => boolean): number => children.findIndex((child) => {
      const contents = (child as unknown as { webContents?: { getURL: () => string, isDestroyed: () => boolean } }).webContents
      return contents !== undefined && !contents.isDestroyed() && match(contents.getURL())
    })
    const sheetIndex = find((url) => url.includes('overlay=confirm-sheet'))
    const panelIndex = find((url) => url === address)
    const sheet = sheetIndex < 0 ? null : children[sheetIndex]?.getBounds() ?? null
    const panelView = panelIndex < 0 ? undefined : children[panelIndex]
    const [width = 0, height = 0] = win.getContentSize()
    return {
      sheet,
      panel: panelView === undefined ? null : { ...panelView.getBounds(), visible: (panelView as unknown as { getVisible: () => boolean }).getVisible() },
      sheetIndex,
      panelIndex,
      content: win.getContentBounds(),
      contentSize: { width, height }
    }
  }, panelUrl)
}

/** The pages of `app` at an address that starts with `prefix`. */
export const pageAt = (app: ElectronApplication, prefix: string): Page | undefined => app.windows().find((window) => window.url().startsWith(prefix) && !window.isClosed())

/** How long the driver gets to list the page of a view that main already shows: it registers a view's page after the view is visible, and under load that takes a while. */
const PAGE_LISTED_MS = 30_000

/** The page at an address that starts with `prefix`, once the driver lists it: for a view main shows, which is not listed in the same instant. A page that is expected to be absent is read with `pageAt`. */
export async function waitForPageAt (app: ElectronApplication, prefix: string): Promise<Page> {
  await waitFor(() => pageAt(app, prefix) !== undefined, PAGE_LISTED_MS)
  const found = pageAt(app, prefix)
  if (found === undefined) throw new Error(`the driver listed no page at ${prefix} within ${String(PAGE_LISTED_MS)} ms of the view being shown; it lists: ${app.windows().map((window) => window.url()).join(', ')}`)
  return found
}

/** What the sheet's page has laid out, in its own pixels: the band over the panel, the box for it, and the foot. */
export async function sheetLayout (sheet: Page): Promise<{ readonly top: Place, readonly slot: Place, readonly foot: Place, readonly confirm: Place, readonly reject: Place, readonly root: Place }> {
  return await sheet.evaluate(() => {
    const box = (selector: string): { x: number, y: number, width: number, height: number } => {
      const rect = (document.querySelector(selector) as HTMLElement).getBoundingClientRect()
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
    }
    return { top: box('.cs-top'), slot: box('.cs-body-slot'), foot: box('.cs-foot'), confirm: box('.cs-confirm'), reject: box('.cs-reject'), root: box('.cs') }
  })
}

/** How long one page gets to answer `hostHeard`: a page whose view has just been closed never settles a script, and without a bound that read waits for it forever. */
const PAGE_ANSWER_MS = 2_000

/** What the fixture Account's hidden host has heard on the channel it shares with the panel, read from main (the host is a page no driver lists). */
export async function hostHeard (app: ElectronApplication): Promise<string[]> {
  return await app.evaluate(async ({ webContents }, answerMs) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed()) continue
      try {
        const asked = contents.executeJavaScript('typeof window.hostState === "function" ? window.hostState().heard : null') as Promise<string[] | null>
        const heard = await Promise.race([asked, new Promise<null>((resolve) => { setTimeout(resolve, answerMs, null) })])
        if (heard !== null) return heard
      } catch { /* a page that cannot run it is not the host */ }
    }
    return []
  }, PAGE_ANSWER_MS)
}

// What a spec of WIDGETS_0_1 needs beyond the plumbing of use-support.ts: the fixture site's files as routes of a loopback server,
// the widgets added to the browser without reading a manifest (a loopback site cannot be read), and where each view of the
// window sits.
import type { ElectronApplication } from 'playwright'
import type { Route } from '../app-behaviours/app-behaviour-support.js'
import type { IntegrationWidget } from '../../src/contracts/index.js'
import { WIDGETS, widgetSiteFiles } from '../apps/integrations/widget-fixture/site.mjs'

export interface Box { readonly x: number, readonly y: number, readonly width: number, readonly height: number }

export const [WEATHER, CLOCK] = WIDGETS as unknown as readonly [IntegrationWidget, IntegrationWidget]

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript', json: 'application/json' }

/** The fixture site's files as the routes of a loopback server. */
export function widgetSiteRoutes (): Record<string, Route> {
  return Object.fromEntries(Object.entries(widgetSiteFiles()).map(([path, body]) => [`/${path}`, { type: TYPES[path.slice(path.lastIndexOf('.') + 1)] ?? 'text/plain', body }]))
}

/** Adds the widget as the person's Add would, through the developer-only hook. Returns whether the row was added. */
export async function addWidget (app: ElectronApplication, origin: string, widget: IntegrationWidget): Promise<boolean> {
  return await app.evaluate((_electron, request) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { addWidget: (origin: string, widget: unknown) => boolean } }).__orivonDevIntegrations
    if (hook === undefined) throw new Error('globalThis.__orivonDevIntegrations is missing: run this against the e2e build (node scripts/build/build-e2e.mjs)')
    return hook.addWidget(request.origin, request.widget)
  }, { origin, widget })
}

/** One child of the window, from the bottom of the stack to the top. */
export interface ViewFacts { readonly url: string, readonly bounds: Box, readonly visible: boolean }

/** The children of the window's content view in stacking order. */
export async function windowViews (app: ElectronApplication): Promise<readonly ViewFacts[]> {
  return await app.evaluate(({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows()
    const children = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => Box, getVisible: () => boolean, webContents?: { getURL: () => string } }>
    return children.map((child) => ({ url: child.webContents?.getURL() ?? '', bounds: child.getBounds(), visible: child.getVisible() }))
  })
}

/** Where the tab at `tabUrl` sits and which views are placed over it, bottom first: `tab` is the area a widget is kept inside. */
export interface Stack {
  readonly views: readonly ViewFacts[]
  readonly tabIndex: number
  readonly tab: Box | undefined
  /** The indices of the views whose page starts with `widgetPrefix`. */
  readonly widgets: readonly number[]
}

export async function stackOf (app: ElectronApplication, tabUrl: string, widgetPrefix: string): Promise<Stack> {
  const views = await windowViews(app)
  const tabIndex = views.findIndex((view) => view.url === tabUrl)
  return { views, tabIndex, tab: views[tabIndex]?.bounds, widgets: views.flatMap((view, index) => view.url.startsWith(widgetPrefix) ? [index] : []) }
}

/** Index of the first view whose address contains `part`, or -1. */
export const indexOfPart = (views: readonly ViewFacts[], part: string): number => views.findIndex((view) => view.url.includes(part))

/** The part of a rectangle the page asked for, counted from the top left of `tab`, that lies inside `tab`, as the window shows it; null when none does. */
export function clipped (tab: Box, rect: Box): Box | null {
  const left = Math.max(Math.round(tab.x + rect.x), tab.x)
  const top = Math.max(Math.round(tab.y + rect.y), tab.y)
  const right = Math.min(Math.round(tab.x + rect.x + rect.width), tab.x + tab.width)
  const bottom = Math.min(Math.round(tab.y + rect.y + rect.height), tab.y + tab.height)
  return right - left < 1 || bottom - top < 1 ? null : { x: left, y: top, width: right - left, height: bottom - top }
}

/** True when `inner` lies wholly inside `outer`. */
export const within = (inner: Box, outer: Box): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height

/** Evaluates the expression `script` in the main world of the first web contents whose address starts with `prefix`, as a gesture, and gives its answer. It must be a plain value: a window or a node cannot be sent back. */
export async function inContents (app: ElectronApplication, prefix: string, script: string): Promise<unknown> {
  return await app.evaluate(async ({ webContents }, request) => {
    const found = webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && contents.getURL().startsWith(request.prefix))
    if (found === undefined) return 'no-such-contents'
    return await Promise.race([found.executeJavaScript(request.script, true), new Promise<string>((resolve) => { setTimeout(resolve, 3_000, 'timeout') })])
  }, { prefix, script })
}

/** The addresses of every live web contents that starts with `prefix`. */
export async function addressesStarting (app: ElectronApplication, prefix: string): Promise<string[]> {
  return await app.evaluate(({ webContents }, part) => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL().startsWith(part)).map((contents) => contents.getURL()), prefix)
}

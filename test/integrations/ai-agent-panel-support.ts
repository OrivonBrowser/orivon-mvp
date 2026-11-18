// What the specs of the AI agent's panel share: the side panel's state read from main, the panel page and the frame the browser draws
// around it, the seam's calls typed, and the line of the bug report that states the agent.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import type { Routed, ScoreCall } from '../../src/main/dev/dev-integration-calls.js'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import { waitOverlay } from '../support/auth-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { seam } from './channel-support.js'
import { ORIGIN_A, PRINCIPAL_A } from './ai-agent-support.js'

export const AGENT_ENTRY = 'ai:agent'
export const PANEL_URL = `${ORIGIN_A}/panel.html`
/** The address the recording provider of the score never answers. */
export const SLOW_SITE = 'slow.example'

export interface Rect { readonly x: number, readonly y: number, readonly width: number, readonly height: number }

export interface PanelFacts {
  readonly open: boolean
  readonly view: string
  readonly width: number
  readonly body: Rect | null
  readonly guest: { readonly id: string, readonly title: string, readonly frame?: { readonly name: string, readonly site: string }, readonly notice?: { readonly text: string, readonly link?: string }, readonly full?: boolean } | null
  readonly accepts: boolean
}

/** What the i-th window's side panel says it is showing. */
export async function sidePanel (app: ElectronApplication, index = 0): Promise<PanelFacts> {
  return await app.evaluate((_electron, at) => {
    const hook = (globalThis as unknown as { __orivonDevSidePanel?: { host: (windowIndex: number) => Record<string, (...args: unknown[]) => unknown> | undefined } }).__orivonDevSidePanel
    const host = hook?.host(at)
    if (host === undefined) throw new Error('that window has no side panel')
    return {
      open: host['isOpen']!() as boolean,
      view: host['view']!() as string,
      width: host['width']!() as number,
      body: host['bodyBounds']!() as Rect | null,
      guest: host['guestSummary']!() as PanelFacts['guest'],
      accepts: host['accepts']!('ai:agent') as boolean
    }
  }, index)
}

/** Opens or closes the i-th window's side panel on the agent's entry, as the toolbar button and the shortcut do. */
export async function toggleAgent (app: ElectronApplication, index = 0): Promise<void> {
  await app.evaluate((_electron, at) => {
    const hook = (globalThis as unknown as { __orivonDevSidePanel?: { host: (windowIndex: number) => { toggle: (view?: string) => void } | undefined } }).__orivonDevSidePanel
    hook?.host(at)?.toggle('ai:agent')
  }, index)
}

/** The page of the agent's panel in the window `app` shows, once it is loaded. */
export async function panelPage (app: ElectronApplication, url = PANEL_URL): Promise<Page> {
  expect(await waitFor(() => app.windows().some((window) => window.url() === url && !window.isClosed()), 30_000)).toBe(true)
  const page = app.windows().find((window) => window.url() === url && !window.isClosed()) as Page
  await page.waitForLoadState('load')
  return page
}

export const panelPages = (app: ElectronApplication, url = PANEL_URL): Page[] => app.windows().filter((window) => window.url() === url && !window.isClosed())

/** The side panel's own page, with the frame the browser draws once the agent's page is under it. */
export async function framedOverlay (app: ElectronApplication): Promise<Page> {
  const overlay = await waitOverlay(app, 'side-panel')
  await overlay.waitForSelector('.sp-frame:not([hidden])')
  return overlay
}

/** Where the view that shows `url` sits in the window `index`, or null while none is attached. */
export async function viewAt (app: ElectronApplication, url: string, index = 0): Promise<(Rect & { visible: boolean }) | null> {
  return await app.evaluate(({ BaseWindow }, [address, at]) => {
    const win = BaseWindow.getAllWindows()[at as number]
    if (win === undefined) return null
    for (const child of win.contentView.children) {
      const contents = (child as unknown as { webContents?: { getURL: () => string } }).webContents
      if (contents?.getURL() === address) return { ...child.getBounds(), visible: (child as unknown as { getVisible: () => boolean }).getVisible() }
    }
    return null
  }, [url, index] as const)
}

export interface HostCalls { readonly heard: string[], readonly calls: Array<{ site: string, outcome: string }> }

/** What the agent's hidden page recorded: the messages it heard on the channel and how each code call it made ended. */
export async function hostState (app: ElectronApplication): Promise<HostCalls> {
  return await seam<HostCalls>(app, 'call', PRINCIPAL_A, 'hostState')
}

/** Has the agent's page start a score request for `site` and return at once. */
export async function holdCall (app: ElectronApplication, site: string): Promise<void> {
  await seam<string>(app, 'call', PRINCIPAL_A, 'holdCall', site)
}

export const scoreCalls = async (app: ElectronApplication): Promise<readonly ScoreCall[]> => await seam<readonly ScoreCall[]>(app, 'scoreCalls')
export const live = async (app: ElectronApplication): Promise<string[]> => await seam<string[]>(app, 'live')
export const hostPages = async (app: ElectronApplication): Promise<Array<{ url: string }>> => await seam<Array<{ url: string }>>(app, 'hosts')
export const recordScores = async (app: ElectronApplication, on: boolean): Promise<void> => { await seam<void>(app, 'recordScores' satisfies keyof IntegrationHostSeam, on) }

/** Waits until the slow request is open at the router, and says whether it came to be. */
export async function slowCallOpen (app: ElectronApplication): Promise<boolean> {
  return await waitFor(async () => (await scoreCalls(app)).some((call) => call.address === SLOW_SITE && !call.aborted), 30_000)
}

/** Waits until every slow request the router saw has been withdrawn. */
export async function slowCallsWithdrawn (app: ElectronApplication): Promise<boolean> {
  return await waitFor(async () => {
    const slow = (await scoreCalls(app)).filter((call) => call.address === SLOW_SITE)
    return slow.length > 0 && slow.every((call) => call.aborted)
  }, 30_000)
}

export type { Routed }

/** One line of what the report states of the model calls the agent made: a kind of connection, a model, and how the calls ended. */
export interface ReportedModelCall {
  readonly provider: string
  readonly model: string
  readonly calls: number
  readonly outcomes: Readonly<Record<string, number>>
  readonly inputTokens: number
  readonly outputTokens: number
}

export interface AgentReport {
  readonly switchOn: boolean
  readonly inUse: string | null
  /** `built-in` or `installed`, when an agent is in use. */
  readonly type?: string
  readonly modelCalls?: readonly ReportedModelCall[]
  /** The questions the browser asked the person about the agent's plans and single calls, and about addresses it composed, by how each ended and the section or kind of the call. */
  readonly asks?: Readonly<Record<'plan' | 'confirm' | 'read', Readonly<Record<'accepted' | 'declined' | 'closed', Readonly<Record<string, number>>>>>> & { readonly read: { readonly malformed?: Readonly<Record<string, number>> } }
  readonly panelOpen: boolean
  readonly lastEnd: { readonly by: string, readonly calls: number, readonly secondsAgo: number } | null
  /** What the report says of the agent that comes with the browser. */
  readonly builtIn?: {
    readonly bundle: string
    readonly bundleHash: string | null
    readonly conversations: number | null
    readonly storageBytes: number | null
    /** The tasks it keeps by how they ended, with their steps and tokens, and the failed ones by how the call to the model ended each (`budget` apart from every other `limit`). */
    readonly tasks: { readonly done: number, readonly stopped: number, readonly paused: number, readonly stepLimit: number, readonly tokenLimit: number, readonly failed: number, readonly running: number, readonly steps: number, readonly tokens: number, readonly failures?: Readonly<Record<string, number>> } | null
    /** What its workspace holds and how its tools were called, as counts. */
    readonly workspace: {
      readonly files: number
      readonly bytes: number
      readonly checkpoints: number
      readonly restores: number
      readonly calls: Readonly<Record<string, { readonly ok: number, readonly error: number }>>
    } | null
    /** The sites it built, by how each build ended and by template, as counts. */
    readonly builds?: { readonly endings: Readonly<Record<string, number>>, readonly templates: Readonly<Record<string, number>> } | null
    /** How its calls of codes ended, by code, and how its plans ended, as counts. */
    readonly codes: {
      readonly calls: Readonly<Record<string, { readonly ok: number, readonly invalid: number, readonly denied: number, readonly failed: number, readonly declined: number }>>
      readonly plans: { readonly allowed: number, readonly declined: number, readonly failed: number }
    } | null
    /** How its saves as a folder ended since the browser started. */
    readonly exports: { readonly saved: number, readonly cancelled: number, readonly refused: number, readonly failed: number }
  }
}

/** What the bug report page states of the agent now: the page is opened, or loaded again, so the reading is of this moment. */
export async function reportedAgent (app: ElectronApplication, chrome: Page): Promise<AgentReport> {
  const existing = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  if (existing === undefined) {
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
    expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  }
  const page = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  if (existing !== undefined) await page.reload()
  await page.waitForSelector('#report-what')
  let last: AgentReport | undefined
  expect(await waitFor(async () => {
    const text = (await page.locator('#report-preview').textContent()) ?? ''
    // The preview is empty until main has built the report, which it does shortly after the page loads.
    if (text.trim() === '') return false
    const report = JSON.parse(text) as { diagnostics?: { browser?: { aiAgent?: AgentReport } } }
    last = report.diagnostics?.browser?.aiAgent
    return last !== undefined
  })).toBe(true)
  return last as AgentReport
}

// The node runner's sheet: a sheet over the tab that asked, drawn by the browser (its title, the status of the node's host and a Close
// button), with the integration's own runner page in a panel over the sheet's body. The page is the integration's; the frame is not,
// and the page can neither move nor close it. Opening it is `openRunnerSheet`; everything else is the overlay's handler.
import { randomBytes } from 'node:crypto'
import { session as electronSession } from 'electron'
import type { BaseWindow, WebContentsView } from 'electron'
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { overlayUrl } from '../overlays/overlay-view.js'
import { requestSlot, slotClosed } from '../overlays/tab-slots.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { hostPartition } from './host-partition.js'
import type { AcquireResult } from './host-pool.js'
import type { TunnelOf } from './host-session.js'
import type { IntegrationLifetime } from './lifetime-manager.js'
import { holdPanelOpen } from './panel-open.js'
import type { PanelRect } from './panel-rect.js'
import { createPanelView } from './panel-view.js'
import type { PanelClosedReason, PanelView } from './panel-view.js'
import { runnerPageOf } from './runner-address.js'
import type { RunnerPage } from './runner-address.js'
import { runnerStatusWords, startRefusalWords } from './runner-status.js'

export const RUNNER_SHEET_OVERLAY = 'node-runner-sheet'

/** The sheet is this wide, and this tall when the window has the room; its body, where the runner page goes, is what the frame leaves. */
const SHEET_WIDTH = 720
const SHEET_HEIGHT = 520
/** The least the sheet shrinks to in a short window, so its head and a body of a usable size still fit. */
const SHEET_MIN_HEIGHT = 320

/** What the sheet's page is told: the title it draws, and the status line to begin with. */
export interface RunnerSheetView {
  readonly token: string
  readonly title: string
  readonly status: string
  /** False for a node that runs as a component: the sheet is its status line alone, with no page laid over the body. */
  readonly hasPage: boolean
}

/** Events the handler sends the page after the first show. `hidden`: the window has no room for the runner page right now. */
export type RunnerSheetEvent =
  | { readonly type: 'status', readonly status: string }
  | { readonly type: 'failed' }
  | { readonly type: 'hidden' }

export interface RunnerSheetDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'onChange'>
  /** Starts the host of an installed integration, or finds it live. */
  readonly start: (principal: Principal) => Promise<AcquireResult>
  readonly lifetime: Pick<IntegrationLifetime, 'stateOf' | 'conditionOf' | 'onChange'>
  readonly tunnelOf: TunnelOf
}

export type RunnerReply =
  | { readonly ok: true }
  | { readonly ok: false, readonly reason: 'unavailable' | 'failed', readonly detail?: string }

interface Held {
  readonly token: string
  readonly window: ShellWindow
  readonly page: RunnerPage
  readonly title: string
  readonly status: () => string
  /** Told when the status may have changed, and when the integration is no longer one that has a runner; marks its host as in use while watched; returns the stop. */
  readonly watch: (listener: (event: 'status' | 'gone') => void) => () => void
  /** Opens the runner page in a panel at `placement`, starting the host first when it is not running. Never called for a runner with no page. */
  readonly open: (placement: () => PanelRect | null, onClosed: (reason: PanelClosedReason) => void) => Promise<PanelView>
}

/** Held in main by a random token: the page is told a token and never anything it could be made to restate. */
const held = new Map<string, Held>()

/** The sheets being asked for, from the press until the sheet is queued, so a second press while the host starts asks for nothing. */
const asking = new Set<{ readonly window: ShellWindow, readonly principal: Principal }>()

const alreadyAsked = (window: ShellWindow, principal: Principal): boolean =>
  [...held.values()].some((entry) => entry.window === window && entry.page.principal === principal) ||
  [...asking].some((entry) => entry.window === window && entry.principal === principal)

/** Whether the installed integration the registry calls `id` has a runner the browser can open. */
export function hasRunner (deps: Pick<RunnerSheetDeps, 'integrations'>, id: string): boolean {
  return runnerPageOf(deps.integrations, id) !== null
}

/** Asks for the runner sheet of integration `id` over the tab `tabId` of `window`; one already asked for or open there is not asked for twice. */
export async function openRunnerSheet (deps: RunnerSheetDeps, target: { readonly window: ShellWindow, readonly tabId: string }, id: string): Promise<RunnerReply> {
  const page = runnerPageOf(deps.integrations, id)
  if (page === null) return { ok: false, reason: 'unavailable' }
  if (alreadyAsked(target.window, page.principal)) return { ok: true }
  const mark = { window: target.window, principal: page.principal }
  asking.add(mark)
  try {
    // A host the supervisor gave up on is not started again for a sheet: the sheet says what is wrong.
    if (deps.lifetime.stateOf(page.principal) !== 'failed') {
      const started = await deps.start(page.principal)
      if (!started.ok) return { ok: false, reason: 'failed', detail: startRefusalWords(started.reason) }
    }
    const partition = page.url === null ? '' : hostPartition(page.origin, page.declarationId)
    if (partition === null) return { ok: false, reason: 'unavailable' }
    const token = randomBytes(12).toString('hex')
    const statusOf = (): string => runnerStatusWords({ state: deps.lifetime.stateOf(page.principal), condition: deps.lifetime.conditionOf(page.principal), background: page.background })
    held.set(token, {
      token,
      window: target.window,
      page,
      title: `${page.name} · Node runner`,
      status: statusOf,
      watch: (listener) => {
        const stopLifetime = deps.lifetime.onChange((principal) => { if (principal === page.principal) listener('status') })
        const stopRegistry = deps.integrations.onChange(() => { if (runnerPageOf(deps.integrations, id)?.url !== page.url) listener('gone') })
        const release = holdPanelOpen(page.principal)
        return () => { stopLifetime(); stopRegistry(); release() }
      },
      open: async (placement, onClosed) => {
        if (page.url === null) throw new Error('this runner has no page')
        if (deps.lifetime.stateOf(page.principal) === 'failed') throw new Error('the host of the runner is failing')
        const again = await deps.start(page.principal)
        if (!again.ok) throw new Error(`the host of the runner did not start: ${again.reason}`)
        return await createPanelView({
          // The session the host runs in: the same partition, so the page and the host share storage and a BroadcastChannel.
          session: electronSession.fromPartition(partition, { cache: false }),
          tunnelOf: deps.tunnelOf,
          url: page.url,
          parent: target.window.window,
          placement,
          onClosed
        })
      }
    })
    requestSlot({ window: target.window, tabId: target.tabId, slot: 'center', overlay: RUNNER_SHEET_OVERLAY, payload: { token }, closed: () => { held.delete(token) } })
    return { ok: true }
  } finally {
    asking.delete(mark)
  }
}

function tokenOf (payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const { token } = payload as { token?: unknown }
  return typeof token === 'string' ? token : undefined
}

const MAX_SIDE = 20_000
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_SIDE

/** The page's report of where its body is, in its own pixels: `{ type: 'frame', token, rect }` and nothing else. */
function asFrame (command: unknown): { token: string, rect: PanelRect } | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  const { type, token, rect } = record
  if (type !== 'frame' || typeof token !== 'string' || Object.keys(record).length !== 3) return undefined
  if (typeof rect !== 'object' || rect === null || Object.keys(rect).length !== 4) return undefined
  const { x, y, width, height } = rect as Record<string, unknown>
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return undefined
  return { token, rect: { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) } }
}

/** Where the sheet's own view sits in the window, found by its exact address: a tab's view is a child of the window too, and a page can carry any query. */
function sheetBounds (window: BaseWindow): { x: number, y: number, width: number, height: number } | null {
  const address = overlayUrl(runnerSheetOverlay)
  for (const child of window.contentView.children) {
    const contents = (child as Partial<WebContentsView>).webContents
    if (contents === undefined || contents.isDestroyed() || contents.getURL() !== address) continue
    return child.getBounds()
  }
  return null
}

export const runnerSheetOverlay: OverlayDef = {
  name: RUNNER_SHEET_OVERLAY,
  placement: { kind: 'area', at: 'center', width: SHEET_WIDTH },
  surface: 'panel',
  focus: 'take',
  layer: 'bar',
  closeOn: { blur: false, tabSwitch: true, navigation: true, layout: false },
  keep: 'fresh',
  height: { initial: SHEET_HEIGHT, min: SHEET_MIN_HEIGHT, max: SHEET_HEIGHT, fillView: true },
  attach: ({ window, send, close }: OverlayWindow): OverlayHandler => {
    let current: Held | null = null
    let body: PanelRect | null = null
    let panel: PanelView | null = null
    let stopWatching: (() => void) | null = null
    /** Counts shows and ends, so a panel that finishes opening after its sheet went is closed instead of kept. */
    let turn = 0
    /** The turn whose panel is being opened, so a second report of the body's place does not open another. */
    let opening = -1

    /** The body's place in the window, or null when the sheet is not found or the body, as the page reported it, reaches outside the sheet. */
    const placement = (): PanelRect | null => {
      const sheet = sheetBounds(window.window)
      if (sheet === null || body === null) return null
      const rect = { x: sheet.x + body.x, y: sheet.y + body.y, width: body.width, height: body.height }
      const inside = rect.x >= sheet.x && rect.y >= sheet.y && rect.x + rect.width <= sheet.x + sheet.width && rect.y + rect.height <= sheet.y + sheet.height
      return inside ? rect : null
    }

    /** Moves the panel to the body; the page is told when there is no room for it. */
    function follow (): void {
      if (panel !== null && !panel.reposition()) send({ type: 'hidden' } satisfies RunnerSheetEvent)
    }

    function release (): void {
      turn += 1
      stopWatching?.()
      stopWatching = null
      panel?.close()
      panel = null
      current = null
      body = null
    }

    async function openPanel (entry: Held): Promise<void> {
      const mine = turn
      try {
        const opened = await entry.open(placement, (reason) => {
          if (reason === 'closed') return
          panel = null
          if (reason === 'gone') send({ type: 'failed' } satisfies RunnerSheetEvent)
        })
        if (mine !== turn) { opened.close(); return }
        panel = opened
        follow()
      } catch (error) {
        console.error('[orivon][integration-host] the node runner did not open:', error)
        if (mine === turn) send({ type: 'failed' } satisfies RunnerSheetEvent)
      }
    }

    return {
      show: (payload): RunnerSheetView | undefined => {
        const token = tokenOf(payload)
        const entry = token === undefined ? undefined : held.get(token)
        if (entry === undefined || entry.window !== window) return undefined
        release()
        current = entry
        stopWatching = entry.watch((event) => {
          if (event === 'status') send({ type: 'status', status: entry.status() } satisfies RunnerSheetEvent)
          else close()
        })
        return { token: entry.token, title: entry.title, status: entry.status(), hasPage: entry.page.url !== null } satisfies RunnerSheetView
      },
      request: (command) => {
        const frame = asFrame(command)
        if (frame === undefined || current === null || frame.token !== current.token || current.page.url === null) return undefined
        body = frame.rect
        if (panel !== null) {
          follow()
        } else if (opening !== turn) {
          opening = turn
          void openPanel(current) // orivon:floating-ok -- openPanel catches everything it can throw
        }
        return undefined
      },
      moved: follow,
      closed: (reason) => {
        release()
        slotClosed(window, RUNNER_SHEET_OVERLAY, reason)
      },
      disposed: release
    }
  }
}

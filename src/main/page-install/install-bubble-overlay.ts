// The bubble that says a package was added or updated, under the toolbar: its name, Open (the package's own page when it has one, else its page among
// the integrations) and Manage. It goes by itself after a few seconds, not while the pointer is on it, and on Escape. Main names the two places the
// buttons go to when it shows the bubble; the page only says which button was pressed.
import { parseInternalUrl } from '../pages/internal-pages.js'
import { CLOSE_LIKE_POPUP } from '../overlays/overlay-types.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import type { ShellWindow } from '../shell/window-registry.js'

export const INSTALL_BUBBLE_OVERLAY = 'install-bubble'

/** How long the bubble stays when nothing touches it. */
export const BUBBLE_MS = 6000

const BUBBLE_WIDTH = 340

export interface BubbleView {
  readonly name: string
  readonly picture: string | undefined
  readonly did: 'added' | 'updated'
  /** The words of the first button: the package has a page of its own, or only its place among the integrations. */
  readonly opens: 'its page' | 'its entry'
}

interface Held {
  readonly window: ShellWindow
  readonly view: BubbleView
  readonly open: string
  readonly manage: string
}

const held = new Map<number, Held>()
let nextToken = 1

/** What the bubble is for: the package's name as the sheet showed it, and the package whose pages its two buttons open. */
export interface BubbleAsk extends Pick<BubbleView, 'name' | 'picture' | 'did'> {
  readonly package: string
  /** The package has a page of its own (`PackageInfo.gui`). */
  readonly hasGui: boolean
}

/** Shows the bubble in the window, over whatever tab is in front. At most one is held per window: the newest replaces the one on screen. */
export function showInstalledBubble (window: ShellWindow, ask: BubbleAsk): void {
  const token = nextToken++
  for (const [key, entry] of held) if (entry.window === window) held.delete(key)
  const place = `orivon://integrations/package/${encodeURIComponent(ask.package)}`
  const view: BubbleView = { name: ask.name, picture: ask.picture, did: ask.did, opens: ask.hasGui ? 'its page' : 'its entry' }
  held.set(token, { window, view, open: ask.hasGui ? `orivon://integrations/GUI/${encodeURIComponent(ask.package)}` : place, manage: place })
  window.overlays.show(INSTALL_BUBBLE_OVERLAY, undefined, { token })
}

const tokenOf = (payload: unknown): number | undefined => {
  if (typeof payload !== 'object' || payload === null) return undefined
  const { token } = payload as { token?: unknown }
  return typeof token === 'number' ? token : undefined
}

export function createInstallBubble ({ window, close }: OverlayWindow): OverlayHandler {
  let token: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = (): void => { if (timer !== undefined) clearTimeout(timer); timer = undefined }
  const start = (): void => {
    stop()
    timer = setTimeout(close, BUBBLE_MS)
  }
  return {
    show: (payload): BubbleView | undefined => {
      stop()
      token = tokenOf(payload)
      const entry = token === undefined ? undefined : held.get(token)
      if (entry === undefined) { close(); return undefined }
      start()
      return entry.view
    },
    request: (command) => {
      if (typeof command !== 'object' || command === null) return undefined
      const { type, ...rest } = command as Record<string, unknown>
      const entry = token === undefined ? undefined : held.get(token)
      if (entry === undefined || Object.keys(rest).length > 0) return undefined
      // The pointer is on the bubble: it stays until the pointer leaves, then runs its course again.
      if (type === 'hold') { stop(); return undefined }
      if (type === 'release') { start(); return undefined }
      if (type !== 'open' && type !== 'manage') return undefined
      const internal = parseInternalUrl(type === 'open' ? entry.open : entry.manage)
      close()
      if (internal !== null) window.tabs.openInternal(internal.page, internal.path)
      return undefined
    },
    closed: () => {
      stop()
      if (token !== undefined) held.delete(token)
      token = undefined
    }
  }
}

export const installBubbleOverlay: OverlayDef = {
  name: INSTALL_BUBBLE_OVERLAY,
  placement: { kind: 'area', at: 'top-right', width: BUBBLE_WIDTH },
  surface: 'panel',
  // Focus goes to the bubble so Escape closes it; a click elsewhere or a switch of tab does too.
  focus: 'take',
  layer: 'popup',
  closeOn: CLOSE_LIKE_POPUP,
  keep: 'fresh',
  height: { initial: 76, min: 60, max: 120 },
  attach: (win) => createInstallBubble(win)
}

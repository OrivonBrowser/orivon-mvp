// What `orivon.app.setProgress`, `orivon.app.openDevTools` and an app page's badge calls reach: the shell's marks on a
// tab (src/main/tab-marks/). The shapes are checked here, because a page's arguments are hostile.

export type TabProgress = number | 'busy'
export type TabBadge = number | 'dot'

export interface TabSurfaceHost {
  /** `null` takes the progress away. `contents` is the calling tab, opaque here. */
  readonly setProgress: (contents: unknown, origin: string, value: TabProgress | null) => void
  /** `null` takes the badge away. */
  readonly setBadge: (contents: unknown, origin: string, value: TabBadge | null) => void
  /** False without a recent click or key press the browser saw, and wherever the person's F12 does nothing. */
  readonly openDevTools: (contents: unknown) => Promise<boolean>
}

/** Read live from the subsystem context, for `TrustCtx`'s reason: the shell is built after the broker is wired. */
export interface TabSurfaceCtx {
  readonly tabSurface?: TabSurfaceHost | undefined
}

export function isProgressParams (payload: unknown): payload is { value: TabProgress | null } {
  if (typeof payload !== 'object' || payload === null) return false
  const { value } = payload as { value?: unknown }
  return value === null || value === 'busy' || (typeof value === 'number' && value >= 0 && value <= 1)
}

export function isBadgeParams (payload: unknown): payload is { value: TabBadge | null } {
  if (typeof payload !== 'object' || payload === null) return false
  const { value } = payload as { value?: unknown }
  return value === null || value === 'dot' || (Number.isSafeInteger(value) && (value as number) > 0)
}

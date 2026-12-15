// What the Integrations page knows of the computer's app for the links of each protocol row's scheme: whether Orivon is it, who is if not, and the
// state of a press of the control. The facts are main's (the `schemeApp` domain); this part keeps the last answer for each row, asks once for a row
// it has no answer for, and asks again when the registry changed or the person came back from the system's settings.
import type { OrivonInternal } from '../shared/bridge.js'

export type SchemeAppState = 'default' | 'can-set' | 'unavailable'
export type SchemeAppWhy = 'source' | 'appimage' | 'platform' | 'private' | 'not-served' | 'not-offered' | 'kept' | 'unread'

const STATES: readonly SchemeAppState[] = ['default', 'can-set', 'unavailable']
const REASONS: readonly SchemeAppWhy[] = ['source', 'appimage', 'platform', 'private', 'not-served', 'not-offered', 'kept', 'unread']
const MAX_HOLDER = 100

/** The row a request names. */
export interface SchemeRow {
  readonly id: string
  readonly key: string
}

export interface SchemeAppView {
  readonly state: SchemeAppState
  /** Why `state` is `unavailable`. */
  readonly reason: SchemeAppWhy | undefined
  /** Who opens the scheme's links now, when Orivon does not. */
  readonly holder: string | undefined
  /** A press was sent and main has not answered. */
  readonly busy: boolean
  /** How the last press ended; undefined before any. */
  readonly pressed: 'taken' | 'declined' | undefined
}

/** A reply that is not one of main's three states is read as "cannot be done here": never a button that may do nothing. */
function viewOf (reply: unknown, pressed: boolean): SchemeAppView {
  const body = typeof reply === 'object' && reply !== null ? reply as { readonly state?: unknown, readonly reason?: unknown, readonly holder?: unknown, readonly ok?: unknown } : {}
  const state = STATES.find((known) => known === body.state) ?? 'unavailable'
  const reason = state === 'unavailable' ? REASONS.find((known) => known === body.reason) ?? 'unread' : undefined
  const holder = typeof body.holder === 'string' && body.holder.length > 0 && body.holder.length <= MAX_HOLDER ? body.holder : undefined
  return { state, reason, holder, busy: false, pressed: pressed ? body.ok === true && state === 'default' ? 'taken' : 'declined' : undefined }
}

const keyOf = (row: SchemeRow): string => `${row.id}\n${row.key}`

export class SchemeAppPart {
  private readonly views = new Map<string, SchemeAppView>()
  private readonly asked = new Set<string>()

  constructor (private readonly bridge: OrivonInternal) {}

  viewFor (row: SchemeRow): SchemeAppView | undefined {
    return this.views.get(keyOf(row))
  }

  /** Reads the answer for a row nobody has read yet; `changed` runs once it differs from what was drawn. */
  ensure (row: SchemeRow, changed: () => void): void {
    const key = keyOf(row)
    if (this.asked.has(key)) return
    this.asked.add(key)
    void this.read(row, changed)
  }

  /** Reads the answer again for each row, after the registry changed or the person came back from the system's settings. A press in flight is left alone. */
  refresh (rows: readonly SchemeRow[], changed: () => void): void {
    for (const row of rows) {
      if (this.views.get(keyOf(row))?.busy !== true) void this.read(row, changed)
    }
  }

  private async read (row: SchemeRow, changed: () => void): Promise<void> {
    const key = keyOf(row)
    let reply: unknown
    try {
      reply = await this.bridge.request('schemeApp', { type: 'read', id: row.id, key: row.key })
    } catch {
      return
    }
    if (this.views.get(key)?.busy === true) return
    const before = this.views.get(key)
    const next = { ...viewOf(reply, false), pressed: before?.pressed }
    this.views.set(key, next)
    if (before === undefined || before.state !== next.state || before.reason !== next.reason || before.holder !== next.holder) changed()
  }

  /** The person pressed the control of a row: main registers Orivon for the row's scheme, reads the system back, and says what it now holds. */
  async press (row: SchemeRow, changed: () => void): Promise<'taken' | 'declined'> {
    const key = keyOf(row)
    const before = this.views.get(key)
    if (before === undefined || before.busy || before.state !== 'can-set') return 'declined'
    this.views.set(key, { ...before, busy: true })
    changed()
    let reply: unknown
    try {
      reply = await this.bridge.request('schemeApp', { type: 'make', id: row.id, key: row.key })
    } catch {
      reply = undefined
    }
    // Main did not answer: the row keeps what it knew, and says the change did not happen.
    const view = reply === undefined ? { ...before, busy: false, pressed: 'declined' as const } : viewOf(reply, true)
    this.views.set(key, view)
    changed()
    return view.pressed ?? 'declined'
  }
}

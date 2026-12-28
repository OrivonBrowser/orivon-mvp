// The line over the new-tab page when the dashboard the person chose is not the page shown: what main answered, checked, and the
// words for it. Pure, so the shape check and the words run under plain vitest; `main.ts` draws it.

export interface DashboardNotice {
  readonly name: string
  /** As the address bar writes it. */
  readonly origin: string
  readonly reason: 'failing' | 'did-not-load'
}

const MAX_TEXT = 200

/** The notice out of what main answered; anything else is none, so a page never fails to draw over a bad answer. */
export function readNotice (answer: unknown): DashboardNotice | null {
  if (typeof answer !== 'object' || answer === null) return null
  const { name, origin, reason } = answer as Record<string, unknown>
  if (typeof name !== 'string' || typeof origin !== 'string' || name.length > MAX_TEXT || origin.length > MAX_TEXT) return null
  if (reason !== 'failing' && reason !== 'did-not-load') return null
  return { name, origin, reason }
}

export function noticeWords (notice: DashboardNotice): string {
  return `Your dashboard (${notice.origin}) could not load. Showing Orivon's new tab.`
}

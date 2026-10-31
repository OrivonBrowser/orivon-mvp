// Which sessions serve an integration dashboard, and the one origin each stands for. A tab in such a session is attributed to that
// origin and to no other, so the page it shows gets what a page of the site gets and nothing else. Plain TypeScript over a WeakMap:
// the session is only ever a key.
const originOf = new WeakMap<object, string>()

/** Records that `session` serves the dashboard of `origin`. */
export function markDashboardSession (session: object, origin: string): void {
  originOf.set(session, origin)
}

/** Whether `session` was made to serve the dashboard of exactly `origin`. */
export function isDashboardSessionFor (session: object, origin: string): boolean {
  return originOf.get(session) === origin
}

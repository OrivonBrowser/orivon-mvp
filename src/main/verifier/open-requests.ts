// The requests to the verifier still being answered: a download or a stream is read from the host long after it was
// asked for, and the host must not sleep under it. Pure; `watchOpenRequests` in ./open-requests-sessions.ts ties it
// to the sessions.

export class OpenRequests<Session = string> {
  private readonly open = new Map<Session, Set<number>>()

  /** A request is being answered; told twice, it counts once. */
  started (session: Session, id: number): void {
    const ids = this.open.get(session)
    if (ids === undefined) this.open.set(session, new Set([id]))
    else ids.add(id)
  }

  /** The answer is whole, or the request failed. */
  ended (session: Session, id: number): void {
    const ids = this.open.get(session)
    ids?.delete(id)
    if (ids?.size === 0) this.open.delete(session)
  }

  any (): boolean { return this.open.size > 0 }
}

// What the browser drops of a name once a call that changes it was signed: the verifier host's cached walk of the name and the mount of its site, so the next load reads the new record.
// It is dropped when the call is signed and again after `NAME_CHANGE_SETTLE_MS`, since a load in between reads the chain before the change is mined and keeps that answer. Electron-free.

/** How long after the signature the names are dropped a second time: a few blocks, long enough for the change to be mined. Provisional: the integration that sent the change is the one that knows when it was seen. */
export const NAME_CHANGE_SETTLE_MS = 30_000
/** The most names one call drops: a call carries a few. */
const MAX_NAMES = 8

export interface NameForgetting {
  /** Drops what is kept of one name; it never throws, and a failure is nothing to the call that was signed. */
  readonly forget: (name: string) => void
  /** Sets a timer, as `setTimeout` does; the timer must not keep the process alive. */
  readonly later?: (run: () => void, ms: number) => void
}

const unrefLater = (run: () => void, ms: number): void => { setTimeout(run, ms).unref() }

/** The function the sign flow tells the names a signed call carries (`SignFlowDeps.nameChanged`). */
export function nameChangeForgetter (forgetting: NameForgetting): (names: readonly string[]) => void {
  const later = forgetting.later ?? unrefLater
  return (names) => {
    const each = [...new Set(names)].filter((name) => name !== '').slice(0, MAX_NAMES)
    const drop = (): void => {
      for (const name of each) {
        try {
          forgetting.forget(name)
        } catch (error) {
          console.error('[wallet] what was kept of a changed name could not be dropped:', error)
        }
      }
    }
    if (each.length === 0) return
    drop()
    later(drop, NAME_CHANGE_SETTLE_MS)
  }
}

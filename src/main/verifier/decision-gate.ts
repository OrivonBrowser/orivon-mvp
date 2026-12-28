// The first request a session makes for a name on the integration path is stamped before Chromium connects, and only a name a front decided as the
// verifier's may carry the verifier's marks: with no decision yet that request would go out unmarked and be read as the shared identity's. The gate
// has the front decide first: it opens a connection to the host (which the session's front answers by asking the name chain), and waits until the decision
// is recorded or the front noted why it refused; where no front could be asked, it does not wait. Pure over the calls it is handed; the Electron-bound wiring is in `partition-stamp.ts`.

/** The longest a request waits for its host's first decision: a name chain may take seconds, and a connection waits as long. */
export const DECISION_WAIT_MS = 30_000
/** How often the record is read while waiting. */
const POLL_MS = 25
/** How long after a wait ended with no decision the same host is let through without waiting: a refused host would otherwise cost every request the wait. */
const GIVEN_UP_MS = 10_000

/** Whether a front can decide `host`: the root-dot spelling and an empty label are refused by every front, so no decision ever follows them. */
export const canBeDecided = (host: string): boolean => !host.startsWith('.') && !host.endsWith('.') && !host.includes('..')

export interface DecisionGateDeps {
  /** Has the front the session's setting names for `host` decide it, by asking it for a connection; resolves when the front answered or the attempt failed, and with `false` when no front was asked, so that no decision is coming. */
  readonly connect: (session: object, host: string) => Promise<boolean | void>
  /** Whether a front noted a refusal for `host`, which no decision follows. */
  readonly refused: (host: string) => boolean
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
}

export interface DecisionGate {
  /** `decided()` after the front has had its turn: at once when a decision stands, else once one does, a refusal is noted or the wait ends. */
  readonly settle: <Decision>(session: object, host: string, decided: () => Decision | undefined) => Promise<Decision | undefined>
  /** Whether a front noted a refusal of `host`: a wait that ended with no decision and no refusal is one a front never answered. */
  readonly refused: (host: string) => boolean
  /** How many hosts `session` holds a give-up for, each let through without a wait for `GIVEN_UP_MS`. */
  readonly givenUp: (session: object) => number
}

export function createDecisionGate (deps: DecisionGateDeps): DecisionGate {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? (async (ms: number) => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) })
  const waiting = new WeakMap<object, Map<string, Promise<void>>>()
  const gaveUp = new WeakMap<object, Map<string, number>>()
  const forget = <Value>(map: WeakMap<object, Map<string, Value>>, session: object): Map<string, Value> => {
    let own = map.get(session)
    if (own === undefined) { own = new Map(); map.set(session, own) }
    return own
  }
  const sweep = (gave: Map<string, number>): void => {
    const at = now()
    for (const [key, since] of gave) if (at - since >= GIVEN_UP_MS) gave.delete(key)
  }
  return {
    refused: deps.refused,
    givenUp: (session) => gaveUp.get(session)?.size ?? 0,
    settle: async (session, host, decided) => {
      const standing = decided()
      if (standing !== undefined) return standing
      const key = host.toLowerCase()
      const gave = forget(gaveUp, session)
      const at = gave.get(key)
      if (at !== undefined && now() - at < GIVEN_UP_MS) return undefined
      const own = forget(waiting, session)
      let wait = own.get(key)
      if (wait === undefined) {
        wait = (async () => {
          const until = now() + DECISION_WAIT_MS
          if (await deps.connect(session, host).catch(() => undefined) === false) return
          while (decided() === undefined && !deps.refused(host) && now() < until) await sleep(POLL_MS)
          if (decided() === undefined) { sweep(gave); gave.set(key, now()) }
        })().finally(() => { own.delete(key) })
        own.set(key, wait)
      }
      await wait
      return decided()
    }
  }
}

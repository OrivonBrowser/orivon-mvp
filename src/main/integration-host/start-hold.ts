// What the start of a host waits for before the pool takes it (`host-pool.ts`): work that must have ended first, because a host that starts before
// it would run without what it restores. A wait has no bound, so it says in the log that it lasts. No Electron.

/** A hold still standing after this long is said in the log, and again every `AGAIN_MS`. */
const FIRST_SAY_MS = 5_000
const AGAIN_MS = 30_000

export interface StartHold {
  /** Holds every start asked from now on until `until` settles, beside any hold already standing. */
  readonly hold: (until: Promise<unknown>, what: string) => void
  /**
   * Calls `go` once every hold has ended, in the order asked, and in the same tick when none stands. Once a hold has rejected, `go` is never
   * called again and `refused` answers, with why.
   */
  readonly after: <T>(go: () => Promise<T>, refused: (why: string) => T) => Promise<T>
}

export function createStartHold ({ log, now }: { readonly log?: ((message: string) => void) | undefined, readonly now: () => number }): StartHold {
  let gate: Promise<string | undefined> | undefined
  let pending = 0
  let failed: string | undefined
  /** When the first start that waits now was asked. */
  let waitingSince: number | undefined

  return {
    hold: (until, what) => {
      const since = now()
      let timer: ReturnType<typeof setTimeout>
      const say = (ms: number): void => {
        timer = setTimeout(() => {
          log?.(`[integration-host] starts of hosts have been held ${String(Math.round(now() - since))} ms for ${what}`)
          say(AGAIN_MS)
        }, ms)
        timer.unref?.()
      }
      say(FIRST_SAY_MS)
      pending += 1
      const own = until.then(() => {}, () => { failed ??= what }).then(() => {
        clearTimeout(timer)
        pending -= 1
        if (pending === 0) {
          if (waitingSince !== undefined) log?.(`[integration-host] a start waited ${String(Math.round(now() - waitingSince))} ms for ${what}`)
          waitingSince = undefined
          if (failed === undefined) gate = undefined
        }
      })
      const before = gate
      gate = Promise.all([before, own]).then(() => failed)
    },
    after: async (go, refused) => {
      if (gate === undefined) return await go()
      if (pending > 0) waitingSince ??= now()
      const why = await gate
      return why === undefined ? await go() : refused(`it waited for ${why}, which failed, so it would run with none of what that restores`)
    }
  }
}

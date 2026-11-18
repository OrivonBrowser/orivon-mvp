// Runs one piece of work after another, in the order asked: the installs and removals of a profile never overlap. A piece of work that has to wait for
// the person gives its turn up for the wait (`outside`) and takes a new one, behind whatever queued meanwhile, when the person has answered.

/** What a piece of work is handed: the way to wait without holding the turn. */
export interface Turn {
  /** Runs `wait` with the turn given up, so a removal or an install queued meanwhile runs; the turn is taken again, in the order asked, before this returns. */
  readonly outside: <T>(wait: () => Promise<T>) => Promise<T>
}

export type Turns = <T>(run: (turn: Turn) => Promise<T>) => Promise<T>

export function createTurns (): Turns {
  let tail: Promise<unknown> = Promise.resolve()
  /** Waits for every turn asked before this one; the result ends this one. */
  const take = async (): Promise<() => void> => {
    const before = tail
    let release = (): void => {}
    tail = new Promise<void>((resolve) => { release = resolve })
    await before
    return release
  }
  return async (run) => {
    let release = await take()
    const turn: Turn = {
      outside: async (wait) => {
        release()
        try {
          return await wait()
        } finally {
          release = await take()
        }
      }
    }
    try {
      return await run(turn)
    } finally {
      release()
    }
  }
}

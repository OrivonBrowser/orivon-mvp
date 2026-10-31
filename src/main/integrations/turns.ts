// Runs one piece of work after another, in the order asked: the installs and removals of a profile never overlap.

export type Turns = <T>(run: () => Promise<T>) => Promise<T>

export function createTurns (): Turns {
  let tail: Promise<unknown> = Promise.resolve()
  return async (run) => {
    const result = tail.then(run)
    tail = result.catch(() => undefined)
    return await result
  }
}

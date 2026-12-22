// Shared by the entries of ./e2e-node-missing-modules.test.ts, each bundled against the shim into the page of a fixture app of its own:
// how a step reports what it answered or why it threw, and how it waits for state. A case waits for an event, and never for a
// stretch of the clock.

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
export type Outcome<T> = T | { error: string }

/** What a refused call threw, or what a promise rejected with, as far as a program tells one failure from another. */
export interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

export async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try {
    return await step()
  } catch (error) {
    return { error: String((error as Error)?.stack ?? error) }
  }
}

export function failureOf (error: unknown): Failure {
  const { name, code, message } = error as { name: string, code?: string, message: string }
  return { name, code, message }
}

export function failed (step: () => unknown): Failure | 'returned' {
  try {
    step()
    return 'returned'
  } catch (error) {
    return failureOf(error)
  }
}

export async function rejected (step: () => Promise<unknown>): Promise<Failure | 'resolved'> {
  try {
    await step()
    return 'resolved'
  } catch (error) {
    return failureOf(error)
  }
}

/** Resolves on the next turn of the event loop after every callback queued so far has run. */
export const turn = async (): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, 1) })

/** Resolves once `ready` says so, asking after each turn: a wait on state, never on a stretch of the clock. */
export async function until (ready: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 5000; i++) {
    if (ready()) return
    await turn()
  }
  throw new Error(`${label} never happened`)
}

/** The global each page of the spec sets: every group runs in a page of its own, so one name does. */
export const PAGE_GLOBAL = 'missingModulesE2e'

/** What a page script reports to the test: the answers of one group, or the error that ended it. */
export function publish<T> (run: () => Promise<T>): void {
  ;(globalThis as unknown as Record<string, { run: () => Promise<T | { error: string }> }>)[PAGE_GLOBAL] = {
    run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
  }
}

// A copy at the person's pinning service of what the node's page announced: the page counts each announce a site's call ended with (the report door, `./node-report/publish-section.ts`), which carries no content id, and
// this side, told that the count grew, finds the roots the sites announce by asking `published` as each of them (what a site asks for itself, which lists only its own) and asks the service, as the browser's own call
// (`keep` is the browser's alone), to keep each one it holds nothing of. Only a call the gate let through reaches the page, so nothing is copied for a folder the person declined. A person with no service set is asked
// nothing and so is the service: the first look is whether one is set. No grant is widened: the page never hears of the service, `keep` stays the browser's, and what is sent is a folder the node already announces to
// every peer. Nothing here can fail a call: the announce was answered when the page counted it. One pass at a time; a count that grows while one runs makes one more. Not tied to Electron.
import type { PinState, PinningService } from '../../../main/announce/pin-port.js'

/** The most principals one pass asks, and how long it takes in all: a person with more sites is read the next time the count grows. */
export const MOST_CALLERS = 256
export const PASS_MS = 60_000
/** How long after a copy was asked for a root it is not asked for again, whatever the service says: a service that queued it is still taking it. */
export const ASK_AGAIN_MS = 60_000
/** The states at the service that need a copy asked for: nothing held, and a copy that failed once is asked for again at the next pass. */
const WANTED: readonly PinState[] = ['none', 'failed']

export interface PinAfterPublishDeps {
  readonly service: Pick<PinningService, 'name' | 'keep' | 'states'>
  /** The principals that may have announced something: the sites the browser knows. */
  readonly callers: () => readonly string[]
  /** The roots `caller` announces now, as the caller itself would list them. Rejects when it cannot be told. */
  readonly announced: (caller: string, signal: AbortSignal) => Promise<readonly string[]>
  readonly now?: () => number
  readonly log?: (line: string) => void
}

export interface PinAfterPublish {
  /** The page counted an announce more than before. Never rejects. */
  readonly counted: () => void
  /** Resolves when the pass under way, and the one it queued, ended: for a test. */
  readonly settled: () => Promise<void>
}

export function createPinAfterPublish (deps: PinAfterPublishDeps): PinAfterPublish {
  const now = deps.now ?? Date.now
  const log = deps.log ?? (() => {})
  /** When a copy of each root was last asked for. */
  const asked = new Map<string, number>()
  let running: Promise<void> | undefined
  let again = false

  async function pass (): Promise<void> {
    const signal = AbortSignal.timeout(PASS_MS)
    // No service is no work: not one site is listed for it.
    if (await deps.service.name().catch((): undefined => undefined) === undefined) return
    const roots = new Set<string>()
    for (const caller of deps.callers().slice(0, MOST_CALLERS)) {
      if (signal.aborted) break
      for (const root of await deps.announced(caller, signal).catch((): readonly string[] => [])) roots.add(root)
    }
    if (roots.size === 0 || signal.aborted) return
    const held = await deps.service.states([...roots], signal)
    for (const root of roots) {
      const state = held.get(root)?.state
      const before = asked.get(root)
      if (state === undefined || !WANTED.includes(state) || (before !== undefined && now() - before < ASK_AGAIN_MS)) continue
      asked.set(root, now())
      await deps.service.keep(root, [], signal)
    }
    // What was asked of a root that is gone from every list is forgotten, so the map stays as small as what is announced.
    for (const root of asked.keys()) if (!roots.has(root)) asked.delete(root)
  }

  function start (): void {
    running = pass().catch((error: unknown) => { log(`[ipfs-pin] a copy was not asked for: ${error instanceof Error ? error.message : String(error)}`) }).finally(() => {
      running = undefined
      if (again) { again = false; start() }
    })
  }

  return {
    counted: () => {
      if (running === undefined) start()
      else again = true
    },
    settled: async () => { while (running !== undefined) await running }
  }
}

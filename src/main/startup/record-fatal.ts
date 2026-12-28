// What the browser does when an error ends the process, called by `start.ts` through `index.ts` (startup/fatal-exit.ts waits for what it returns).
import { recordFatal as recordFatalCrash } from '../diagnostics/diagnostics-runner.js'
import { x11VulkanStartAborted } from '../graphics/x11-vulkan-runner.js'
import { runBeforeQuit } from '../registry.js'
import { subsystems } from '../subsystems.js'

/** What the first error that ended the process recorded and stopped; every later error is handed the same. */
let stopping: Promise<void> | undefined

/**
 * The crash record the next start offers a report for (an error of Orivon's own is not the WebGPU-on-X11 switches' doing, so a start it ends does not count against them), then the one
 * quit work an error that ends the process still does: the integration hosts' views closed and kept from opening again, which `app.exit` would leave alive. The first error is the one
 * recorded: a second, while the process ends, is handed the first one's stop and records nothing.
 */
export function recordFatal (kind: string, error: unknown): Promise<void> {
  if (stopping === undefined) {
    record(kind, error)
    stopping = stopIntegrationHosts()
  }
  return stopping
}

function record (kind: string, error: unknown): void {
  x11VulkanStartAborted()
  recordFatalCrash(kind, error)
}

async function stopIntegrationHosts (): Promise<void> {
  await runBeforeQuit(subsystems.filter((subsystem) => subsystem.name === 'integration-host'))
}

/** The crash record of a start that threw. It stops nothing: with a window on screen the browser goes on (`start-failed.ts`), and its integrations with it. */
export function recordFailedStart (error: unknown): void {
  record('a failed start', error)
}

/** What a start that threw with no window stops before the process ends, as any error that ends it does. */
export function stopAfterFailedStart (): Promise<void> {
  stopping ??= stopIntegrationHosts()
  return stopping
}

export interface CriticalEndDeps {
  /** Tells the person the start failed. */
  readonly show: () => void
  /** Ends the process once `stopping` has settled (`createFatalExit`). */
  readonly end: (stopping: Promise<void>) => void
}

/**
 * A critical subsystem failed and the start ends: recorded and stopped as any error that ends the process is, then said to the person, then the process ends once what was stopped
 * has settled. The integration hosts of a tail that was already running are alive here, and `app.exit` with one alive can end in a segmentation fault (startup/fatal-exit.ts).
 */
export function endStartAtCritical (message: string, deps: CriticalEndDeps): void {
  const stopped = recordFatal('critical subsystem failed', new Error(message))
  deps.show()
  deps.end(stopped)
}

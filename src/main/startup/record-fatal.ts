// What the browser does when an error ends the process, called by `start.ts` through `index.ts` (startup/fatal-exit.ts waits for what it returns).
import { recordFatal as recordFatalCrash } from '../diagnostics/diagnostics-runner.js'
import { x11VulkanStartAborted } from '../graphics/x11-vulkan-runner.js'
import { runBeforeQuit } from '../registry.js'
import { subsystems } from '../subsystems.js'

/**
 * The crash record the next start offers a report for (an error of Orivon's own is not the WebGPU-on-X11 switches' doing, so a start it ends does not count against them), then the one
 * quit work an error that ends the process still does: the integration hosts' views closed and kept from opening again, which `app.exit` would leave alive.
 */
export async function recordFatal (kind: string, error: unknown): Promise<void> {
  x11VulkanStartAborted()
  recordFatalCrash(kind, error)
  await runBeforeQuit(subsystems.filter((subsystem) => subsystem.name === 'integration-host'))
}

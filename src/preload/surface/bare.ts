// `orivon.bare`'s page-facing bridge closures (provisional), split out of ./orivon.ts under code-guidelines.md Rule 2 as
// ./net.ts is: the control calls and the port delivery are wired here, the per-worker state machine is
// ../ports/bare-worker.ts's, and the main world builds the five web streams over what comes out (./main-world-socket.ts).

import type { BarePaths } from '../../contracts/index.js'
import { createBareWorkerBridge } from '../ports/bare-worker.js'
import type { BareWorkerDescriptor } from '../ports/bare-worker.js'
import { call, TIMEOUT_MS } from './control-call.js'
import type { MainWorldBareWorkerBridge } from './main-world-bridges.js'
import { socketBridge } from './net.js'

/** The build's pinned runtime (electron.vite.config.ts's `define`, from scripts/build/bare-pinned.ts); absent in a unit run. */
declare const __ORIVON_BARE_PINNED__: { readonly version: string, readonly targets: readonly string[] } | undefined

/** `orivon.bare.versions`: a plain value the page has as it loads, null where no runtime is pinned for this system. */
export function readBareVersions (): { readonly bare: string } | null {
  if (typeof __ORIVON_BARE_PINNED__ === 'undefined') return null
  const { version, targets } = __ORIVON_BARE_PINNED__
  return targets.includes(`${process.platform}-${process.arch}`) ? { bare: version } : null
}

/**
 * `orivon.bare.run`: the control call, then the four ports it names. The arguments go to the broker as the page gave
 * them, and the broker refuses what is not a string entry and a list of strings.
 */
export async function bareRunBridge (entry: string, args?: readonly string[]): Promise<MainWorldBareWorkerBridge> {
  const descriptor = await call<BareWorkerDescriptor>('bare.run', args === undefined ? { entry } : { entry, args }, TIMEOUT_MS.bareRun)
  try {
    const [ipc, stdin, stdout, stderr] = await Promise.all([
      socketBridge.waitForPort(descriptor.streams.ipc),
      socketBridge.waitForPort(descriptor.streams.stdin),
      socketBridge.waitForPort(descriptor.streams.stdout),
      socketBridge.waitForPort(descriptor.streams.stderr)
    ])
    return createBareWorkerBridge({
      descriptor,
      ports: { ipc, stdin, stdout, stderr },
      call,
      timeouts: { awaitExit: TIMEOUT_MS.bareExit, close: TIMEOUT_MS.bareClose, kill: TIMEOUT_MS.metadata }
    })
  } catch (error) {
    // The broker started the process the moment it replied: if a port never arrives, nothing else tells it to stop.
    call('bare.close', { id: descriptor.id }, TIMEOUT_MS.bareClose).catch(() => {})
    throw error
  }
}

export async function barePathsBridge (): Promise<BarePaths> {
  return await call<BarePaths>('bare.paths', undefined, TIMEOUT_MS.bareRun)
}

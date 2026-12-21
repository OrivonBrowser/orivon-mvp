// `orivon.bare`'s page-facing bridge closures (provisional), split out of ./orivon.ts under code-guidelines.md Rule 2 as
// ./net.ts is: the control calls and the port delivery are wired here, the per-worker state machine is
// ../ports/bare-worker.ts's, and the main world builds the five web streams over what comes out (./main-world-socket.ts).

import { ipcRenderer } from 'electron'
import { BARE_VERSIONS_CHANNEL } from '../../main/channels.js'
import type { BarePaths } from '../../contracts/index.js'
import { createBareWorkerBridge } from '../ports/bare-worker.js'
import type { BareWorkerDescriptor } from '../ports/bare-worker.js'
import { call, TIMEOUT_MS } from './control-call.js'
import type { MainWorldBareWorkerBridge } from './main-world-bridges.js'
import { socketBridge } from './net.js'

/**
 * The pinned runtime's versions, asked of main once as the page loads: a build knows them without touching the disk, and
 * `orivon.bare.versions` is a plain value, never a promise. Anything but `{ bare: string }` is no runtime.
 */
export function readBareVersions (): { readonly bare: string } | null {
  try {
    const reply = ipcRenderer.sendSync(BARE_VERSIONS_CHANNEL) as { readonly bare?: unknown } | null
    return reply !== null && typeof reply === 'object' && typeof reply.bare === 'string' ? { bare: reply.bare } : null
  } catch {
    return null
  }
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

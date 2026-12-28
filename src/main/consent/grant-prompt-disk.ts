// The words an fs row adds for an app that declares no storage quota: nothing limits what it writes, and the
// person is told so where they are asked.
import type { CapabilityKind, Manifest } from '../../contracts/index.js'
import type { CapabilityGrantSummary } from './grant-prompt-connect.js'

export const NO_DISK_LIMIT_NOTE = 'It does not say how much disk space it needs, so nothing limits what it can write.'

export function withDiskNote (summary: CapabilityGrantSummary, capability: CapabilityKind, manifest: Manifest): CapabilityGrantSummary {
  if (capability !== 'fs' || manifest.capabilities.fs?.quotaBytes !== undefined) return summary
  return { ...summary, explanation: NO_DISK_LIMIT_NOTE }
}

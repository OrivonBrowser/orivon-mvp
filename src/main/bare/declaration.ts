// What an app's manifest says about its worker, read from the manifest the broker holds. The broker already refused a
// manifest with a malformed `bare.worker`; this reads it again by shape, since a gate that starts a program trusts no earlier one.
import type { WorkerDeclaration } from './worker-host.js'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** `capabilities.bare.worker` of `manifest`: its pack folder and the entries that may be started; undefined when the manifest declares none. */
export function workerDeclarationOf (manifest: unknown): WorkerDeclaration | undefined {
  if (!isRecord(manifest) || !isRecord(manifest['capabilities']) || !isRecord(manifest['capabilities']['bare'])) return undefined
  const worker = manifest['capabilities']['bare']['worker']
  if (!isRecord(worker)) return undefined
  const { pack, entries } = worker
  if (typeof pack !== 'string' || !Array.isArray(entries) || !entries.every((entry): entry is string => typeof entry === 'string')) return undefined
  return { pack, entries }
}

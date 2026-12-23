// What the integrations registry's list, read as a file, says of installed tunnels, for the one-time record of which the shared tunnel key stands for.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Principal } from '../../broker/policy/principal.js'
import { isBuildTunnel } from './tunnel-keys.js'

const recordOf = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** Recorded as the shared key's integration when nothing says which one it was: no tunnel answers to it, so what is kept under the key is refused, whatever is added later. */
export const NO_TUNNEL: Principal = 'integration:none'

/**
 * The integration the shared key stands for, by the registry's list beside `path`: the tunnel a person added that is on, when there is exactly one. `NO_TUNNEL` when there is none (it was removed, or is off) or
 * several, since the build that used the key had one on at a time and the list does not say which of these it was. The build's own tunnel has a key of its own and is never it. Undefined when the list cannot be read now.
 */
export function sharedTunnelBeside (path: string): Principal | undefined {
  let raw: string
  try {
    raw = readFileSync(join(dirname(path), 'integrations', 'installed.json'), 'utf8')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? NO_TUNNEL : undefined
  }
  try {
    const listed = recordOf(JSON.parse(raw))?.entries
    if (!Array.isArray(listed)) return undefined
    const on = listed.map(recordOf).flatMap((entry) => entry?.type === 'tunnel' && entry.state === 'on' && typeof entry.principal === 'string' && !isBuildTunnel(entry.principal) ? [entry.principal] : [])
    return on.length === 1 ? on[0] : NO_TUNNEL
  } catch {
    return undefined
  }
}

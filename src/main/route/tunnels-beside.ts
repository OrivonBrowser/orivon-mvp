// What the integrations registry's list, read as a file, says of installed tunnels, for the one-time record of which the shared tunnel key stands for.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const recordOf = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** Recorded as the shared key's integration when it could stand for any of several tunnels: no tunnel answers to it, so what is kept under it is refused. */
export const NO_TUNNEL = 'integration:none'

/** What the registry's list beside `path` says of installed tunnels: the active one (null for none) and whether it lists any; undefined when the list cannot be read now. */
export function tunnelsBeside (path: string): { readonly active: string | null, readonly any: boolean } | undefined {
  let raw: string
  try {
    raw = readFileSync(join(dirname(path), 'integrations', 'installed.json'), 'utf8')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { active: null, any: false } : undefined
  }
  try {
    const listed = recordOf(JSON.parse(raw))?.entries
    if (!Array.isArray(listed)) return undefined
    const tunnels = listed.map(recordOf).filter((entry) => entry?.type === 'tunnel' && typeof entry.principal === 'string')
    const principal = tunnels.find((entry) => entry?.state === 'on')?.principal
    return { active: typeof principal === 'string' ? principal : null, any: tunnels.length > 0 }
  } catch {
    return undefined
  }
}

// The order the installers of `window.orivon` run in, in one synchronous stretch before any page script: each of
// these, then installOrivon (./main-world-socket.ts), which removes the slot they filled. A failed one is followed by
// releaseSurfaceBuilders, so no script finds a half-filled slot. README.md's Design notes.
import { installSurfaceAttribution } from './main-world-attribution.js'
import { installSurfaceErrors } from './main-world-errors.js'
import { installSurfaceFiles } from './main-world-files.js'
import { installSurfaceSockets } from './main-world-sockets.js'
import type { OrivonLimits } from './main-world-bridges.js'

/** Dependency order: the first makes the slot, the rest read it. */
export const SURFACE_BUILDERS: ReadonlyArray<(limits: OrivonLimits, target?: object, attributeCallers?: boolean) => void> = [
  installSurfaceErrors, installSurfaceSockets, installSurfaceFiles, installSurfaceAttribution
]

/** SERIALISED into the main world like the installers. */
export function releaseSurfaceBuilders (
  target: object = typeof window === 'undefined' ? {} : window
): void {
  // A property some earlier script made undeletable is not one of ours.
  try { delete (target as Record<symbol, unknown>)[Symbol.for('orivon.surface-builders')] } catch { /* nothing of ours to remove */ }
}

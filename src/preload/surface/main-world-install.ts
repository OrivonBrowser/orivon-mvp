// The order the installers of `window.orivon` run in, in one synchronous stretch before any page script: each of
// these, then installOrivon (./main-world-socket.ts), which removes the slot they filled. A failed one is followed by
// releaseSurfaceBuilders, so no script finds a half-filled slot. README.md's Design notes.
import { installSurfaceAttribution } from './main-world-attribution.js'
import { installSurfaceBare } from './main-world-bare.js'
import { installSurfaceCodeStream } from './main-world-code-stream.js'
import { installSurfaceErrors } from './main-world-errors.js'
import { installSurfaceFetch } from './main-world-fetch.js'
import { installSurfaceFetchBody } from './main-world-fetch-body.js'
import { installSurfaceFiles } from './main-world-files.js'
import { installSurfaceIdentity } from './main-world-identity.js'
import { installSurfacePay } from './main-world-pay.js'
import { installSurfaceSockets } from './main-world-sockets.js'
import { installSurfaceUdp } from './main-world-udp.js'
import { installSurfaceUse } from './main-world-use.js'
import { installSurfaceValues } from './main-world-values.js'
import type { OrivonLimits } from './main-world-bridges.js'

type SurfaceInstaller = (limits: OrivonLimits, target?: object, attributeCallers?: boolean) => void

/** Dependency order: the first makes the slot, the rest read it. */
export const SURFACE_BUILDERS: readonly SurfaceInstaller[] = [
  installSurfaceErrors, installSurfaceSockets, installSurfaceUdp, installSurfaceFiles, installSurfaceAttribution,
  installSurfaceValues, installSurfaceCodeStream, installSurfaceUse, installSurfaceIdentity, installSurfacePay,
  installSurfaceBare, installSurfaceFetchBody, installSurfaceFetch
]

/** The child host's: all but `orivon.fetch`, which rejects `unavailable` there. */
export const CHILD_SURFACE_BUILDERS: readonly SurfaceInstaller[] = SURFACE_BUILDERS.filter((install) => install !== installSurfaceFetchBody && install !== installSurfaceFetch)

/** SERIALISED into the main world like the installers. */
export function releaseSurfaceBuilders (
  target: object = typeof window === 'undefined' ? {} : window
): void {
  // A property some earlier script made undeletable is not one of ours.
  try { delete (target as Record<symbol, unknown>)[Symbol.for('orivon.surface-builders')] } catch { /* nothing of ours to remove */ }
}

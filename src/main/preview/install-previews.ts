// Puts the pieces of the preview feature together for the main process: the rules over the surface over the browser's windows. Called
// once, with the window registry and the two reads of the node the rules ask of.

import { webContents } from 'electron'
import type { BuiltinVerifier } from '../standards/builtin-providers/environment.js'
import type { WindowRegistry } from '../shell/window-registry.js'
import { createPreviewHost } from './preview-host.js'
import type { PreviewAccess } from './preview-ports.js'
import { createPreviewSurface } from './preview-surface.js'

export function createPreviews (windows: Pick<WindowRegistry, 'findTab' | 'focused'>, verifier: Pick<BuiltinVerifier, 'verifierIpfsGet' | 'verifierIpfsPins'>): PreviewAccess {
  const surface = createPreviewSurface({ windows, contentsOf: (id) => webContents.fromId(id) })
  const { open, inspect, inspectFolder } = createPreviewHost({ pins: verifier.verifierIpfsPins, get: verifier.verifierIpfsGet, surface })
  return Object.assign(async (ask: Parameters<typeof open>[0]) => await open(ask), { inspect, inspectFolder })
}

// Which origins the standing look at the integrations of a site passes over. Electron-free: whether a tunnel carries an origin comes in as a function.
import { isUnpackedOrigin } from '../../integrations/unpacked-origin.js'

/**
 * The origins no look and no check is made of: one the person routed through a tunnel, where nothing is asked of the network for it, and a folder loaded as an integration,
 * which no site publishes and which lies under a name that never resolves, so there is nothing to look at and nobody to ask.
 */
export function integrationWatchPaused (isRouted: (origin: string) => boolean): (origin: string) => boolean {
  return (origin) => isRouted(origin) || isUnpackedOrigin(origin)
}

// Which origins the standing look at the integrations of a site passes over. Electron-free.
import { isUnpackedOrigin } from '../../integrations/unpacked-origin.js'

/**
 * The origins no look and no check is made of: a folder loaded as an integration, which no site publishes and which lies under a name that never resolves, so there is nothing to look at and nobody
 * to ask. A site on a tunnel is looked at like any other: its files, its name and its publisher are read by the route the site itself takes (`../route/own-requests.ts`), so the look goes through
 * the tunnel, or is not made when the tunnel is down.
 */
export const integrationWatchPaused = (origin: string): boolean => isUnpackedOrigin(origin)

// Where the offering sites' bundles are kept below a profile folder: one folder for each site, named by the hash of its origin.
import { join } from 'node:path'
import { originHash } from '../../broker/grants/origin-hash.js'
import { INTEGRATIONS_DIR } from './stored-file.js'

/** Below the profile's `integrations/`. */
export const BUNDLES_DIR = 'bundles'

/** The folder that holds the bundles of a profile. */
export const bundlesRoot = (userData: string): string => join(userData, INTEGRATIONS_DIR, BUNDLES_DIR)

/** The folder of the bundle pinned for the integrations a site offers. */
export const bundleFolder = (userData: string, origin: string): string => join(bundlesRoot(userData), originHash(origin))

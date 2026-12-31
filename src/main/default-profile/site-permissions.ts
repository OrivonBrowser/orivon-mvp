// The sites the default profile gives permissions to, read from `site-permissions.json` of its folder. Unlike the bookmarks this is no seed of a new
// profile: it is read at every start, so an existing profile has it too. What a site is given, and when it is asked after all, is `../consent/given-sites.ts`.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Capabilities } from '../../contracts/index.js'

/** One site and what it is given: `capabilities` as the site's own manifest writes them, and the groups of each standard code it may use. */
export interface SitePermissions {
  /** The site as the address bar takes it, with no scheme. */
  readonly address: string
  readonly capabilities: Capabilities
  readonly standards: Readonly<Record<string, readonly string[]>>
}

const FILE_VERSION = 1

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function isSite (value: unknown): value is SitePermissions {
  if (!isObject(value)) return false
  const { address, capabilities, standards } = value
  return typeof address === 'string' && isObject(capabilities) && isObject(standards) &&
    Object.values(standards).every((groups) => Array.isArray(groups) && groups.every((group) => typeof group === 'string'))
}

/** The sites of the file in the default profile's folder `dir`. One that cannot be read gives none, so every site is asked about as any other. */
export function readSitePermissions (dir: string): readonly SitePermissions[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, 'site-permissions.json'), 'utf8'))
    if (!isObject(parsed) || parsed['version'] !== FILE_VERSION || !Array.isArray(parsed['sites']) || !parsed['sites'].every(isSite)) throw new Error('not a list of sites')
    return parsed['sites']
  } catch (error) {
    console.error('[default-profile] the permissions given to sites could not be read, so every site is asked about:', error)
    return []
  }
}

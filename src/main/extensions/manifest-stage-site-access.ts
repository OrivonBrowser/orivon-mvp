// Stage two of the effective manifest: the site-access choice (all sites,
// specific sites, or on click) applied to the host patterns the first stage
// left. A limited extension holds the part of each host permission and each
// content script's matches that a listed site covers, nothing more.
import { isHostPatternLike } from '../../broker/policy/extension-manifest.js'
import type { ExtensionPrefs } from './extension-prefs.js'
import type { ExtensionManifest } from './effective-manifest.js'
import { limitPatterns, siteLimitOf } from './site-access-patterns.js'

function strings (value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/** `host_permissions` for MV3; MV2 has none, so its host patterns are the entries of `permissions` that name one. */
function limitHostPermissions (manifest: ExtensionManifest, sites: readonly string[]): Record<string, unknown> {
  if (manifest['manifest_version'] === 2) {
    if (!Array.isArray(manifest['permissions'])) return {}
    const entries = strings(manifest['permissions'])
    return { permissions: [...entries.filter((entry) => !isHostPatternLike(entry)), ...limitPatterns(entries.filter(isHostPatternLike), sites)] }
  }
  return Array.isArray(manifest['host_permissions']) ? { host_permissions: limitPatterns(strings(manifest['host_permissions']), sites) } : {}
}

function limitContentScripts (manifest: ExtensionManifest, sites: readonly string[]): Record<string, unknown> {
  const scripts = manifest['content_scripts']
  if (!Array.isArray(scripts)) return {}
  const limited: unknown[] = []
  for (const script of scripts) {
    if (typeof script !== 'object' || script === null || !Array.isArray((script as { matches?: unknown }).matches)) {
      limited.push(script)
      continue
    }
    const matches = limitPatterns(strings((script as { matches: unknown }).matches), sites)
    if (matches.length > 0) limited.push({ ...script, matches })
  }
  return { content_scripts: limited }
}

export function applySiteAccessStage (manifest: ExtensionManifest, prefs: ExtensionPrefs): ExtensionManifest {
  const sites = siteLimitOf(prefs.siteAccess)
  if (sites === undefined) return manifest
  return { ...manifest, ...limitHostPermissions(manifest, sites), ...limitContentScripts(manifest, sites) }
}

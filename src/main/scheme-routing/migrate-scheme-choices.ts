// The file an earlier version kept the chosen apps in (`scheme-handlers.json`) moves into the registry of integrations
// once, at the first start that finds it, and is kept beside itself as `scheme-handlers.json.bak`: a browser that goes
// back to that version finds no file, and the copy holds what it would have read. Disposable: plain files under userData.
import { readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { originFromUrl } from '../../broker/policy/origin.js'
import { chooseHandler } from '../integrations/link-scheme-rows.js'
import { isHandableScheme } from '../sessions/external-links.js'
import { handlerName, SchemeChoices } from './scheme-choices.js'
import type { SchemeRegistry } from './scheme-choices.js'

const FILE = 'scheme-handlers.json'
const FILE_VERSION = 1

/** The file is user-writable, so every entry is untrusted: kept only for a scheme a link may go to an app for, under the exact origin the broker would derive. */
export function parseSchemeChoices (raw: string): Map<string, string> {
  const choices = new Map<string, string>()
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return choices
  }
  if (typeof data !== 'object' || data === null) return choices
  const { version, schemes } = data as { version?: unknown, schemes?: unknown }
  if (version !== FILE_VERSION || typeof schemes !== 'object' || schemes === null || Array.isArray(schemes)) return choices
  for (const [scheme, origin] of Object.entries(schemes)) {
    if (isHandableScheme(scheme) && typeof origin === 'string' && originFromUrl(origin) === origin) choices.set(scheme, origin)
  }
  return choices
}

/**
 * Moves the choices of `path` into the registry in one change and sets the file aside. A file that cannot be read is left
 * alone, and so is one whose choices the registry could not keep: the next start tries again. Returns how many choices
 * were moved.
 */
export function migrateSchemeChoices (path: string, registry: SchemeRegistry, now: () => number = Date.now): number {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return 0
  }
  const choices = parseSchemeChoices(raw)
  let moved = 0
  if (choices.size > 0) {
    const result = registry.change((entries) => {
      let current = entries
      moved = 0
      for (const [scheme, origin] of choices) {
        const edit = chooseHandler(current, { scheme, origin, name: handlerName(origin), now: now() })
        if (!edit.ok) continue
        current = edit.entries
        moved += 1
      }
      return { ok: true, entries: current }
    })
    if (!result.ok) {
      console.error(`[scheme-routing] the chosen apps could not be moved into the registry (${result.reason}); they stay in ${FILE}`)
      return 0
    }
  }
  try {
    renameSync(path, `${path}.bak`)
  } catch (error) {
    console.error(`[scheme-routing] ${FILE} could not be set aside:`, error)
  }
  return moved
}

/** The choices of this run: in the registry, after moving an earlier file into it; in memory only for a private session or while no registry is up. */
export function openSchemeChoices (userDataPath: string, isPrivate: boolean, registry: SchemeRegistry | undefined): SchemeChoices {
  if (isPrivate) return new SchemeChoices(null, Date.now, registry)
  if (registry === undefined) {
    console.error('[scheme-routing] the registry of integrations is not up: the chosen apps last until the browser quits')
    return new SchemeChoices(null)
  }
  migrateSchemeChoices(join(userDataPath, FILE), registry)
  return new SchemeChoices(registry)
}

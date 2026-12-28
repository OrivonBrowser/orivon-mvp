// `Manifest.package` (contracts/manifest.ts carries the meaning): how the package an origin offers is described to a
// person. A key of the block this build does not know is skipped, as one of `support` is, so a later Orivon can add one
// without locking out a site an older build installed. That a path is also listed in `assets` is the fetch step's to check.

import { INTEGRATION_LIMITS, PACKAGE_LIMITS } from '../../contracts/index.js'
import type { Integration, PackageInfo } from '../../contracts/index.js'
import { bundlePath, checkId, compact, httpsUrl, optionalText, present } from './integration-values.js'
import { effectiveHosting } from './integrations.js'
import { describeValue, isRecord, reject } from './manifest.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads this list against `PackageInfo`. */
const PACKAGE_INFO_KEYS = ['summary', 'description', 'picture', 'gui', 'guiHost', 'homepage']

export interface PackageRead {
  readonly info: PackageInfo | undefined
  readonly ignored: readonly string[]
}

/**
 * Why `package.guiHost` cannot draw the page: it must name a declaration of this manifest that runs a page of its own, that is neither a dashboard (its page is a tab of its own) nor an AI agent (the floors that
 * ask the person about each call of an agent are the agent's own host's, and a page of the package has none), and `gui` must be a page of its own too. Undefined when it can.
 */
function guiHostProblem (info: PackageInfo, integrations: readonly Integration[]): string | undefined {
  const { guiHost, gui } = info
  if (guiHost === undefined) return undefined
  if (gui === undefined) return 'package.guiHost names the declaration that draws package.gui, which is absent'
  if (integrations.some((declaration) => declaration.type === 'dashboard' && declaration.entry === gui)) return 'package.guiHost cannot be given beside a package.gui that is a dashboard of the manifest: that page is a tab of its own and no declaration draws it'
  const found = integrations.find((declaration) => declaration.id === guiHost)
  if (found === undefined) return `package.guiHost names no integration of this manifest: ${describeValue(guiHost)}`
  if (found.type === 'ai-agent') return `package.guiHost must not name an AI agent: the browser asks the person about each call an agent makes and a page of the package has no such question: ${describeValue(guiHost)}`
  if (found.type === 'dashboard' || effectiveHosting(found) !== 'page' || !('entry' in found) || found.entry === undefined) return `package.guiHost must name an integration that runs a page of its own and is not a dashboard: ${describeValue(guiHost)}`
  return undefined
}

/** The ids of the entries of the manifest's `integrations` that this build did not read, as an unknown type or the field's cap leaves them out: a later Orivon may know them. */
function skippedIds (manifest: Record<string, unknown>, read: readonly Integration[]): ReadonlySet<string> {
  const raw = present(manifest, 'integrations')
  const held = new Set(read.map((declaration) => declaration.id))
  const ids = Array.isArray(raw) ? raw.flatMap((entry: unknown) => isRecord(entry) && typeof entry.id === 'string' && !held.has(entry.id) ? [entry.id] : []) : []
  return new Set(ids)
}

/**
 * `integrations` are the manifest's own, already read; a record read back from the profile (no manifest at hand) is read without them and keeps the member as its manifest had it. A `guiHost` that cannot draw the page
 * refuses a fresh manifest that names an id it does not declare or a declaration of the wrong kind; a name this build skipped, and any name in a manifest an earlier build pinned (`pinned`), is dropped alone with a note, so the
 * rest of the block stays.
 */
export function readPackage (manifest: Record<string, unknown>, integrations?: readonly Integration[], pinned = false): PackageRead {
  const raw = present(manifest, 'package')
  if (raw === undefined) return { info: undefined, ignored: [] }
  if (!isRecord(raw)) reject(`package must be an object, got ${describeValue(raw)}`)
  if (Object.keys(raw).length === 0) reject('package must not be empty when present -- omit the field instead')
  const info = compact({
    summary: optionalText(raw, 'package', 'summary', PACKAGE_LIMITS.summaryLength),
    description: optionalText(raw, 'package', 'description', PACKAGE_LIMITS.descriptionLength, true),
    picture: bundlePath(raw, 'package', 'picture'),
    gui: bundlePath(raw, 'package', 'gui'),
    guiHost: optionalText(raw, 'package', 'guiHost', INTEGRATION_LIMITS.idLength),
    homepage: httpsUrl(raw, 'package', 'homepage')
  })
  const ignored: string[] = []
  if (info.guiHost !== undefined) checkId(info.guiHost as string, 'package.guiHost')
  if (integrations !== undefined && info.guiHost !== undefined) {
    const skipped = !integrations.some((declaration) => declaration.id === info.guiHost) && skippedIds(manifest, integrations).has(info.guiHost as string)
    const problem = skipped ? `package.guiHost names an integration this build skipped: ${describeValue(info.guiHost)}` : guiHostProblem(info as PackageInfo, integrations)
    if (problem !== undefined) {
      if (!pinned && !skipped) reject(problem)
      delete info.guiHost
      ignored.push(`${problem}: ignored`)
    }
  }
  const unknown = Object.keys(raw).filter((key) => !PACKAGE_INFO_KEYS.includes(key))
  return {
    info: Object.keys(info).length === 0 ? undefined : info as PackageInfo,
    ignored: [...ignored, ...unknown.map((key) => `package has a member this build does not know, ${describeValue(key)}: ignored`)]
  }
}

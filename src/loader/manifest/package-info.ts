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
 * `package.guiHost` names a declaration that draws the page: one the manifest holds, that runs a page of its own (a dashboard's page is a tab of its own, and no host draws it), and the member is no
 * more than a name for a page the block has.
 */
function checkGuiHost (info: PackageInfo, integrations: readonly Integration[]): void {
  const { guiHost, gui } = info
  if (guiHost === undefined) return
  if (gui === undefined) reject('package.guiHost names the declaration that draws package.gui, which is absent')
  const found = integrations.find((declaration) => declaration.id === guiHost)
  if (found === undefined) reject(`package.guiHost names no integration of this manifest: ${describeValue(guiHost)}`)
  if (found.type === 'dashboard' || effectiveHosting(found) !== 'page' || !('entry' in found) || found.entry === undefined) reject(`package.guiHost must name an integration that runs a page of its own and is not a dashboard: ${describeValue(guiHost)}`)
}

/** `integrations` are the manifest's own, already read; a record read back from the profile (no manifest at hand) is read without them and keeps the member as its manifest had it. */
export function readPackage (manifest: Record<string, unknown>, integrations?: readonly Integration[]): PackageRead {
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
  if (info.guiHost !== undefined) checkId(info.guiHost as string, 'package.guiHost')
  if (integrations !== undefined) checkGuiHost(info as PackageInfo, integrations)
  const unknown = Object.keys(raw).filter((key) => !PACKAGE_INFO_KEYS.includes(key))
  return {
    info: Object.keys(info).length === 0 ? undefined : info as PackageInfo,
    ignored: unknown.map((key) => `package has a member this build does not know, ${describeValue(key)}: ignored`)
  }
}

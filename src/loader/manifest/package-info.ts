// `Manifest.package` (contracts/manifest.ts carries the meaning): how the package an origin offers is described to a
// person. A key of the block this build does not know is skipped, as one of `support` is, so a later Orivon can add one
// without locking out a site an older build installed. That a path is also listed in `assets` is the fetch step's to check.

import { PACKAGE_LIMITS } from '../../contracts/index.js'
import type { PackageInfo } from '../../contracts/index.js'
import { bundlePath, compact, httpsUrl, optionalText, present } from './integration-values.js'
import { describeValue, isRecord, reject } from './manifest.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads this list against `PackageInfo`. */
const PACKAGE_INFO_KEYS = ['summary', 'description', 'picture', 'gui', 'homepage']

export interface PackageRead {
  readonly info: PackageInfo | undefined
  readonly ignored: readonly string[]
}

export function readPackage (manifest: Record<string, unknown>): PackageRead {
  const raw = present(manifest, 'package')
  if (raw === undefined) return { info: undefined, ignored: [] }
  if (!isRecord(raw)) reject(`package must be an object, got ${describeValue(raw)}`)
  if (Object.keys(raw).length === 0) reject('package must not be empty when present -- omit the field instead')
  const info = compact({
    summary: optionalText(raw, 'package', 'summary', PACKAGE_LIMITS.summaryLength),
    description: optionalText(raw, 'package', 'description', PACKAGE_LIMITS.descriptionLength, true),
    picture: bundlePath(raw, 'package', 'picture'),
    gui: bundlePath(raw, 'package', 'gui'),
    homepage: httpsUrl(raw, 'package', 'homepage')
  })
  const unknown = Object.keys(raw).filter((key) => !PACKAGE_INFO_KEYS.includes(key))
  return {
    info: Object.keys(info).length === 0 ? undefined : info as PackageInfo,
    ignored: unknown.map((key) => `package has a member this build does not know, ${describeValue(key)}: ignored`)
  }
}

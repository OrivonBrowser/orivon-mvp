// What names one shared library: the id a site declares (`lib.<name>@<semver>`) and the SHA-256 of its module. The id says
// what a person reads; the hash says which bytes, so a copy is found by hash and an id never decides what runs.
import type { LibraryIntegration } from '../contracts/index.js'

/** `lib.<name>@<semver>`: the name is lower-case letters, digits and hyphens, the version is three numbers and an optional pre-release. */
export const LIBRARY_ID_PATTERN = /^lib\.([a-z][a-z0-9-]{0,39})@((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?)$/

/** A SHA-256 as lower-case hexadecimal. */
export const SHA256_PATTERN = /^[0-9a-f]{64}$/

/**
 * One copy of a library. `id` is `lib.<name>`, without the version, and `version` is the semver after the `@`; together
 * they are the declared id. `sha256` is the hash of the module's bytes.
 */
export interface LibraryRef {
  readonly id: string
  readonly version: string
  readonly sha256: string
}

/** The declared id, `lib.<name>@<semver>`, split; null when it is not one. */
export function parseLibraryId (declared: string): { readonly id: string, readonly name: string, readonly version: string } | null {
  const match = LIBRARY_ID_PATTERN.exec(declared)
  const name = match?.[1]
  const version = match?.[2]
  return name === undefined || version === undefined ? null : { id: `lib.${name}`, name, version }
}

/** The declared id of `ref`, as a site writes it. */
export function declaredIdOf (ref: Pick<LibraryRef, 'id' | 'version'>): string {
  return `${ref.id}@${ref.version}`
}

/** The copy a library declaration names, or null when its id or its hash is not well formed. */
export function libraryRefOf (declaration: Pick<LibraryIntegration, 'library' | 'hash'>): LibraryRef | null {
  const parsed = parseLibraryId(declaration.library)
  if (parsed === null || !SHA256_PATTERN.test(declaration.hash)) return null
  return { id: parsed.id, version: parsed.version, sha256: declaration.hash }
}

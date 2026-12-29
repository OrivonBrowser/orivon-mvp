// The identifier a Web3 Score provider files one integration under (docs/architecture/web3-score-provider.md section
// Integration identifiers). Pure: a built-in is judged exactly as an installed one is, and which identity an installed
// integration has is `identityOfInstalled`'s to say.
import type { IntegrationType } from '../contracts/index.js'

/** What identifies an integration to a provider. */
export type IntegrationIdentity =
  /** An integration installed with its site's bundle pinned: `bundleHash` as the install record holds it (`sha256:` and 64 hex characters). */
  | { readonly kind: 'pinned', readonly bundleHash: string, readonly declarationId: string }
  /** An integration that is one file pinned by its own hash (a library, an extension, a component): the 64 lower-case hex characters its declaration gives. */
  | { readonly kind: 'file', readonly hash: string }
  /** An integration Orivon ships, by the id of its row (`builtin:<name>`, or `builtin:std-<CODE>` for a standard, whose letters are filed lower case). */
  | { readonly kind: 'builtin', readonly rowId: string }
  /** An integration that is only its declaration (a score provider, a catalogue, a search, a link scheme): the 64 lower-case hex characters of the SHA-256 of the declaration's canonical JSON (`declarationHashOf`). */
  | { readonly kind: 'declaration', readonly hash: string }

const BUNDLE_HASH = /^sha256:([0-9a-f]{64})$/
const FILE_HASH = /^[0-9a-f]{64}$/
/** The broker's declaration id: what an integration's principal accepts. */
const DECLARATION_ID = '[a-z0-9][a-z0-9._-]{0,63}'
const DECLARATION = new RegExp(`^${DECLARATION_ID}$`)
const BUILTIN_ROW = new RegExp(`^builtin:${DECLARATION_ID}$`)
/** A standard's row: the registry writes the code as it is defined, upper case, which no declaration id may hold. */
const STANDARD_ROW = /^builtin:std-[A-Z0-9_]+$/
const INTEGRATION_ID = new RegExp(`^integration:(?:[0-9a-f]{64}#${DECLARATION_ID}|builtin:${DECLARATION_ID}|decl:[0-9a-f]{64})$`)
const FILE_ID = /^sha256:[0-9a-f]{64}$/

/**
 * The identifier an integration is judged under, or undefined for a value that breaks its shape, so it is never looked
 * up. An integration with nothing pinned (a data-only declaration) has no identity here.
 */
export function integrationIdOf (identity: IntegrationIdentity): string | undefined {
  switch (identity.kind) {
    case 'pinned': {
      const bundle = BUNDLE_HASH.exec(identity.bundleHash)
      return bundle !== null && DECLARATION.test(identity.declarationId) ? `integration:${bundle[1] ?? ''}#${identity.declarationId}` : undefined
    }
    case 'file': return FILE_HASH.test(identity.hash) ? `sha256:${identity.hash}` : undefined
    case 'builtin': {
      const row = STANDARD_ROW.test(identity.rowId) ? identity.rowId.toLowerCase() : identity.rowId
      return BUILTIN_ROW.test(row) ? `integration:${row}` : undefined
    }
    case 'declaration': return FILE_HASH.test(identity.hash) ? `integration:decl:${identity.hash}` : undefined
  }
}

/** What an installed integration's record and declaration say of it. */
export interface InstalledIntegration {
  readonly type: IntegrationType
  readonly declarationId: string
  /** `declarationHashOf` of the declaration the person accepted. */
  readonly declarationHash: string | undefined
  /** The site's bundle as the install record holds it (`sha256:` and 64 hex characters), when one was pinned. */
  readonly bundleHash: string | undefined
  /** The `hash` the declaration gives for its own file (a library, an extension, a component or a standard's module). */
  readonly fileHash: string | undefined
  /** Whether the declaration is only data: it is hosted as data and names no file of its own. Such an integration is its declaration, whatever bundle its site pinned. */
  readonly codeless: boolean
}

/**
 * The identity an installed integration is judged under, or undefined when none of its forms is well formed. A library and an
 * extension are their one file, which sites share; one with no code is its declaration, even when its site's bundle was
 * pinned, so its identifier does not depend on what else the install held; any other integration whose site's bundle was pinned is that bundle's, so a
 * component that also names its own file is filed by the bundle; one with only its file is filed by the file; and one with
 * neither is its declaration, which is all of it. A link scheme is not: its links go to the site that offers it, which its
 * declaration does not name, so with no bundle pinned it has no identity.
 */
export function identityOfInstalled (installed: InstalledIntegration): IntegrationIdentity | undefined {
  const own: IntegrationIdentity | undefined = installed.fileHash === undefined ? undefined : { kind: 'file', hash: installed.fileHash }
  const ordered: (IntegrationIdentity | undefined)[] = [
    installed.type === 'library' || installed.type === 'extension' ? own : undefined,
    installed.codeless && installed.declarationHash !== undefined ? { kind: 'declaration', hash: installed.declarationHash } : undefined,
    installed.bundleHash === undefined ? undefined : { kind: 'pinned', bundleHash: installed.bundleHash, declarationId: installed.declarationId },
    own,
    installed.declarationHash === undefined || installed.type === 'link-scheme' ? undefined : { kind: 'declaration', hash: installed.declarationHash }
  ]
  return ordered.find((identity) => identity !== undefined && integrationIdOf(identity) !== undefined)
}

/** Whether `id` is exactly a form `integrationIdOf` writes, so a value that breaks it is never looked up. */
export function isIntegrationId (id: string): boolean {
  return INTEGRATION_ID.test(id) || FILE_ID.test(id)
}

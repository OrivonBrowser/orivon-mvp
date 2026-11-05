// The identifier a Web3 Score provider files one integration under (docs/architecture/web3-score-provider.md section
// Integration identifiers). Pure: which of these an integration has is the caller's to say, and a built-in is judged
// exactly as an installed one is.

/** What identifies an integration to a provider. */
export type IntegrationIdentity =
  /** An integration installed with its site's bundle pinned: `bundleHash` as the install record holds it (`sha256:` and 64 hex characters). */
  | { readonly kind: 'pinned', readonly bundleHash: string, readonly declarationId: string }
  /** An integration that is one file pinned by its own hash (a library, an extension, a component): the 64 lower-case hex characters its declaration gives. */
  | { readonly kind: 'file', readonly hash: string }
  /** An integration Orivon ships, by the id of its row (`builtin:<name>`). */
  | { readonly kind: 'builtin', readonly rowId: string }

const BUNDLE_HASH = /^sha256:([0-9a-f]{64})$/
const FILE_HASH = /^[0-9a-f]{64}$/
/** The broker's declaration id: what an integration's principal accepts. */
const DECLARATION_ID = '[a-z0-9][a-z0-9._-]{0,63}'
const DECLARATION = new RegExp(`^${DECLARATION_ID}$`)
const BUILTIN_ROW = new RegExp(`^builtin:${DECLARATION_ID}$`)
const INTEGRATION_ID = new RegExp(`^integration:(?:[0-9a-f]{64}#${DECLARATION_ID}|builtin:${DECLARATION_ID})$`)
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
    case 'builtin': return BUILTIN_ROW.test(identity.rowId) ? `integration:${identity.rowId}` : undefined
  }
}

/** Whether `id` is exactly a form `integrationIdOf` writes, so a value that breaks it is never looked up. */
export function isIntegrationId (id: string): boolean {
  return INTEGRATION_ID.test(id) || FILE_ID.test(id)
}

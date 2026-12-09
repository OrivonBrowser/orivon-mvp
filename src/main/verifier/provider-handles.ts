// The short handle a provider goes by when the verifier host is told of it, and the registry row behind a handle. A name resolver's reply names the providers its own reads were made
// through (`provedBy`), and the host carries those handles to the page's evidence; the host never learns a provider's id, which can be far longer than a message from it may carry.
// A handle is made from the id alone, so it is the same whenever it is made. Main maps a handle back to a row by reading the providers of the codes a resolver reads through now,
// so the handle of a provider that has since gone reads nothing, which the evidence holds as a provider nobody rated (`code-call-answerer.ts`, `resolver-rows.ts`).

import { createHash } from 'node:crypto'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { installedNodeName } from '../../protocols/resolution/records.js'
import type { ProviderTable } from '../standards/standard-router.js'

export interface ProviderHandlesDeps {
  /** The standards' provider table; undefined until the standards exist. */
  readonly providers: () => Pick<ProviderTable, 'providersFor'> | undefined
  /** The codes a name resolver's reads go through: the providers of these are the ones a handle may stand for. */
  readonly codes: readonly string[]
  /** How a provider id becomes its handle. Absent: a hash of the id, made of lower case letters and digits. */
  readonly handle?: (providerId: string) => string
}

export interface ProviderHandles {
  /** The handle a provider goes by, the same for a provider no longer in the table, which `rowOf` then answers nothing for. */
  readonly handleOf: (provider: string) => string
  /** The registry row and the name of the provider behind a handle, for the rating that holds a page to the provider that proved its name. Nothing for a handle no provider holds now, or that two do. */
  readonly rowOf: (handle: string) => { readonly row: string, readonly name: string } | undefined
  /** Whether any provider answers one of the codes now. */
  readonly serving: () => boolean
}

/** The registry row a provider id stands for: `<origin>#<declarationId>` for an installed integration, the id itself for a row Orivon ships. */
export function rowOfProvider (providerId: string): string {
  const parsed = parsePrincipal(providerId)
  return parsed?.kind === 'integration' ? `${parsed.origin}#${parsed.declarationId}` : providerId
}

const hashedHandle = (id: string): string => `n${createHash('sha256').update(id).digest('hex').slice(0, 12)}`

export function createProviderHandles (deps: ProviderHandlesDeps): ProviderHandles {
  const handleOf = deps.handle ?? hashedHandle
  const held = (): ReadonlyArray<{ readonly id: string, readonly name: string }> => {
    const table = deps.providers()
    return table === undefined ? [] : deps.codes.flatMap((code) => table.providersFor(code))
  }
  return {
    handleOf,
    rowOf (handle) {
      const matching = new Map<string, string>()
      for (const provider of held()) if (handleOf(provider.id) === handle) matching.set(provider.id, provider.name)
      if (matching.size !== 1) return undefined
      const [[id, name]] = [...matching] as [[string, string]]
      return { row: rowOfProvider(id), name: installedNodeName(name) }
    },
    serving: () => held().length > 0
  }
}

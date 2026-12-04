// Whether the load behind a mounted site was one Orivon checked: the one rule the verifier host applies when it says so on a page's document and
// the shell applies when it records a grant against the load.

import type { ServedFrom } from './providers.js'
import { provenResolverOf, unprovenSourceOf } from './records.js'
import type { PointerStep } from './records.js'

/** `checked`: the bytes were checked against hashes the name gave. A load that was not says over which transport: only a plain HTTP server is `unchecked-http`. */
export type LoadedUnder = 'checked' | 'unchecked-https' | 'unchecked-http'

/** What `loadedUnderOf` reads of a load: a mounted site has both. */
export interface LoadFacts {
  readonly servedFrom?: ServedFrom | undefined
  readonly pointers: readonly PointerStep[]
}

/** The Ethereum node or the installed name resolver that said where the name points without proving it, when the first hop came from one. */
export function unprovenFirstHop (pointers: readonly PointerStep[]): string | undefined {
  const first = pointers[0]
  return first?.step === 'contenthash' ? unprovenSourceOf(first.provenance) : undefined
}

/** The installed name resolver that said it proved where the name points, when the first hop came from one that did. */
export function provenFirstResolver (pointers: readonly PointerStep[]): string | undefined {
  const first = pointers[0]
  return first?.step === 'contenthash' ? provenResolverOf(first.provenance) : undefined
}

/**
 * Whether the bytes were checked against hashes the name gave (a web server's files were not) and the first pointer was not a node's word that it cannot
 * prove. Every unchecked source other than a plain HTTP server reads as the stricter `unchecked-https`.
 */
export function loadedUnderOf (load: LoadFacts): LoadedUnder {
  const checks = load.servedFrom?.checks
  if (checks !== 'unchecked' && checks !== 'unprotected' && unprovenFirstHop(load.pointers) === undefined) return 'checked'
  return load.servedFrom?.source === 'http' ? 'unchecked-http' : 'unchecked-https'
}

/** The values of a header that carries a `LoadedUnder`; anything else is no answer. */
export function parseLoadedUnder (value: string | undefined): LoadedUnder | undefined {
  return value === 'checked' || value === 'unchecked-https' || value === 'unchecked-http' ? value : undefined
}

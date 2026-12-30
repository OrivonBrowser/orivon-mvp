// The endings Unstoppable Domains sells that no DNS serves, by the chain its registry holds their names on (`endings.json`, cut from its public list by
// `scripts/data/unstoppable-endings/`).
import file from './endings.json' with { type: 'json' }

/** The chains a name's home may be. */
export type HomeChain = 'polygon' | 'base' | 'sonic' | 'solana'

const HOME = new Map<string, HomeChain>((['polygon', 'base', 'sonic', 'solana'] as const).flatMap((chain) => file.chains[chain].map((ending): [string, HomeChain] => [ending, chain])))

/** Every ending served, without its dot, in the order of the alphabet. */
export const ENDINGS: readonly string[] = [...HOME.keys()].sort()

/** The chain that holds the names under `ending` (no dot); undefined for an ending this resolver does not serve. */
export const homeOf = (ending: string): HomeChain | undefined => HOME.get(ending)

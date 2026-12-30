// The cut itself, with no network: Unstoppable Domains' list of endings in, the resolver's file out.

/** The chain each word of the list stands for. A word that is not here stops the cut: an ending on a chain the resolver cannot read must be decided, never dropped. */
const CHAINS = { POL: 'polygon', BASE: 'base', SOL: 'solana', SONIC: 'sonic' }
/** Unstoppable Domains' own ending for its tests: nobody holds a name under it. */
const FOR_TESTS = 'udtest'
/** What a URL's last label may be: one of digits alone is read as an IP address, so no address can hold a name under it. */
const ADDRESSABLE = /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/

/**
 * The file for `list`, the body of `supported_tlds`. Left out: what another naming service resolves (`DNS`, `ENS`), what the internet's root zone
 * holds whatever the list says, the ending for tests, and an ending no URL can hold, which is named in `noAddress`.
 * @param {{ tlds: string[], meta: Record<string, { namingService: string, registrationBlockchain: string }> }} list
 * @param {ReadonlySet<string>} rootZone
 */
export function cut (list, rootZone) {
  const chains = Object.fromEntries(Object.values(CHAINS).map((chain) => [chain, []]))
  const noAddress = []
  for (const ending of [...new Set(list.tlds.map((each) => each.toLowerCase()))].sort()) {
    const meta = list.meta[ending]
    if (meta === undefined) throw new Error(`the list says nothing of .${ending}`)
    if (meta.namingService !== 'UNS' || rootZone.has(ending) || ending === FOR_TESTS) continue
    if (!ADDRESSABLE.test(ending)) { noAddress.push(ending); continue }
    const chain = CHAINS[meta.registrationBlockchain]
    if (chain === undefined) throw new Error(`.${ending} is on ${meta.registrationBlockchain}, which the resolver does not read`)
    chains[chain].push(ending)
  }
  return { chains, noAddress }
}

const all = (file) => [...Object.values(file.chains).flat(), ...file.noAddress]

/** What `next` holds that `held` does not, and the reverse; an ending that moved to another chain is in both. */
export function differences (held, next) {
  const chainOf = (file) => new Map([...Object.entries(file.chains).flatMap(([chain, endings]) => endings.map((ending) => [ending, chain])), ...file.noAddress.map((ending) => [ending, ''])])
  const [before, after] = [chainOf(held), chainOf(next)]
  return { added: all(next).filter((ending) => before.get(ending) !== after.get(ending)), gone: all(held).filter((ending) => before.get(ending) !== after.get(ending)) }
}

// Whether the browser holds the person's choice of servers for a chain, as a private window held to Nym holds them: such a window asks Orivon's servers only, through the tunnel, because an
// address with a key in it would tie the window's lookups to the person's account. The browser says so through the values its host is lent (`../../../main/integration-host/host-offer.ts`):
// one text naming the chains it holds, answered at `OFFER_VALUES` to the page's own fetch, in the hidden page and in the package's own page, which share the host's session. A host that is
// lent none answers 404, which is a choice nobody holds. Anything the page cannot read is read as held, since a key is never sent to a server on a guess. Pure: the fetch is handed in.
import { OFFER_VALUES } from '../../../integrations/host-offer-wire.js'
import { ORIVON_SERVERS, SERVER_CHAINS } from './servers.js'
import type { ServerChain, ServerSettings } from './servers.js'

/** The name of the lent text that holds the choices: the chains, one word each, apart by a space. */
export const HELD_VALUE = 'helios-held'

/** What the package's page says in place of saving, and above its forms, while the choice of servers is held. */
export const HELD_WORDS = "This private window goes through Nym and asks Orivon's servers only: your own servers cannot be set here."

/** How the page asks its own host: the page's `fetch` over a path of its own origin. */
export type ValuesFetch = (path: string) => Promise<Pick<Response, 'status' | 'json'>>

/** The text a host that holds the choices of `chains` is lent. */
export const heldText = (chains: readonly ServerChain[]): string => chains.join(' ')

/** The chains a lent text holds; every chain for a text that is not made of chains. */
export function chainsOfText (text: unknown): ReadonlySet<ServerChain> {
  if (typeof text !== 'string') return new Set(SERVER_CHAINS)
  const words = text.split(' ').filter((word) => word !== '')
  return words.every((word) => SERVER_CHAINS.includes(word as ServerChain)) ? new Set(words as ServerChain[]) : new Set(SERVER_CHAINS)
}

/**
 * The chains whose choice is held now. A host that is lent no values answers 404 and holds none; a host that is lent them and says none are held holds none; a refusal, a failure, a body that is not
 * the values or a text that is not chains holds every chain. Never rejects.
 */
export async function heldChains (ask: ValuesFetch): Promise<ReadonlySet<ServerChain>> {
  const all = new Set(SERVER_CHAINS)
  try {
    const answer = await ask(OFFER_VALUES)
    if (answer.status === 404) return new Set()
    if (answer.status !== 200) return all
    const { values } = (await answer.json() ?? {}) as { values?: unknown }
    if (typeof values !== 'object' || values === null || Array.isArray(values)) return all
    const text = (values as Record<string, unknown>)[HELD_VALUE]
    return text === undefined ? new Set() : chainsOfText(text)
  } catch {
    return all
  }
}

/** The choice a client of `chain` is started on: Orivon's where the browser holds it, whatever the storage holds, else the person's. */
export const choiceUnder = (held: ReadonlySet<ServerChain>, chain: ServerChain, stored: ServerSettings): ServerSettings => held.has(chain) ? ORIVON_SERVERS : stored

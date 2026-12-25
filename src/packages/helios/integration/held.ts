// Whether the browser holds the person's choice of servers for a chain, as a private window held to a tunnel holds them: such a window asks Orivon's servers only, through the tunnel, because an
// address with a key in it would tie the window's lookups to the person's account. The browser says so through the values its host is lent (`../../../main/integration-host/host-offer.ts`):
// one text naming the chains it holds, answered at `OFFER_VALUES` to the hidden page's own fetch. A host that is lent none answers 404, which is a choice nobody holds. Anything the hidden page
// cannot read is read as held for that start, since a key is never sent to a server on a guess, and nothing kept changes on it. The hidden page keeps what it learned in the storage it shares with the package's own page (`keepHeld`), which reaches
// nothing and reads it there (`readHeld`). Pure: the fetch and the storage are handed in.
import { OFFER_VALUES } from '../../../integrations/host-offer-wire.js'
import { ORIVON_SERVERS, SERVER_CHAINS, settingsKeyOf } from './servers.js'
import type { ServerChain, ServerSettings } from './servers.js'

/** The name of the lent text that holds the choices: the chains, one word each, apart by a space. */
export const HELD_VALUE = 'helios-held'

/** Where the hidden page keeps the chains whose choice the browser holds, for the package's page to read: the text `heldText` makes, empty while none is held. */
export const HELD_KEY = 'helios.held'

/** What the package's page says in place of saving, and above its forms, while the choice of servers is held. */
export const HELD_WORDS = "This private window goes through one tunnel and asks Orivon's servers only: your own servers cannot be set here."

/** How the page asks its own host: the page's `fetch` over a path of its own origin. */
export type ValuesFetch = (path: string) => Promise<Pick<Response, 'status' | 'json'>>

/** The text a host that holds the choices of `chains` is lent. */
export const heldText = (chains: readonly ServerChain[]): string => chains.join(' ')

/** The chains a lent text names; `undefined` for a text that is not made of chains. */
function wordsOfText (text: unknown): ReadonlySet<ServerChain> | undefined {
  if (typeof text !== 'string') return undefined
  const words = text.split(' ').filter((word) => word !== '')
  return words.every((word) => SERVER_CHAINS.includes(word as ServerChain)) ? new Set(words as ServerChain[]) : undefined
}

/** The chains a lent text holds; every chain for a text that is not made of chains. */
export function chainsOfText (text: unknown): ReadonlySet<ServerChain> {
  return heldChains(wordsOfText(text))
}

/**
 * The chains the host says are held, or `undefined` when it cannot be read: a refusal, a failure, a body that is not the values or a text that is not chains. A host that is lent no values answers 404
 * and holds none. Never rejects.
 */
export async function heldAnswer (ask: ValuesFetch): Promise<ReadonlySet<ServerChain> | undefined> {
  try {
    const answer = await ask(OFFER_VALUES)
    if (answer.status === 404) return new Set()
    if (answer.status !== 200) return undefined
    const { values } = (await answer.json() ?? {}) as { values?: unknown }
    if (typeof values !== 'object' || values === null || Array.isArray(values)) return undefined
    const text = (values as Record<string, unknown>)[HELD_VALUE]
    return text === undefined ? new Set() : wordsOfText(text)
  } catch {
    return undefined
  }
}

/** The chains a client started now takes as held: the host's answer, else every chain. */
export const heldChains = (answer: ReadonlySet<ServerChain> | undefined): ReadonlySet<ServerChain> => answer ?? new Set(SERVER_CHAINS)

/** The choice a client of `chain` is started on: Orivon's where the browser holds it, whatever the storage holds, else the person's. */
export const choiceUnder = (held: ReadonlySet<ServerChain>, chain: ServerChain, stored: ServerSettings): ServerSettings => held.has(chain) ? ORIVON_SERVERS : stored

/**
 * Keeps in the storage the chains the browser said it holds (never a guess), and takes away the choice kept for each of them: a held chain keeps nothing of the person's, whatever once wrote it. A storage that refuses is left as it
 * is, since the client is started on Orivon's servers for a held chain in any case (`choiceUnder`).
 */
export function keepHeld (storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, held: ReadonlySet<ServerChain>): void {
  const text = heldText(SERVER_CHAINS.filter((chain) => held.has(chain)))
  try {
    if (storage.getItem(HELD_KEY) !== text) storage.setItem(HELD_KEY, text)
    for (const chain of held) if (storage.getItem(settingsKeyOf(chain)) !== null) storage.removeItem(settingsKeyOf(chain))
  } catch {
    // Nothing more can be done for a storage that refuses.
  }
}

/** The chains the hidden page last said are held; none before it has said, since the client of a held chain never asks the person's servers whatever the page showed. */
export function readHeld (storage: Pick<Storage, 'getItem'>): ReadonlySet<ServerChain> {
  try {
    const text = storage.getItem(HELD_KEY)
    return text === null ? new Set() : chainsOfText(text)
  } catch {
    return new Set()
  }
}

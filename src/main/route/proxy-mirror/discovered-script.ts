// The proxy script a computer finds by itself (DHCP, or `wpad` in its DNS domain), found the same way: where the settings say to look for a script
// (also while Chromium answers the ordinary addresses DIRECT, since a script may proxy only some hosts),
// each address `discover` names is fetched in turn, direct, and the first that loads and is a
// script is held for the mirror to copy as it copies a script the settings name. Nothing here knows how an address is made or fetched: both are
// handed in. A search is a guess, so a failure finds nothing and says nothing but a word.

import type { NameRouting } from './name-routing.js'
import { leftToComputer } from './name-routing.js'
import type { MirrorProbe } from './mirror-status.js'
import type { ScriptBase } from './name-script.js'
import type { WpadSource } from './discovery-sources.js'
import type { SystemSettings } from './settings-source.js'
import { within } from '../within.js'

/** How long a script found is used before the search is made again, whatever else is the same. */
export const DISCOVER_EVERY_MS = 30 * 60_000
/** The least time between two searches that a move of the network, a copy that does not agree with Chromium, or a script not found again, starts. */
export const DISCOVER_RECHECK_MS = 60_000
/** How long one address may hold the search: shorter than Chromium waits for a script, since most addresses of a search lead nowhere. */
export const CANDIDATE_MS = 5_000
/** After this long in all, no further address is asked. */
export const SEARCH_BUDGET_MS = 20_000
/** How long reading the computer's DHCP options and domain may take. */
const SOURCE_MS = 10_000
/** A script held that is not found again at this many searches in a row is dropped. */
const MOST_MISSES = 3

/** Chromium refuses a text that does not hold this word as not being a script (`LooksLikePacScript`), and goes on to the next source. */
const LOOKS_LIKE_SCRIPT = 'FindProxyForURL'

export interface DiscoveredScriptDeps {
  readonly discover?: WpadSource | undefined
  readonly fetchScript?: ((url: string) => Promise<string>) | undefined
  readonly log?: ((line: string) => void) | undefined
}

export interface DiscoveredScript {
  /** What a composed script is made from where the script found is the computer's own answer, or undefined while none is held. */
  base: () => ScriptBase | undefined
  /**
   * Follows one pass of the mirror. Where the settings are a search for a script (`detect`) and Chromium has answered (`probe`), searches when it is due:
   * never searched, a move of the network (`moved`: Chromium's answers changed, or the script held did not agree with them) at least `DISCOVER_RECHECK_MS` after the last
   * search, half an hour, or a script held that the last search did not find again. Where the settings are anything else that can be read, forgets. Resolves with whether
   * the script held changed, which is a new input of the pass.
   */
  follow: (kind: SystemSettings['kind'], probe: MirrorProbe, moved: boolean, routing: NameRouting | undefined) => Promise<boolean>
}

/** The host of an address a search may fetch: `http:` with no credential, or undefined. */
function hostOf (address: string): string | undefined {
  try {
    const url = new URL(address)
    return url.protocol === 'http:' && url.username === '' && url.password === '' && url.hostname !== '' ? url.hostname : undefined
  } catch {
    return undefined
  }
}

export function createDiscoveredScript (deps: DiscoveredScriptDeps): DiscoveredScript {
  const { discover, fetchScript } = deps
  let held: { readonly url: string, readonly text: string } | undefined
  let tried: number | undefined
  let misses = 0
  let said: string | undefined

  const say = (outcome: string): void => {
    if (outcome !== said) deps.log?.(`[route] proxy script search: ${outcome}`)
    said = outcome
  }

  const due = (now: number, moved: boolean): boolean => {
    if (tried === undefined) return true
    const since = now - tried
    return since >= DISCOVER_EVERY_MS || ((moved || (held !== undefined && misses > 0)) && since >= DISCOVER_RECHECK_MS)
  }

  /** Each address in turn, until one loads and is a script. A host the router sends anywhere but to the computer's own resolver is never asked about: that would put the name to the computer's DNS. */
  async function look (discoverAddresses: WpadSource, fetchText: (url: string) => Promise<string>, routing: NameRouting): Promise<{ readonly url: string, readonly text: string } | undefined> {
    const started = Date.now()
    const addresses = await within(discoverAddresses(), SOURCE_MS, 'the computer did not say where a proxy script is').catch((): readonly string[] => [])
    const toComputer = leftToComputer(routing)
    for (const url of addresses) {
      if (Date.now() - started >= SEARCH_BUDGET_MS) break
      const host = hostOf(url)
      if (host === undefined || !toComputer(host)) continue
      const text = await within(fetchText(url), CANDIDATE_MS, 'the proxy script took too long').catch(() => undefined)
      if (text?.includes(LOOKS_LIKE_SCRIPT) === true) return { url, text }
    }
    return undefined
  }

  async function search (discoverAddresses: WpadSource, fetchText: (url: string) => Promise<string>, moved: boolean, routing: NameRouting): Promise<boolean> {
    const now = Date.now()
    if (!due(now, moved)) return false
    tried = now
    const found = await look(discoverAddresses, fetchText, routing)
    if (found !== undefined) {
      const changed = found.url !== held?.url || found.text !== held.text
      held = found
      misses = 0
      say('found a script')
      return changed
    }
    say('found none')
    misses += 1
    // A move of the network, or a script that three searches in a row did not find, makes the one held out of date; a search that missed once may have been unlucky.
    if (held === undefined || (!moved && misses < MOST_MISSES)) return false
    held = undefined
    return true
  }

  return {
    base: () => held === undefined ? undefined : { kind: 'script', text: held.text },
    follow: async (kind, probe, moved, routing) => {
      if (discover === undefined || fetchScript === undefined) return false
      if (kind === 'detect') return probe !== 'unsure' && routing !== undefined && await search(discover, fetchScript, moved, routing)
      if (kind === 'unreadable') return false
      const had = held !== undefined
      held = undefined
      tried = undefined
      misses = 0
      return had
    }
  }
}

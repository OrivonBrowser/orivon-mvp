// What an install asks of a data integration before it writes anything: a catalogue whose feed is at a content address and can be read, a search engine whose address can be searched with.
// A Web3 Score provider is asked nothing: it is added as it stands, and its scores are read when a lookup asks for one. A check reads through the function it is handed, bounded by one clock, and never writes.
import type { CatalogueIntegration, SearchIntegration } from '../../contracts/index.js'
import { contentAddress, parseCatalogueFeed } from '../../integrations/catalogue-feed.js'
import { servedFeedUrl } from './catalogue-feed-url.js'
import { searchUrlRejection } from '../../loader/manifest/integration-types.js'
import type { FetchedJson } from '../browsing/score-provider-client.js'
import { badSearch, feedNotContentAddressed, feedUnreadable } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

export type CheckResult = { readonly ok: true } | { readonly ok: false, readonly refusal: RunRefusal }

export interface ProviderCheckDeps {
  /** Reads an address as JSON, wherever it lives (`https`, `ipfs://`, a name), on the route of the site at `origin`: the one that offers what is checked. */
  readonly fetchJson: (url: string, origin: string) => Promise<FetchedJson>
  /** How long a read has to answer. */
  readonly answerMs?: number
}

/** A read has this long to answer: a name still being proved and a slow route both fit, a dead server does not wait longer. */
export const ANSWER_MS = 15_000

const ok: CheckResult = { ok: true }
const refused = (refusal: RunRefusal): CheckResult => ({ ok: false, refusal })

/** `work`, or a refusal once `ms` have passed; the work is left running and its answer dropped. */
async function within (ms: number, work: Promise<CheckResult>, silent: (why: string) => RunRefusal): Promise<CheckResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<CheckResult>((resolve) => { timer = setTimeout(() => { resolve(refused(silent(`nothing answered within ${String(Math.round(ms / 100) / 10)} s`))) }, ms) })
  try {
    return await Promise.race([work, late])
  } catch (error) {
    return refused(silent(`a read ended with an error: ${String(error)}`))
  } finally {
    clearTimeout(timer)
  }
}

/** The feed is at the content identifier of its file and answers as a catalogue (`docs/architecture/catalogue-feed.md`): the only form a feed is ever read in. */
export async function checkCatalogueFeed (declaration: CatalogueIntegration, deps: ProviderCheckDeps, origin: string): Promise<CheckResult> {
  if (!contentAddress(declaration.feed).ok) return refused(feedNotContentAddressed())
  const read = async (): Promise<CheckResult> => {
    const feed = await deps.fetchJson(servedFeedUrl(declaration.feed), origin)
    return feed.kind === 'ok' && parseCatalogueFeed(feed.body).ok ? ok : refused(feedUnreadable())
  }
  return await within(deps.answerMs ?? ANSWER_MS, read(), () => feedUnreadable())
}

/** The engine's address is one a search can be made with: https, or the scheme of an address Orivon opens, by the one rule the manifest reader holds it to. Whether its scheme is served when the engine is searched is asked then, not here. Its address for suggestions is read by the loader as an https address already. */
export function checkSearchTemplate (declaration: SearchIntegration): CheckResult {
  return searchUrlRejection(declaration.url) === null ? ok : refused(badSearch())
}

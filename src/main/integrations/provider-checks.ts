// What an install asks of a data integration before it writes anything: a Web3 Score provider that answers in the format, a
// catalogue whose feed is at a content address and can be read, a search engine whose address can be searched with. A check reads through the
// function it is handed, bounded by one clock, and never writes.
import type { CatalogueIntegration, SearchIntegration, Web3ScoreIntegration } from '../../contracts/index.js'
import { contentAddress, parseCatalogueFeed } from '../../integrations/catalogue-feed.js'
import { servedFeedUrl } from './catalogue-feed-url.js'
import { findEvaluation, parseDescriptor } from '../../trust/score-provider.js'
import type { ScoreSubject } from '../../trust/score-provider.js'
import { searchUrlRejection } from '../../loader/manifest/integration-types.js'
import { providerBase } from '../browsing/score-provider-client.js'
import type { FetchedJson } from '../browsing/score-provider-client.js'
import { badSearch, feedNotContentAddressed, feedUnreadable, providerMalformed, providerSilent } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

export type CheckResult = { readonly ok: true } | { readonly ok: false, readonly refusal: RunRefusal }

export interface ProviderCheckDeps {
  /** Reads an address as JSON, wherever it lives (`https`, `ipfs://`, a name). */
  readonly fetchJson: (url: string) => Promise<FetchedJson>
  readonly isDevEthName: (host: string) => boolean
  /** How long a provider has to answer, all its files together. */
  readonly answerMs?: number
  /** Where the line saying how a provider's check ended goes: the console unless a test says otherwise. */
  readonly log?: (line: string) => void
}

/** A provider has this long to answer: a name still being proved and a slow route both fit, a dead server does not wait longer. */
export const ANSWER_MS = 15_000

const SUBJECTS: readonly ScoreSubject[] = ['website', 'operation', 'integration']
/** The folder a web3-score-manager build puts its files in, under the site that publishes them. */
const PUBLISHED_FOLDER = 'score'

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

function subjectsOf (declaration: Web3ScoreIntegration): readonly ScoreSubject[] {
  const asked = declaration.outputs
  return asked === undefined ? SUBJECTS : SUBJECTS.filter((subject) => asked.includes(subject))
}

async function readProvider (declaration: Web3ScoreIntegration, deps: ProviderCheckDeps): Promise<CheckResult> {
  const typed = providerBase(declaration.address, deps.isDevEthName)
  if (typed === undefined) return refused(providerSilent(`${declaration.address} is not an address Orivon can open`))
  let base = typed
  let described = await deps.fetchJson(`${typed}/provider.json`)
  if (described.kind === 'missing' && !typed.endsWith(`/${PUBLISHED_FOLDER}`)) {
    const inFolder = await deps.fetchJson(`${typed}/${PUBLISHED_FOLDER}/provider.json`)
    if (inFolder.kind !== 'missing') {
      base = `${typed}/${PUBLISHED_FOLDER}`
      described = inFolder
    }
  }
  // A read that could reach no source answers at once, and the check ends with it: only a read that never answers waits for the limit.
  if (described.kind !== 'ok') return refused(providerSilent(described.kind === 'failed' ? described.reason : `${typed}/provider.json does not exist`))
  const descriptor = parseDescriptor(described.body)
  if (descriptor === undefined) return refused(providerSilent(`${base}/provider.json is not a Web3 Score provider description`))
  const bucket = '0'.repeat(descriptor.bucketHexChars)
  for (const subject of subjectsOf(declaration)) {
    const file = await deps.fetchJson(`${base}/${subject}/${bucket}.json`)
    if (file.kind === 'failed') return refused(providerSilent(file.reason))
    // A bucket the provider holds nothing in may be absent; one it serves has to be in the format.
    if (file.kind === 'ok' && findEvaluation(file.body, subject, bucket, '').kind === 'malformed') return refused(providerMalformed(subject))
  }
  return ok
}

/**
 * The provider answers `provider.json` in the Web3 Score format, and one bucket of each output it declares parses. One line says how the check ended and how long it took,
 * so a first start that waited on a provider shows where the time went.
 */
export async function checkScoreProvider (declaration: Web3ScoreIntegration, deps: ProviderCheckDeps): Promise<CheckResult> {
  const began = Date.now()
  const result = await within(deps.answerMs ?? ANSWER_MS, readProvider(declaration, deps), providerSilent)
  const took = `${String(Date.now() - began)} ms`
  const log = deps.log ?? ((line: string) => { console.warn(line) })
  log(result.ok
    ? `[integrations] score provider check of ${declaration.address}: answered in ${took}`
    : `[integrations] score provider check of ${declaration.address}: refused ${result.refusal.code} in ${took}${result.refusal.detail === undefined ? '' : ` (${result.refusal.detail.slice(0, 200)})`}`)
  return result
}

/** The feed is at the content identifier of its file and answers as a catalogue (`docs/architecture/catalogue-feed.md`): the only form a feed is ever read in. */
export async function checkCatalogueFeed (declaration: CatalogueIntegration, deps: ProviderCheckDeps): Promise<CheckResult> {
  if (!contentAddress(declaration.feed).ok) return refused(feedNotContentAddressed())
  const read = async (): Promise<CheckResult> => {
    const feed = await deps.fetchJson(servedFeedUrl(declaration.feed))
    return feed.kind === 'ok' && parseCatalogueFeed(feed.body).ok ? ok : refused(feedUnreadable())
  }
  return await within(deps.answerMs ?? ANSWER_MS, read(), () => feedUnreadable())
}

/** The engine's address is one a search can be made with: https, or the scheme of an address Orivon opens, by the one rule the manifest reader holds it to. Whether its scheme is served when the engine is searched is asked then, not here. Its address for suggestions is read by the loader as an https address already. */
export function checkSearchTemplate (declaration: SearchIntegration): CheckResult {
  return searchUrlRejection(declaration.url) === null ? ok : refused(badSearch())
}

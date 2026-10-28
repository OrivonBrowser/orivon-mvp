// What an install asks of a data integration before it writes anything: a Web3 Score provider that answers in the format, a
// catalogue whose feed can be read, a search engine whose address can be searched with. A check reads through the
// function it is handed, bounded by one clock, and never writes.
import type { CatalogueIntegration, SearchIntegration, Web3ScoreIntegration } from '../../contracts/index.js'
import { findEvaluation, parseDescriptor } from '../../trust/score-provider.js'
import type { ScoreSubject } from '../../trust/score-provider.js'
import { isValidSearchTemplate } from '../browsing/search-engines.js'
import { providerBase } from '../browsing/score-provider-client.js'
import type { FetchedJson } from '../browsing/score-provider-client.js'
import { badSearch, feedUnreadable, providerMalformed, providerSilent } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

export type CheckResult = { readonly ok: true } | { readonly ok: false, readonly refusal: RunRefusal }

export interface ProviderCheckDeps {
  /** Reads an address as JSON, wherever it lives (`https`, `ipfs://`, a name). */
  readonly fetchJson: (url: string) => Promise<FetchedJson>
  readonly isDevEthName: (host: string) => boolean
  /** How long a provider has to answer, all its files together. */
  readonly answerMs?: number
}

/** A provider has this long to answer: a name still being proved and a slow route both fit, a dead server does not wait longer. */
export const ANSWER_MS = 15_000

const SUBJECTS: readonly ScoreSubject[] = ['website', 'operation', 'connection']
/** The folder a web3-score-manager build puts its files in, under the site that publishes them. */
const PUBLISHED_FOLDER = 'score'
const MAX_FEED_ENTRIES = 2000

const ok: CheckResult = { ok: true }
const refused = (refusal: RunRefusal): CheckResult => ({ ok: false, refusal })

/** `work`, or a refusal once `ms` have passed; the work is left running and its answer dropped. */
async function within (ms: number, work: Promise<CheckResult>, silent: RunRefusal): Promise<CheckResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<CheckResult>((resolve) => { timer = setTimeout(() => { resolve(refused(silent)) }, ms) })
  try {
    return await Promise.race([work, late])
  } catch {
    return refused(silent)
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
  if (typed === undefined) return refused(providerSilent())
  let base = typed
  let described = await deps.fetchJson(`${typed}/provider.json`)
  if (described.kind === 'missing' && !typed.endsWith(`/${PUBLISHED_FOLDER}`)) {
    const inFolder = await deps.fetchJson(`${typed}/${PUBLISHED_FOLDER}/provider.json`)
    if (inFolder.kind !== 'missing') {
      base = `${typed}/${PUBLISHED_FOLDER}`
      described = inFolder
    }
  }
  if (described.kind !== 'ok') return refused(providerSilent())
  const descriptor = parseDescriptor(described.body)
  if (descriptor === undefined) return refused(providerSilent())
  const bucket = '0'.repeat(descriptor.bucketHexChars)
  for (const subject of subjectsOf(declaration)) {
    const file = await deps.fetchJson(`${base}/${subject}/${bucket}.json`)
    if (file.kind === 'failed') return refused(providerSilent())
    // A bucket the provider holds nothing in may be absent; one it serves has to be in the format.
    if (file.kind === 'ok' && findEvaluation(file.body, subject, bucket, '').kind === 'malformed') return refused(providerMalformed(subject))
  }
  return ok
}

/** The provider answers `provider.json` in the Web3 Score format, and one bucket of each output it declares parses. */
export async function checkScoreProvider (declaration: Web3ScoreIntegration, deps: ProviderCheckDeps): Promise<CheckResult> {
  return await within(deps.answerMs ?? ANSWER_MS, readProvider(declaration, deps), providerSilent())
}

const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The feed answers as a catalogue: a format mark and a bounded list of entries that each name an address and a name. */
export async function checkCatalogueFeed (declaration: CatalogueIntegration, deps: ProviderCheckDeps): Promise<CheckResult> {
  const read = async (): Promise<CheckResult> => {
    const feed = await deps.fetchJson(declaration.feed)
    if (feed.kind !== 'ok' || !isFields(feed.body)) return refused(feedUnreadable())
    const { format, entries } = feed.body
    if (format !== 'orivon-catalogue/1' || !Array.isArray(entries) || entries.length > MAX_FEED_ENTRIES) return refused(feedUnreadable())
    return entries.every((entry) => isFields(entry) && typeof entry['address'] === 'string' && typeof entry['name'] === 'string') ? ok : refused(feedUnreadable())
  }
  return await within(deps.answerMs ?? ANSWER_MS, read(), feedUnreadable())
}

/** The engine's address is one a search can be made with. Its address for suggestions is read by the loader as an https address already. */
export function checkSearchTemplate (declaration: SearchIntegration): CheckResult {
  return isValidSearchTemplate(declaration.url) ? ok : refused(badSearch())
}

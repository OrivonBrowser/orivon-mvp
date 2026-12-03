// What the Web3 Score providers say of each integration, kept for the rows and pages that show it. A read answers at once from
// what the providers last settled and never waits on a provider: the ask goes on in the background, a few at a time, and a
// redraw is announced when an answer changes what a read would give. Electron-free: the providers, the clock and the announcement
// come in.
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationIdentity } from '../../trust/integration-subject.js'
import { identityOfInstalled, integrationIdOf } from '../../trust/integration-subject.js'
import type { IntegrationKnown, MixedVerdict, MixWarning } from '../../trust/score-mix.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import type { IntegrationScoreReading } from '../diagnostics/diagnostics-facts.js'

/** Why a row has no verdict. `asking`: not answered yet; `no-score`: the providers asked have none for it; `no-answer`: none could be reached; `no-provider`: none is on; `no-identity`: nothing names the row to a provider. */
export type NoVerdict = 'asking' | 'no-score' | 'no-answer' | 'no-provider' | 'no-identity'

export type IntegrationJudgement =
  | ({ readonly kind: 'judged' } & IntegrationKnown)
  /** `warnings`: what the providers that already answered warn of while the first has yet to answer and no level is known; the row's mark keeps the red "!". */
  | { readonly kind: 'none', readonly why: NoVerdict, readonly warnings?: readonly MixWarning[] }

export interface IntegrationVerdicts {
  /** The identity a row is judged under: what its install record or shipped bundle and its declaration name, or the id of its row for code the browser has no bundle of. Undefined when nothing does. */
  readonly identityOf: (entry: IntegrationEntry) => IntegrationIdentity | undefined
  /**
   * What the providers last settled about the row, or why there is nothing; asks no one on the way. A row that is not known
   * to be settled starts an ask in the background, so a later read finds the answer, and `onChange` is told when an answer
   * changed what this read gives.
   */
  readonly judgementOf: (entry: IntegrationEntry) => IntegrationJudgement
  /** The state of every row's verdict for a report: fixed words and numbers, with no name, site or identifier. */
  readonly readings: () => readonly IntegrationScoreReading[]
}

export interface IntegrationVerdictsDeps {
  readonly scores: Pick<MixedScoreClient, 'integrationFor' | 'integrationKnown' | 'integrationWarnings'>
  readonly entries: () => readonly IntegrationEntry[]
  readonly grantOf: (principal: Principal) => IntegrationGrant | undefined
  /** An answer changed what a read gives. Several answers that land together are announced once. */
  readonly onChange: () => void
  readonly now?: () => number
}

/** How many asks run at once: opening a list of many rows must not send the providers a burst. */
const ASKS_AT_ONCE = 4
/** How long answers that land close together are held to be announced as one change. */
const ANNOUNCE_AFTER_MS = 100
/** How often a lookup under way is checked for a change in what a read gives: a provider that answers early is shown without waiting for the slowest. */
const RECHECK_MS = 1000
/** How many rows' last outcomes are remembered, for a report and for the reason a row has no verdict: more than a profile stores rows (1024) and the built-ins together, since a list asks for all of them on each redraw and a row whose outcome was evicted is asked for again. */
const OUTCOMES_KEPT = 2048
/** The most rows a report lists: the ones without a verdict first, since they are what it is asked about. */
export const REPORTED_VERDICTS = 60

/**
 * What an installed integration is filed under, from its declaration, what the declaration hashes to and the bundle its site's files were pinned as (none when nothing was pinned).
 * The one place that says it for a declaration, so the question asked before an install and the row after it read the same verdict.
 */
export function identityOfDeclared (declaration: Integration, declarationHash: string | undefined, bundleHash: string | undefined): IntegrationIdentity | undefined {
  return identityOfInstalled({ type: declaration.type, declarationId: declaration.id, declarationHash, bundleHash, fileHash: declaration.hash, codeless: effectiveHosting(declaration) === 'data' && declaration.hash === undefined })
}

/**
 * What a row is filed under, from its record and declaration; undefined when nothing names it to a provider. Code the browser has no bundle of is
 * the browser's own and is filed under its row. Any row that runs a bundle is filed under that bundle as an installed one is: the bundle its install
 * pinned, or for a shipped one the bundle its build pinned, so one set of files has one identity however it came, and a new release's files start unjudged.
 */
export function identityOfEntry (entry: IntegrationEntry, grantOf: (principal: Principal) => IntegrationGrant | undefined): IntegrationIdentity | undefined {
  // A placeholder gathers nothing and a widget runs as its site: neither is an integration's code to judge.
  if (entry.placeholder === true || entry.widget !== undefined) return undefined
  if (entry.builtIn && entry.principal === undefined) return { kind: 'builtin', rowId: entry.id }
  if (entry.carrier !== undefined) return { kind: 'file', hash: entry.carrier.hash }
  const grant = entry.principal === undefined ? undefined : grantOf(entry.principal)
  const codeless = entry.declaration !== undefined && effectiveHosting(entry.declaration) === 'data' && entry.declaration.hash === undefined
  // A row that is its declaration alone has no files to pin and no grant to hold (a shipped Web3 Score provider): it is filed under its declaration, as an installed copy is.
  const declared = codeless && entry.declaration !== undefined && entry.declarationHash !== undefined ? { type: entry.type, declarationId: entry.declaration.id, declarationHash: entry.declarationHash, bundleHash: undefined } : undefined
  const pinned = entry.bundleHash !== undefined && entry.declaration !== undefined
    ? { type: entry.type, declarationId: entry.declaration.id, declarationHash: entry.declarationHash, bundleHash: entry.bundleHash }
    : grant ?? declared
  if (pinned === undefined) return undefined
  return identityOfInstalled({ type: pinned.type, declarationId: pinned.declarationId, declarationHash: pinned.declarationHash, bundleHash: pinned.bundleHash, fileHash: entry.declaration?.hash, codeless })
}

interface Outcome {
  readonly why: Exclude<NoVerdict, 'asking' | 'no-identity'> | 'judged'
  readonly at: number
  /** The place in the person's order of the provider whose verdict was shown, from 1. */
  readonly lead?: number
  readonly level?: number
}

/** What a finished ask came to: the verdict shown, or why there is none. `pending` cannot happen, since an ask has no wait. */
function outcomeOf (mixed: MixedVerdict, at: number): Outcome {
  const { verdict, mix } = mixed
  if (verdict.status === 'judged') {
    const lead = mix.providers.findIndex((provider) => typeof provider.says === 'object')
    return { why: 'judged', at, ...(lead < 0 ? {} : { lead: lead + 1 }), level: verdict.evaluation.trustlessity.level }
  }
  if (verdict.status === 'off') return { why: 'no-provider', at }
  return { why: verdict.status === 'no-score' ? 'no-score' : 'no-answer', at }
}

/** What an identifier is: the form it is written in says it. */
const filedByOf = (id: string): IntegrationScoreReading['filedBy'] => id.startsWith('integration:builtin:') ? 'builtin' : id.startsWith('integration:decl:') ? 'declaration' : id.startsWith('integration:') ? 'bundle' : 'file'

export function createIntegrationVerdicts (deps: IntegrationVerdictsDeps): IntegrationVerdicts {
  const now = deps.now ?? Date.now
  const outcomes = new Map<string, Outcome>()
  const queued = new Set<string>()
  const waiting: Array<() => Promise<void>> = []
  let running = 0
  let announcing: ReturnType<typeof setTimeout> | undefined

  const identityOf = (entry: IntegrationEntry): IntegrationIdentity | undefined => identityOfEntry(entry, deps.grantOf)

  function announce (): void {
    if (announcing !== undefined) return
    announcing = setTimeout(() => {
      announcing = undefined
      deps.onChange()
    }, ANNOUNCE_AFTER_MS)
    announcing.unref()
  }

  function judgementFor (id: string, identity: IntegrationIdentity): IntegrationJudgement {
    const known = deps.scores.integrationKnown(identity)
    if (known !== undefined) return { kind: 'judged', ...known }
    // No level is known only while the first provider has yet to answer or none judged the row; a warning a later provider gave stands in the first case, since the first can only add to it.
    const warnings = deps.scores.integrationWarnings(identity)
    if (warnings.length > 0) return { kind: 'none', why: 'asking', warnings }
    const outcome = outcomes.get(id)
    return { kind: 'none', why: outcome === undefined || outcome.why === 'judged' ? 'asking' : outcome.why }
  }

  async function ask (id: string, identity: IntegrationIdentity): Promise<void> {
    const asking = deps.scores.integrationFor(identity)
    // Compared with what a read gives while the lookup is under way, since a redraw in the meantime drew that: a first provider that has not answered yet holds back the level, and a later provider's warning must show before it does.
    let drawn = JSON.stringify(judgementFor(id, identity))
    const watch = setInterval(() => {
      const current = JSON.stringify(judgementFor(id, identity))
      if (current !== drawn) { drawn = current; announce() }
    }, RECHECK_MS)
    watch.unref()
    let outcome: Outcome
    try {
      outcome = outcomeOf(await asking, now())
    } catch {
      outcome = { why: 'no-answer', at: now() }
    } finally {
      clearInterval(watch)
    }
    outcomes.delete(id)
    outcomes.set(id, outcome)
    if (outcomes.size > OUTCOMES_KEPT) outcomes.delete(outcomes.keys().next().value as string)
    if (JSON.stringify(judgementFor(id, identity)) !== drawn) announce()
  }

  function pump (): void {
    while (running < ASKS_AT_ONCE) {
      const next = waiting.shift()
      if (next === undefined) return
      running += 1
      next().finally(() => { running -= 1; pump() }).catch((error: unknown) => { console.error('[integrations] a verdict could not be kept:', error) })
    }
  }

  /** One ask for a row at a time, whatever the number of reads: the provider client keeps the files for ten minutes, a failure for one. */
  function enqueue (id: string, identity: IntegrationIdentity): void {
    if (queued.has(id)) return
    queued.add(id)
    waiting.push(async () => { try { await ask(id, identity) } finally { queued.delete(id) } })
    pump()
  }

  return {
    identityOf,
    judgementOf (entry) {
      const identity = identityOf(entry)
      const id = identity === undefined ? undefined : integrationIdOf(identity)
      if (identity === undefined || id === undefined) return { kind: 'none', why: 'no-identity' }
      const judgement = judgementFor(id, identity)
      enqueue(id, identity)
      return judgement
    },
    readings () {
      const seen = new Set<string>()
      const readings = deps.entries().flatMap((entry): IntegrationScoreReading[] => {
        // A declaration that lists several codes has a row for each: one reading says it.
        if (seen.has(entry.id)) return []
        seen.add(entry.id)
        const identity = identityOf(entry)
        const id = identity === undefined ? undefined : integrationIdOf(identity)
        const row = entry.builtIn ? entry.id : 'installed'
        if (identity === undefined || id === undefined) return [{ row, type: entry.type, filedBy: 'none', outcome: 'no-identity' }]
        const outcome = outcomes.get(id)
        const at = outcome === undefined ? {} : { at: `${new Date(outcome.at).toISOString().slice(0, 19)}Z` }
        const known = deps.scores.integrationKnown(identity)
        if (known !== undefined) return [{ row, type: entry.type, filedBy: filedByOf(id), outcome: 'judged', level: known.level, ...(outcome?.lead === undefined ? {} : { lead: outcome.lead }), ...at }]
        return [{ row, type: entry.type, filedBy: filedByOf(id), outcome: outcome === undefined || outcome.why === 'judged' ? 'asking' : outcome.why, ...at }]
      })
      return [...readings.filter((reading) => reading.outcome !== 'judged'), ...readings.filter((reading) => reading.outcome === 'judged')].slice(0, REPORTED_VERDICTS)
    }
  }
}

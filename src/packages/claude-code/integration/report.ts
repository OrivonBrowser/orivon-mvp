// What a bug report states of this package: fixed words and counts, never a path, an account, a model's id or what was said.
import type { ReportFact } from '../../../contracts/index.js'
import type { ClaudeProvider } from './provider.js'
import type { Settings } from './settings.js'

/** A word of a report is at most 48 characters of letters, digits, `.`, `_` and `-`. */
const word = (text: string): string => text.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 48)

export function factsOf (provider: ClaudeProvider, settings: Settings): Record<string, ReportFact> {
  const { counts } = provider
  const check = provider.lastCheck()
  const list = provider.held()
  const facts: Record<string, ReportFact> = {
    login: check === undefined ? 'not-checked' : check.ok ? 'ok' : check.code,
    version: word(check?.version ?? '') || 'unknown',
    plan: check?.ok === true ? check.plan : 'unknown',
    sessions: provider.manager.open(),
    models: list.models.length,
    'models-from': list.source,
    'models-fallback': list.why === '' ? 'none' : list.why,
    // The fallback list is this build's own, so only a detected default is worth stating.
    'default-model': list.source === 'detected' ? word(list.defaultId) : list.source,
    'chosen-model': settings.model() === undefined ? 'default' : 'own',
    'chosen-effort': word(settings.effort() ?? 'default'),
    paid: settings.paid(),
    spent: provider.spentUntil() !== undefined,
    calls: counts.calls,
    'input-tokens': counts.inputTokens,
    'output-tokens': counts.outputTokens,
    'efforts-dropped': counts.effortsDropped,
    'kept-alive': counts.keptAlive,
    'api-retries': counts.apiRetries
  }
  const tables: Array<[string, Readonly<Record<string, number>>]> = [['outcome', counts.outcomes], ['effort', counts.efforts], ['retry', counts.apiRetriesBy], ['refused', counts.sessionsRefused]]
  for (const [prefix, table] of tables) {
    for (const [name, count] of Object.entries(table)) facts[`${prefix}.${name.toLowerCase().replace(/[^a-z0-9.-]/g, '-')}`.slice(0, 48)] = count
  }
  return facts
}

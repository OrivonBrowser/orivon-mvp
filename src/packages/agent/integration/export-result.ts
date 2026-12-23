// How a save as a folder ended, as the panel's bridge to the browser reports it and as the person is told. Counts and words only: the
// browser tallies the outcomes for a bug report, and none of them names a path.

export const EXPORT_OUTCOMES = ['saved', 'cancelled', 'refused', 'failed'] as const
export type ExportOutcome = typeof EXPORT_OUTCOMES[number]

export type ExportResult =
  | { readonly outcome: 'saved', readonly files: number }
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'refused', readonly words: string }
  | { readonly outcome: 'failed', readonly words: string }

const MAX_WORDS = 400

/** The result a bridge returned, or null for anything else: the value crossed a process boundary, so it is read as untrusted. */
export function parseExportResult (value: unknown): ExportResult | null {
  if (typeof value !== 'object' || value === null) return null
  const found = value as Record<string, unknown>
  switch (found.outcome) {
    case 'saved': return typeof found.files === 'number' && Number.isSafeInteger(found.files) && found.files >= 0 ? { outcome: 'saved', files: found.files } : null
    case 'cancelled': return { outcome: 'cancelled' }
    case 'refused':
    case 'failed': return typeof found.words === 'string' && found.words.length <= MAX_WORDS ? { outcome: found.outcome, words: found.words } : null
    default: return null
  }
}

/** What the person is told of the outcome. */
export function exportWords (result: ExportResult | null): string {
  if (result === null) return 'The folder could not be saved. Nothing was written.'
  switch (result.outcome) {
    case 'saved': return `Saved ${String(result.files)} ${result.files === 1 ? 'file' : 'files'} to the folder you chose.`
    case 'cancelled': return 'No folder was chosen, so nothing was saved.'
    case 'refused':
    case 'failed': return result.words
  }
}

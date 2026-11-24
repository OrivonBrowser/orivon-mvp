// The steps the verifier host reports for a load, worded for the screen: once the document has been served, the page stage gains the one
// step only the shell knows about, the browser showing what it was given, and says which of the page's own files it waits for.
import { MAX_STEP_DETAIL, lineOf } from '../../protocols/resolution/progress.js'
import type { LoadStep, LoadSteps, PageFiles } from '../../protocols/resolution/progress.js'
import { bytesText } from '../../protocols/resolution/progress-words.js'

const ORIVON = 'Orivon'
const SHOWING: Pick<LoadStep, 'stage' | 'label' | 'state'> = { stage: 'page', label: 'Showing the page', state: 'running' }

/**
 * What the step says of the files the page asked for after its document, or nothing when it asked for none. The path comes last, so a cut takes it and never the counts.
 * A file its client cancelled (the tab reloaded and asked again) is not one the page asked for as far as a person reads: it is in none of the numbers.
 */
function filesDetail ({ asked: requested, served, failed, cancelled = 0, bytes, waiting }: PageFiles): string | undefined {
  const asked = requested - cancelled
  if (asked <= 0) return undefined
  const files = asked === 1 ? 'file' : 'files'
  const pending = asked - served - failed
  if (pending > 0) return lineOf(`Waiting for ${String(pending)} of ${String(asked)} ${files}${waiting === undefined ? '' : `: ${waiting}`}`, MAX_STEP_DETAIL)
  if (failed === 0) return lineOf(`All ${String(asked)} ${files} fetched (${bytesText(bytes)}); the page is starting up`, MAX_STEP_DETAIL)
  return lineOf(`${String(served)} of ${String(asked)} ${files} fetched, ${String(failed)} failed; the page is starting up`, MAX_STEP_DETAIL)
}

/**
 * `steps`, with "Showing the page" running after them when the load ended well: the cover stays until the page's own document is ready. A load that failed, or goes on, gains nothing.
 * Its line says what the page's own files are doing, by the row that serves them while any is still being sent and by Orivon once they are all fetched.
 */
export function stepsForScreen (steps: LoadSteps): LoadSteps {
  if (steps.ended !== 'loaded') return steps
  const startedMs = steps.steps.reduce((latest, step) => Math.max(latest, step.endedMs ?? step.startedMs), 0)
  const detail = steps.files === undefined ? undefined : filesDetail(steps.files)
  const sending = steps.files !== undefined && steps.files.served + steps.files.failed + (steps.files.cancelled ?? 0) < steps.files.asked
  const by = sending ? steps.steps.findLast((step) => step.stage === 'page')?.by ?? ORIVON : ORIVON
  return { ...steps, steps: [...steps.steps, { ...SHOWING, by, startedMs, ...(detail !== undefined && { detail }) }] }
}

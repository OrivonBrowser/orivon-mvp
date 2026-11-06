// The steps the verifier host reports for a load, worded for the screen: once the document has been served, the page stage gains the one
// step only the shell knows about, the browser showing what it was given.
import type { LoadStep, LoadSteps } from '../../protocols/resolution/progress.js'

const SHOWING: Pick<LoadStep, 'stage' | 'by' | 'label' | 'state'> = { stage: 'page', by: 'Orivon', label: 'Showing the page', state: 'running' }

/** `steps`, with "Showing the page" running after them when the load ended well: the cover stays until the page's own document is ready. A load that failed, or goes on, gains nothing. */
export function stepsForScreen (steps: LoadSteps): LoadSteps {
  if (steps.ended !== 'loaded') return steps
  const startedMs = steps.steps.reduce((latest, step) => Math.max(latest, step.endedMs ?? step.startedMs), 0)
  return { ...steps, steps: [...steps.steps, { ...SHOWING, startedMs }] }
}

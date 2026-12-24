// The steps the screen draws: the ones the verifier host reports for the load, and the stretches only the shell sees, told from what the tab's page
// is doing now (`page-activity.ts`). Before the host has said anything of this navigation the page is being opened; once its document is here, its files are
// coming, or they are all in and its code runs. Every line says what is happening and what it waits for, so the screen never stands on a sentence about the past.
import { MAX_STEP_DETAIL, lineOf } from '../../protocols/resolution/progress.js'
import type { LoadStep, LoadSteps, PageFiles } from '../../protocols/resolution/progress.js'
import { bytesText } from '../../protocols/resolution/progress-words.js'
import type { PageFilesNow, PageNow } from './page-activity.js'

const ORIVON = 'Orivon'
const READING = 'Reading the page'
const RUNNING = 'Running the code of the page'
const ANSWERING = 'Waiting for your answer'
const RUNNING_LABELS: ReadonlySet<string> = new Set([READING, RUNNING, ANSWERING])

/** What the screen knows of the load besides the host's steps. */
export interface ScreenFacts {
  /** The steps are this navigation's own. False for those of the load before it, kept so the stages already done stay drawn while the new load says nothing yet. */
  readonly own: boolean
  /** When the navigation began. */
  readonly openedAt: number
  readonly page: PageNow | undefined
  /** The node an address needs is still starting: the line that says so. */
  readonly connecting?: string | undefined
  /** A question to the person is open over the tab. */
  readonly question?: boolean
}

/** A step as it is worded here; `since`, in epoch milliseconds, is when it began: absent, when the last step ended. */
type Line = Pick<LoadStep, 'stage' | 'by' | 'label'> & { readonly detail: string, readonly since: number | undefined }

/** ` (1.2 MB)`, or nothing when no size is known: an answer out of the browser's own cache may say none. */
const sizeText = (bytes: number): string => bytes > 0 ? ` (${bytesText(bytes)})` : ''
const filesText = (count: number): string => `${String(count)} ${count === 1 ? 'file' : 'files'}`

/** The page's document is not here yet and nobody has said how its load goes. */
function openingLine ({ page, openedAt, connecting }: ScreenFacts): Line {
  const line = (label: string, detail: string): Line => ({ stage: page?.app === undefined ? 'name' : 'page', by: ORIVON, label, detail, since: openedAt })
  if (page?.app === 'saved') return line('Opening the app', 'Reading the copy saved on this computer')
  if (page?.app === 'checked') return line('Opening the app', 'Asking for its page; every file is checked')
  if (connecting !== undefined) return line('Opening the page', connecting)
  return page?.document === 'asked' ? line('Opening the page', 'Asked for the page; waiting for the first answer') : line('Opening the page', 'Getting this tab ready to ask for the page')
}

/** The path comes last in each line, so a cut takes it and never the counts. The column holds about 53 characters: the words that matter are in them. */
function fetchingLine (files: PageFilesNow, waitingFor: string, bytes: number, by: string, since: number | undefined): Line {
  const failed = files.failed === 0 ? '' : `, ${String(files.failed)} did not come`
  return { stage: 'page', by, label: 'Fetching the files of the page', detail: `${String(files.in)} of ${filesText(files.asked)} in${sizeText(bytes)}${failed}; fetching ${waitingFor}`, since }
}

/** Nothing is on its way: the page's own code decides when it is ready, so the line says what that code can be waiting for. */
function runningLine (files: PageFilesNow | undefined, page: PageNow, question: boolean, bytes: number, since: number | undefined): Line {
  const line = (label: string, detail: string): Line => ({ stage: 'page', by: ORIVON, label, detail, since })
  if (question) return line(ANSWERING, 'The page goes on once you answer the question above')
  if (page.asking !== undefined) return line(RUNNING, `The page is asking ${page.asking}`)
  if (files === undefined) return line(READING, 'The page is here; reading which files it needs')
  if (files.lastFailed !== undefined) return line(RUNNING, `Running without ${filesText(files.failed)} that did not come (${files.lastFailed.why}): ${files.lastFailed.file}`)
  if (files.failed > 0) return line(RUNNING, `Running without ${filesText(files.failed)} of ${String(files.asked)} that did not come`)
  return line(RUNNING, `${files.asked === 1 ? 'Its 1 file is' : `All ${filesText(files.asked)} are`} in${sizeText(bytes)}; running its code`)
}

/** The host's counts, for a page whose own requests the browser told nothing of. A file its client cancelled is in none of them. */
function filesOfHost ({ asked, served, failed, cancelled = 0, bytes, waiting }: PageFiles): PageFilesNow | undefined {
  const files = asked - cancelled
  return files <= 0 ? undefined : { asked: files, in: served, failed, bytes, ...(served + failed < files && { waitingFor: waiting ?? 'the rest' }) }
}

function pageLine (steps: LoadSteps | undefined, facts: ScreenFacts, page: PageNow): Line {
  const files = page.files ?? (facts.own && steps?.files !== undefined ? filesOfHost(steps.files) : undefined)
  // The host counts the bytes of a file while it is sent, the browser only once it is whole.
  const bytes = Math.max(files?.bytes ?? 0, facts.own ? steps?.files?.bytes ?? 0 : 0)
  const since = page.documentAt
  if (files?.waitingFor !== undefined) return fetchingLine(files, files.waitingFor, bytes, (facts.own ? steps?.steps.findLast((step) => step.stage === 'page')?.by : undefined) ?? ORIVON, since)
  return runningLine(files, page, facts.question === true, bytes, files?.lastEndedAt ?? since)
}

/**
 * The steps to draw now. A load that goes, or this navigation's own that failed, is the host's to tell. Otherwise the step the shell sees is added after what the
 * host said: the page's files and code once its document is here, and until then the page being opened.
 */
export function stepsForScreen (said: LoadSteps | undefined, facts: ScreenFacts): LoadSteps {
  const steps = said?.steps.length === 0 && said.ended === undefined ? undefined : said
  if (steps !== undefined && (steps.ended === undefined || (steps.ended === 'failed' && facts.own))) return steps
  const { page } = facts
  const base: LoadSteps = steps ?? { startedAt: facts.openedAt, steps: [] }
  const here = page?.document === 'in' || (steps !== undefined && facts.own)
  const { detail: words, since, ...step } = here ? pageLine(steps, facts, page ?? { document: 'in' }) : openingLine(facts)
  const lastEnd = base.steps.reduce((latest, { endedMs, startedMs }) => Math.max(latest, endedMs ?? startedMs), 0)
  const detail = lineOf(words, MAX_STEP_DETAIL)
  const added: LoadStep = { ...step, state: 'running', startedMs: Math.max(lastEnd, (since ?? 0) - base.startedAt), ...(detail !== undefined && { detail }) }
  return { ...base, ended: 'loaded', steps: [...base.steps, added] }
}

/** Whether what `stepsForScreen` words now can change with nothing told: the page's code runs, and a question to the person may open or close over it. */
export function isRunningCode (steps: LoadSteps): boolean {
  const last = steps.steps.at(-1)
  return last?.stage === 'page' && last.by === ORIVON && RUNNING_LABELS.has(last.label)
}

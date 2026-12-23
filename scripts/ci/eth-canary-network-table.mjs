/**
 * The words of the bad-network rows' table (./eth-canary-network.mjs): a row's result, what it took, and how often a
 * repeated row opened.
 */
import { clockHeld } from './eth-canary.mjs'
import { usageNote } from './eth-canary-weak.mjs'

export const nameOf = ({ id, run }) => run === undefined || run === 1 ? id : `${id}.${run}`

/** `opened`, `failed`, `not applied` or `broken` (the spec gave no result, or the clock moved). */
export function verdict (outcome) {
  if (outcome.notApplied !== undefined) return 'not applied'
  if (outcome.error !== undefined || outcome.attempt === undefined || (outcome.clockOffByMs !== undefined && !clockHeld(outcome.clockOffByMs))) return 'broken'
  return outcome.attempt.ok && outcome.proxy?.leak === undefined && outcome.proxy?.round === undefined ? 'opened' : 'failed'
}

const cell = (text) => String(text).replaceAll('|', '\\|').replace(/\s+/g, ' ')
const seconds = (ms) => ms === undefined ? 'never' : `${(ms / 1000).toFixed(1)} s`
const megabytes = (bytes) => (bytes / 1_000_000).toFixed(2)

/**
 * What the light client's own lines and Settings said of how old the blocks it was given were.
 * @param {{ log?: string[], state?: string }} [said]
 */
export function blockAges ({ log = [], state } = {}) {
  const refused = [...new Set(log.flatMap((line) => /newest block the servers gave is (\d+) seconds old/.exec(line)?.[1] ?? []))]
  const produced = /produced ([^.]+)/.exec(state ?? '')?.[1]
  return [refused.length === 0 ? undefined : `refused ${refused.length === 1 ? 'a block' : 'blocks'} ${refused.map((age) => `${age} s`).join(' and ')} old`, produced === undefined ? undefined : `head produced ${produced}`]
    .filter((part) => part !== undefined).join('; ')
}

function cells (outcome) {
  const attempt = outcome.attempt
  if (attempt === undefined) return ['-', '-', '-']
  const { files } = attempt
  const size = files === undefined ? '-' : `${files.arrived}/${files.asked} files, ${megabytes(files.arrivedBytes)} of ${megabytes(files.neededBytes)} MB${files.unsized === 0 ? '' : ` and ${files.unsized} unsized`}${outcome.linkBytes === undefined ? '' : `; link carried ${megabytes(outcome.linkBytes)} MB`}`
  return [seconds(attempt.steps?.readableMs), attempt.ok ? seconds(attempt.ms) : `not in ${(attempt.ms / 1000).toFixed(0)} s`, size]
}

export function table (entries) {
  const lines = entries.map(({ id, run, site, known, outcome }) => {
    const got = verdict(outcome)
    const attempt = outcome.attempt
    const notes = [
      outcome.notApplied, outcome.error,
      outcome.clockOffByMs === undefined || clockHeld(outcome.clockOffByMs) ? undefined : 'the clock did not stay as set',
      known === undefined ? undefined : got === 'opened' ? `known to fail, and it opened this time: the mark stays until it opens repeatedly (${known})` : `known: ${known}`,
      outcome.proxy?.leak,
      outcome.proxy?.round,
      outcome.proxy?.note,
      outcome.slept,
      outcome.blocks,
      outcome.frozen,
      outcome.usage === undefined ? undefined : `${attempt?.steps?.syncedMs === undefined ? '' : `synced ${seconds(attempt.steps.syncedMs)}; `}${usageNote(outcome.usage)}`,
      outcome.deadDials === undefined ? undefined : `dialled with no way there: ${outcome.deadDials.slice(0, 8).map(([address, count]) => `${address} x${count}`).join(', ') || 'nothing'}`,
      got !== 'failed' ? undefined : `page: ${`${attempt.title}. ${attempt.words}`.slice(0, 200)}`,
      got !== 'failed' || !attempt.files?.missing.length ? undefined : `missing: ${attempt.files.missing.slice(0, 6).join(' ')}`
    ].filter((note) => note !== undefined && note !== '')
    return `| ${nameOf({ id, run })} | ${site ?? 'vitalik.eth'} | ${got} | ${cells(outcome).join(' | ')} | ${cell(notes.join('; '))} |`
  })
  const processors = [...new Set(entries.flatMap(({ outcome }) => outcome.usage?.processor ?? []))]
  return `| Row | Site | Result | Readable | Whole | Page's files | Notes |\n|---|---|---|---|---|---|---|\n${lines.join('\n')}\n${processors.length === 0 ? '' : `\nProcessors: ${processors.join('; ')}\n`}${repeats(entries)}`
}

/** How often each repeated row opened, with every time it took: what a before and after of two branches is read from. */
function repeats (entries) {
  const byRow = Map.groupBy(entries, (entry) => entry.id)
  if ([...byRow.values()].every((runs) => runs.length < 2)) return ''
  const lines = [...byRow].map(([id, runs]) => {
    const opened = runs.filter(({ outcome }) => verdict(outcome) === 'opened').length
    const times = (pick) => runs.map(({ outcome }) => pick(outcome)).join(', ')
    return `| ${id} | ${opened}/${runs.length} | ${times((outcome) => cells(outcome)[0])} | ${times((outcome) => cells(outcome)[1])} |`
  })
  return `\n| Row | Opened | Readable | Whole |\n|---|---|---|---|\n${lines.join('\n')}\n`
}

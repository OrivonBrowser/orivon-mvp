/**
 * Judges a start of Orivon against a bare Electron app started on the same machine in the same minutes: the budget for
 * the first window is `max(BUDGET_FLOOR_MS, bare median x factor)`, and an over-budget answer names the stretch between
 * two start-up marks that took the most over its normal share. Pure: the launches are start-launch.mjs's.
 */

/** The goal itself: a first window about a second after the click. No machine is held to less. */
export const BUDGET_FLOOR_MS = 1000
/** The installed deb on GitHub's Linux runners (release.yml): Orivon took 2.1 to 2.8 times the bare app on three of them. */
export const BUDGET_FACTOR_PACKAGE = 4
/** The build from source under test (e2e-start-budget.test.ts): 2.4 to 2.6 times the bare app on a runner, so this holds a loaded machine. */
export const BUDGET_FACTOR_SOURCE = 6
/** A normal start sits at this much of its budget or less; the normal time of a stretch is its share of that. */
export const NORMAL_OF_BUDGET = 0.75

/** The stretches between marks up to the window shown: the mark that ends each, what it starts at, and its normal share, from the Release runs' records on GitHub's Linux runners. */
export const STRETCHES = [
  { from: 'process creation', to: 'entry', share: 0.17 },
  { from: 'entry', to: 'launched', share: 0.005 },
  { from: 'launched', to: 'bootStart', share: 0.155 },
  { from: 'bootStart', to: 'appReady', share: 0.1 },
  { from: 'appReady', to: 'firstWindowStart', share: 0.22 },
  { from: 'firstWindowStart', to: 'windowShown', share: 0.35 }
]

export function median (values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return Math.round(sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2)
}

/** A record's marks with the creation time's error (`skewMs`) taken off; undefined when a mark the judge needs is missing. */
function marksOf (record, skewMs) {
  const skew = record?.base === 'process-creation' ? Math.max(0, skewMs) : 0
  const marks = {}
  for (const { to } of STRETCHES) {
    const at = record?.marks?.[to]
    if (typeof at !== 'number') return undefined
    marks[to] = Math.max(0, at - skew)
  }
  return marks
}

/** The three hooks that run before the window with the highest median, as `name (phase) N ms`. */
function slowestHooks (records) {
  const found = new Map()
  for (const record of records) {
    // The line's shape (`{phase: {name: ms}}`); hooks of the tail after the window do not hold it up.
    for (const phase of ['beforeReady', 'afterReady']) {
      for (const [name, ms] of Object.entries(record.hooks?.[phase] ?? {})) {
        const key = `${name} (${phase})`
        found.set(key, [...(found.get(key) ?? []), ms])
      }
    }
  }
  return [...found].map(([name, values]) => ({ name, ms: median(values) })).sort((a, b) => b.ms - a.ms).slice(0, 3)
    .map(({ name, ms }) => `${name} ${ms} ms`)
}

/**
 * @param {{ bare: Array<{ windowShownMs?: number, skewMs?: number, error?: string }>, records: Array<object | null | undefined>, factor: number }} input
 *   `records`: one per launch of Orivon, null for a launch that gave none
 * @returns {{ ok: boolean, message: string, windowShownMs?: number, budgetMs?: number, bareMs?: number, stretch?: { from: string, to: string, ms: number, normalMs: number } }}
 */
export function judge ({ bare, records, factor }) {
  const bareWorked = bare.filter((run) => run.error === undefined)
  if (bare.length === 0 || bareWorked.length < bare.length) return { ok: false, message: `${bare.length - bareWorked.length} of ${bare.length} launches of the bare app gave no time: ${bare.find((run) => run.error !== undefined)?.error ?? 'none ran'}` }
  const skewMs = median(bareWorked.map((run) => run.skewMs ?? 0))
  const marks = records.map((record) => marksOf(record, skewMs))
  const missing = marks.filter((entry) => entry === undefined).length
  if (records.length === 0 || missing > 0) return { ok: false, message: `${missing} of ${records.length} launches of Orivon gave no start-up record up to windowShown` }

  const bareMs = median(bareWorked.map((run) => run.windowShownMs))
  const windowShownMs = median(marks.map((entry) => entry.windowShown))
  const budgetMs = Math.max(BUDGET_FLOOR_MS, Math.round(bareMs * factor))
  const basis = `bare Electron ${bareMs} ms x ${factor.toFixed(1)}${budgetMs === BUDGET_FLOOR_MS ? `, floor ${BUDGET_FLOOR_MS} ms` : ''}`
  const numbers = { windowShownMs, budgetMs, bareMs }
  if (windowShownMs <= budgetMs) return { ok: true, message: `the first window took ${windowShownMs} ms, within the ${budgetMs} ms budget (${basis})`, ...numbers }

  const stretches = STRETCHES.map(({ from, to, share }, at) => {
    const ms = median(marks.map((entry) => entry[to] - (at === 0 ? 0 : entry[STRETCHES[at - 1].to])))
    return { from, to, ms, normalMs: Math.round(budgetMs * NORMAL_OF_BUDGET * share) }
  })
  const stretch = stretches.reduce((worst, next) => (next.ms - next.normalMs > worst.ms - worst.normalMs ? next : worst))
  const hooks = slowestHooks(records)
  const message = `the first window took ${windowShownMs} ms, over the ${budgetMs} ms budget by ${windowShownMs - budgetMs} ms (${basis}): ` +
    `${stretch.ms} ms of it between ${stretch.from} and ${stretch.to}, which normally takes ${stretch.normalMs} ms` +
    (hooks.length === 0 ? '' : `; slowest hooks: ${hooks.join(', ')}`)
  return { ok: false, message, stretch, ...numbers }
}

/**
 * Measures a series and judges it; an over-budget or recordless series is measured once more, and only two failures fail.
 * @template {{ bare: Parameters<typeof judge>[0]['bare'], records: Parameters<typeof judge>[0]['records'] }} S
 * @param {() => Promise<S>} measure
 * @param {number} factor
 */
export async function withinBudget (measure, factor) {
  const attempts = []
  for (let at = 0; at < 2; at++) {
    const series = await measure()
    const judgement = judge({ bare: series.bare, records: series.records, factor })
    attempts.push({ series, judgement })
    if (judgement.ok) break
  }
  return { ok: attempts[attempts.length - 1].judgement.ok, attempts }
}

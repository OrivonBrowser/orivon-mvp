// How long one start of the node took, step by step, said once as one line when the node takes its listener on the API port, where the connection that started it is waiting. Steps run side by side, so each figure is the time during which
// that step was under way, and they add up to more than the total. Whole milliseconds and nothing else: no address, key or path.

export type StartStep = 'secret' | 'router' | 'roots' | 'read' | 'hashed' | 'compiled'

export interface StartTable {
  /** Runs `work` and counts its time under `step`. */
  readonly time: <T>(step: StartStep, work: () => Promise<T>) => Promise<T>
  /** Counts a stretch measured elsewhere under `step`; stretches that overlap count once. */
  readonly spent: (step: StartStep, from: number, to: number) => void
  /** The component is about to run: its store and its listener are what remain. */
  readonly running: () => void
  /** The node has its listener: the line, or undefined when it was already said or the component never ran. */
  readonly listening: () => string | undefined
}

export function startTable (now: () => number = () => performance.now()): StartTable {
  const began = now()
  const spans: Record<StartStep, Array<readonly [number, number]>> = { secret: [], router: [], roots: [], read: [], hashed: [], compiled: [] }
  const total = (step: StartStep): number => {
    let sum = 0
    let reached = 0
    for (const [from, to] of [...spans[step]].sort((a, b) => a[0] - b[0])) {
      sum += Math.max(0, to - Math.max(from, reached))
      reached = Math.max(reached, to)
    }
    return sum
  }
  let ran: number | undefined
  let said = false
  return {
    time: async (step, work) => {
      const from = now()
      try {
        return await work()
      } finally {
        spans[step].push([from, now()])
      }
    },
    spent: (step, from, to) => { spans[step].push([from, to]) },
    running: () => { ran ??= now() },
    listening: () => {
      if (said || ran === undefined) return undefined
      said = true
      const end = now()
      const ms = (value: number): string => String(Math.round(value))
      return `[ipfs-node] started in ${ms(end - began)} ms: secret ${ms(total('secret'))}, router ${ms(total('router'))}, roots ${ms(total('roots'))}, files read ${ms(total('read'))}, hashed ${ms(total('hashed'))}, compiled ${ms(total('compiled'))}, store and listener ${ms(end - ran)}`
    }
  }
}

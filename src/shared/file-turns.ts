// The turns file calls take. A file call has no rate: what holds one back is only how many run at once, on the page's
// side before it is sent and on the browser's side before it runs. Both count the same calls the same way (DESIGN.md).

/**
 * Every file call that shows no dialog: those that name a path, on the app's own files (`fs.*`) or inside a picked
 * folder (`fs.dir*`), and those on an open file handle. `fs.userSelected` is not one: it shows a dialog. Nor is
 * `fs.watchNext`: it waits for a change, however long, and would hold a turn all that time.
 */
export const FILE_CALL_METHODS: ReadonlySet<string> = new Set([
  'fs.readFile', 'fs.writeFile', 'fs.mkdir', 'fs.readdir', 'fs.stat', 'fs.rm', 'fs.rename', 'fs.open',
  'fs.rmdir', 'fs.utimes', 'fs.chmod', 'fs.dirRmdir',
  'fs.dirReaddir', 'fs.dirStat', 'fs.dirMkdir', 'fs.dirRm', 'fs.dirRename', 'fs.dirReadFile', 'fs.dirWriteFile', 'fs.dirOpen', 'fs.dirWatch',
  'fs.read', 'fs.write', 'fs.fstat', 'fs.truncate', 'fs.sync', 'fs.close'
])

/** The calls that move a whole file or list a folder: each can cost the main thread a tenth of a second. */
const LARGE_METHODS: ReadonlySet<string> = new Set([
  'fs.readFile', 'fs.writeFile', 'fs.readdir', 'fs.dirReadFile', 'fs.dirWriteFile', 'fs.dirReaddir'
])

/** How many file calls run at once on the app's own files and open handles: chosen by measurement (ADR-0132). */
export const OWN_AT_ONCE = 8
/** As `OWN_AT_ONCE`, for the calls on picked folders, which take turns apart from the rest. */
export const PICKED_AT_ONCE = 8
/** Of those, how many listings and whole-file reads and writes. */
export const LARGE_AT_ONCE = 2

/** A call waiting for a turn; `take` is null once it has gone. */
interface Waiter { take: (() => void) | null }

/** `atOnce` turns, handed out in the order asked for. A waiter that gave up is left in the queue and passed over. */
interface Turns { running: number, waiting: number, readonly atOnce: number, queue: Waiter[], head: number }

const turns = (atOnce: number): Turns => ({ running: 0, waiting: 0, atOnce, queue: [], head: 0 })

const free = (of: Turns): boolean => of.running < of.atOnce && of.waiting === 0

/** Drops the part of the queue already passed, once it is most of it: an array shifted one at a time costs its length each time. */
function compact (of: Turns): void {
  if (of.waiting === 0) { of.queue = []; of.head = 0 } else if (of.head > 1024 && of.head * 2 > of.queue.length) { of.queue = of.queue.slice(of.head); of.head = 0 }
}

/** Hands a turn on: straight to the oldest waiter, so that a newcomer cannot take it between the two. */
function pass (of: Turns): void {
  // A turn taken past the bound (`enterNow`) is not one to hand on.
  if (of.running > of.atOnce) { of.running -= 1; return }
  while (of.head < of.queue.length) {
    const next = of.queue[of.head++] as Waiter
    const take = next.take
    if (take === null) continue
    next.take = null
    of.waiting -= 1
    compact(of)
    take()
    return
  }
  of.running -= 1
}

/** Resolves holding a turn, or rejects with `gaveUp()` holding none once `abandoned` fires. */
async function waitForTurn (of: Turns, abandoned: AbortSignal | undefined, gaveUp: () => Error): Promise<void> {
  if (abandoned?.aborted === true) throw gaveUp()
  await new Promise<void>((resolve, reject) => {
    const waiter: Waiter = { take: () => { abandoned?.removeEventListener('abort', leave); resolve() } }
    const leave = (): void => {
      waiter.take = null
      of.waiting -= 1
      compact(of)
      reject(gaveUp())
    }
    abandoned?.addEventListener('abort', leave, { once: true })
    of.queue.push(waiter)
    of.waiting += 1
  })
}

export interface FileTurnsOptions {
  readonly ownAtOnce?: number
  readonly pickedAtOnce?: number
  readonly largeAtOnce?: number
}

export interface FileTurns {
  /** Takes what `method` needs when all of it is free, without waiting: what hands it back, or null. */
  tryEnter: (method: string) => (() => void) | null
  /**
   * Takes a large call's large turn at once, past the bound, for a call that cannot wait: what hands it back, and how
   * many large calls of its line are ahead of it. Null where a call of its line is waiting, which it must not overtake.
   */
  enterNow: (method: string) => { leave: () => void, ahead: number } | null
  /** Waits, in the order asked, for what `method` needs; rejects with `gaveUp()` once `abandoned` fires first. */
  enter: (method: string, abandoned?: AbortSignal, gaveUp?: () => Error) => Promise<() => void>
  /** Nothing running or waiting. */
  idle: () => boolean
}

export function createFileTurns ({ ownAtOnce = OWN_AT_ONCE, pickedAtOnce = PICKED_AT_ONCE, largeAtOnce = LARGE_AT_ONCE }: FileTurnsOptions = {}): FileTurns {
  // A picked folder's calls take turns of their own, so that a drive the person picked, and that no longer answers,
  // holds up that folder's calls and never the app's own files.
  const own = { all: turns(ownAtOnce), large: turns(largeAtOnce) }
  const picked = { all: turns(pickedAtOnce), large: turns(largeAtOnce) }

  const wanted = (method: string): Turns[] => {
    const line = method.startsWith('fs.dir') ? picked : own
    return LARGE_METHODS.has(method) ? [line.large, line.all] : [line.all]
  }
  const release = (held: Turns[]): (() => void) => () => { for (const turn of held) pass(turn) }

  return {
    tryEnter (method) {
      const needed = wanted(method)
      if (!needed.every(free)) return null
      for (const turn of needed) turn.running += 1
      return release(needed)
    },
    enterNow (method) {
      const line = method.startsWith('fs.dir') ? picked : own
      if (!LARGE_METHODS.has(method) || line.all.waiting > 0 || line.large.waiting > 0) return null
      const ahead = line.large.running
      line.large.running += 1
      return { leave: release([line.large]), ahead }
    },
    async enter (method, abandoned, gaveUp = () => new Error('gave up waiting for a turn')) {
      const held: Turns[] = []
      try {
        for (const turn of wanted(method)) {
          if (free(turn)) turn.running += 1
          else await waitForTurn(turn, abandoned, gaveUp)
          held.push(turn)
        }
      } catch (error) {
        release(held)()
        throw error
      }
      return release(held)
    },
    idle: () => [own.all, own.large, picked.all, picked.large].every((turn) => turn.running === 0 && turn.waiting === 0)
  }
}

// Where the browser's store of code spaces (`CodePartitions`) says it retired some, so that the integration host, which starts later and apart, can tell the integrations that were handed them
// (`../integration-host/forget-sender.ts`). A tell, or a space handed, before anyone listens is kept (up to `MAX_BUFFERED` of each) and given to the first listener when it listens: the
// listener is set when the standards are installed, after the store exists, and a retirement made before that is still owed to the integrations the ledger of an earlier run says were
// handed the space. No Electron.

/** The most tells, and the most spaces handed, kept while nobody listens: a store that retires more than this before the host starts is not told of the rest. */
export const MAX_BUFFERED = 65_536

/** Whoever listens gets what is told. */
export interface RetiredSpaces {
  readonly tell: (spaces: readonly string[]) => void
  /** Sets who is told; the last listener replaces the earlier one, and the first one is given at once what was told before any listened. */
  readonly listen: (listener: ((spaces: readonly string[]) => void) | undefined) => void
  /** The integration `principal` was handed `space` in a protocol call's partition: it is told when the space is retired, as for a space a code call handed it. */
  readonly hand: (principal: string, space: string) => void
  /** Sets who hears of each space a protocol call handed; the last listener replaces the earlier one, and the first is given at once what was handed before any listened. */
  readonly listenHanded: (listener: ((principal: string, space: string) => void) | undefined) => void
}

export function createRetiredSpaces (): RetiredSpaces {
  let listener: ((spaces: readonly string[]) => void) | undefined
  let handed: ((principal: string, space: string) => void) | undefined
  const early: string[] = []
  const earlyHanded: Array<readonly [string, string]> = []
  return {
    tell: (spaces) => {
      if (spaces.length === 0) return
      if (listener !== undefined) { listener(spaces); return }
      for (const space of spaces) if (early.length < MAX_BUFFERED) early.push(space)
    },
    listen: (next) => {
      listener = next
      if (next === undefined || early.length === 0) return
      next(early.splice(0))
    },
    hand: (principal, space) => {
      if (handed !== undefined) { handed(principal, space); return }
      if (earlyHanded.length < MAX_BUFFERED) earlyHanded.push([principal, space])
    },
    listenHanded: (next) => {
      handed = next
      if (next === undefined) return
      for (const [principal, space] of earlyHanded.splice(0)) next(principal, space)
    }
  }
}

/** The one place the browser's store of code spaces tells of its retirements, and the integration host hears. */
export const retiredSpaces: RetiredSpaces = createRetiredSpaces()

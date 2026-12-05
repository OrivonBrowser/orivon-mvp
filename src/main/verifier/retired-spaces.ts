// Where the browser's store of code spaces (`CodePartitions`) says it retired some, so that the integration host, which starts later and apart, can tell the integrations that were handed them
// (`../integration-host/forget-sender.ts`). A tell with no listener is dropped, never kept: the listener is set when the standards are installed, after the store exists, and the
// stamps the sender holds from an earlier run persist, so a space retired before that is not told to the integrations that were handed it. No Electron.

/** Whoever listens gets what is told. */
export interface RetiredSpaces {
  readonly tell: (spaces: readonly string[]) => void
  /** Sets who is told; the last listener replaces the earlier one. */
  readonly listen: (listener: ((spaces: readonly string[]) => void) | undefined) => void
  /** The integration `principal` was handed `space` in a protocol call's partition: it is told when the space is retired, as for a space a code call handed it. */
  readonly hand: (principal: string, space: string) => void
  /** Sets who hears of each space a protocol call handed; the last listener replaces the earlier one. */
  readonly listenHanded: (listener: ((principal: string, space: string) => void) | undefined) => void
}

export function createRetiredSpaces (): RetiredSpaces {
  let listener: ((spaces: readonly string[]) => void) | undefined
  let handed: ((principal: string, space: string) => void) | undefined
  return {
    tell: (spaces) => { if (spaces.length > 0) listener?.(spaces) },
    listen: (next) => { listener = next },
    hand: (principal, space) => { handed?.(principal, space) },
    listenHanded: (next) => { handed = next }
  }
}

/** The one place the browser's store of code spaces tells of its retirements, and the integration host hears. */
export const retiredSpaces: RetiredSpaces = createRetiredSpaces()

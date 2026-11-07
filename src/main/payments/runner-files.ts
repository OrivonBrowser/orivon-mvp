// What the runner says of the file of payments in progress and the file of Lightning swaps when it cannot use them, or has set them aside.
import type { StoredPayment } from './in-progress-model.js'
import type { InProgressStore } from './in-progress-store.js'
import type { ViewContext } from './payments-view.js'
import type { ProblemSources } from './runner-problems.js'
import type { RunnerDeps } from './runner-types.js'
import { waitingOnSwaps } from './swaps-wait.js'

export type FileView = Omit<ViewContext, 'parked' | 'accounts' | 'waiting' | 'feeWaits' | 'now'>

export type FileProblems = Pick<ProblemSources, 'swapsWait' | 'swapInCopy' | 'unreadable' | 'unreadableSince'>

export interface FileNotes {
  /** The refunds that wait for a swap that is not in the file while a copy of the file that could not be read is kept, by payment id. */
  readonly swapInCopy: Set<string>
  /** Whether the swap a leg is of, missing from the file that reads, may be in a copy of the file: the leg then waits and says so (true); with no copy it is parked, for another ask finds no swap either (false). */
  readonly swapKept: (id: string) => boolean
  /** Takes away the note at this place of the unreadable rows: a record kept, or the file set aside as a whole, which comes after them. */
  readonly dismiss: (at: number, payments: readonly StoredPayment[]) => boolean
  /** The person's choice to set the file of payments (`payments-file`) or of swaps (`swaps-file`) aside. */
  readonly setAside: (id: string) => boolean
  readonly view: (payments: readonly StoredPayment[]) => FileView
  readonly problems: (payments: readonly StoredPayment[]) => FileProblems
}

export function createFileNotes (deps: RunnerDeps, store: InProgressStore, inert: boolean, changed: () => void): FileNotes {
  // A file kept as a copy and gone on without (bytes that are no JSON, or a file the person set aside) is one more thing the panel names until the person dismisses it; the records the file keeps come before it.
  let aside = !inert && store.loaded.whole
  const swapInCopy = new Set<string>()
  const since = deps.now()
  const count = (): number => store.kept() + (aside ? 1 : 0)
  return {
    swapInCopy,
    swapKept (id) {
      if ((deps.swapsFile?.aside().length ?? 0) === 0) { swapInCopy.delete(id); return false }
      if (!swapInCopy.has(id)) { swapInCopy.add(id); changed() }
      return true
    },
    dismiss (at, payments) {
      const kept = store.kept()
      if (at < kept) {
        if (!store.dismissKept(at, payments)) return false
      } else if (at === kept && aside) aside = false
      else return false
      changed()
      return true
    },
    setAside (id) {
      const moved = !inert && (id === 'payments-file' ? store.setAside().ok : id === 'swaps-file' && deps.swapsFile?.setAside?.().ok === true)
      if (moved && id === 'payments-file') aside = true
      if (moved) changed()
      return moved
    },
    view: (payments) => ({
      swapsWait: waitingOnSwaps(payments, deps.swapsFile), swapInCopy, fileBlocked: store.blocked() !== undefined, unreadable: count(), unreadableNames: store.keptNames(), unreadableKinds: store.keptKinds(),
      ...(aside ? { setAside: store.asideName() ?? 'a copy' } : {}), fileCanSetAside: store.canSetAside(), swapsBlocked: deps.swapsFile?.blocked() !== undefined,
      swapsCanSetAside: deps.swapsFile?.canSetAside?.() === true, keptSwaps: deps.swapsFile?.kept() ?? 0, asideSwaps: deps.swapsFile?.aside() ?? []
    }),
    problems: (payments) => ({ swapsWait: waitingOnSwaps(payments, deps.swapsFile), swapInCopy, unreadable: count(), unreadableSince: since })
  }
}

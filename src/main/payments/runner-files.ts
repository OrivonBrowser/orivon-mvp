// What the runner says of the file of payments in progress when it cannot use it, or has set it aside.
import type { StoredPayment } from './in-progress-model.js'
import type { InProgressStore } from './in-progress-store.js'
import type { ViewContext } from './payments-view.js'
import type { ProblemSources } from './runner-problems.js'
import type { RunnerDeps } from './runner-types.js'

export type FileView = Omit<ViewContext, 'parked' | 'accounts' | 'waiting' | 'feeWaits' | 'now'>

export type FileProblems = Pick<ProblemSources, 'unreadable' | 'unreadableSince'>

export interface FileNotes {
  /** Takes away the note at this place of the unreadable rows: a record kept, or the file set aside as a whole, which comes after them. */
  readonly dismiss: (at: number, payments: readonly StoredPayment[]) => boolean
  /** The person's choice to set the file of payments (`payments-file`) aside. */
  readonly setAside: (id: string) => boolean
  readonly view: () => FileView
  readonly problems: () => FileProblems
}

export function createFileNotes (deps: RunnerDeps, store: InProgressStore, inert: boolean, changed: () => void): FileNotes {
  // A file kept as a copy and gone on without (bytes that are no JSON, or a file the person set aside) is one more thing the panel names until the person dismisses it; the records the file keeps come before it.
  let aside = !inert && store.loaded.whole
  const since = deps.now()
  const count = (): number => store.kept() + (aside ? 1 : 0)
  return {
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
      const moved = !inert && id === 'payments-file' && store.setAside().ok
      if (moved) { aside = true; changed() }
      return moved
    },
    view: () => ({
      fileBlocked: store.blocked() !== undefined, unreadable: count(), unreadableNames: store.keptNames(), unreadableKinds: store.keptKinds(),
      ...(aside ? { setAside: store.asideName() ?? 'a copy' } : {}), fileCanSetAside: store.canSetAside()
    }),
    problems: () => ({ unreadable: count(), unreadableSince: since })
  }
}

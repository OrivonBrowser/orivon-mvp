// What the automatic update is given and what it offers: the two interfaces of ./auto-update.ts. Types only.
import type { NewProblem } from '../diagnostics/problem-notes.js'
import type { PackageFile, ReleaseReader, UpdateInstaller } from './auto-update-types.js'
import type { AutoSaved } from './auto-update-state.js'
import type { AutoView, HandedReason } from './auto-update-view.js'
import type { PlaceResult } from './update-notice.js'

/** `yes` and `no` are what the person chose on a question that was on screen; `unseen` closed before it was drawn. */
export type GithubAnswer = 'yes' | 'no' | 'unseen'

export interface AutoUpdateDeps<Place> {
  readonly currentVersion: string
  readonly now: () => number
  readonly reader: ReleaseReader
  readonly installer: UpdateInstaller
  /** The bytes needed when the disk that holds `dir` has less than fetching `file` and making it ready take. */
  readonly shortOfSpace: (dir: string, file: PackageFile) => Promise<number | undefined>
  /** `updates.check` and `updates.install` are on and this is no private session. */
  readonly enabled: () => boolean
  readonly githubAllowed: () => boolean
  readonly allowGithub: () => void
  readonly read: () => Promise<AutoSaved>
  readonly write: (saved: AutoSaved) => Promise<void>
  /** Where to ask. A kiosk has no place. */
  readonly place: () => PlaceResult<Place>
  readonly ask: (place: Place, version: string) => Promise<GithubAnswer>
  readonly log: (line: string) => void
  readonly noteProblem?: (problem: NewProblem) => string | undefined
}

export interface AutoUpdate {
  /** The running version. */
  readonly current: string
  /** A pass that reads the name and GitHub whatever was read last: the person asked. */
  readonly lookNow: () => Promise<void>
  /** One pass. A call during a pass makes another follow it. Never rejects. */
  readonly run: () => Promise<void>
  /** Asks the question that is waiting for a window in use, if any. Never rejects. */
  readonly tryAsk: () => Promise<void>
  /** A press: asks about GitHub again, though the person answered for this version. Does nothing unless the version could not be fetched. Never rejects. */
  readonly askGithubAgain: () => Promise<void>
  /** The person switched the update off: stops the download and forgets what was made ready. Never rejects. */
  readonly switchedOff: () => Promise<void>
  /** Stops a download; what it has stays on disk. */
  readonly stop: () => void
  readonly restartNow: () => void
  /** Whether another process of this install is open, read at each call: a restart would then install nothing. */
  readonly othersOpen: () => boolean
  readonly view: () => AutoView
  /** `view`, once it is known whether this copy can replace itself. */
  readonly describe: () => Promise<AutoView>
  /** Whether the automatic update is at work on `tag`, so nobody is asked to download it. */
  readonly holds: (tag: string) => Promise<boolean>
  /** As `holds`, from what is known now: true while that is not yet known. */
  readonly holdsNow: (tag: string) => boolean
  /** What the download question says of why `tag` is the person's to install, when there is something to say. */
  readonly handedReason: (tag: string) => HandedReason | undefined
  readonly onChange: (listener: () => void) => () => void
}

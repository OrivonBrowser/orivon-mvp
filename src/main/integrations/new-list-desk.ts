// What the Integrations page may do about a registry file this build cannot use, held in main for the run: the first press of "Start with a new list" that the
// second must follow, the files already moved aside and the files Orivon has no copy of. The page only draws it and asks.
import { join } from 'node:path'
import { blockedItem, noteSetAside } from './blocked-lists.js'
import type { BlockedFile, BlockedItem } from './blocked-lists.js'
import { setAsideFilesIn, setAsideList } from './set-aside-list.js'
import type { SetAsideFile, SetAsideResult } from './set-aside-list.js'
import { INTEGRATIONS_DIR, noCopyCause } from './stored-file.js'
import type { NoCopyCause } from './stored-file.js'

/** How long the first press waits for the second: a person reads what a new list costs before pressing again. */
export const ARM_WINDOW_MS = 60_000

/** How soon after the first press the second counts: a double press comes before the page has drawn what a new list costs, so a person has not read it. */
export const ARM_MIN_MS = 500

export type NewListResult = SetAsideResult | { readonly ok: false, readonly reason: 'not-armed', readonly detail: string }

export class NewListDesk {
  readonly #folder: string
  readonly #userData: string
  /** The name each file was moved to in this run. */
  readonly #moved = new Map<BlockedFile, string>()
  /** Why Orivon found it had no copy of a file when it tried to move it. */
  readonly #cannotCopy = new Map<BlockedFile, NoCopyCause>()
  /** The copy found for each file set aside, so its bytes are compared once. */
  readonly #copies = new Map<string, string | null>()
  #armed: { readonly file: BlockedFile, readonly at: number } | undefined

  constructor (userData: string) {
    this.#userData = userData
    this.#folder = join(userData, INTEGRATIONS_DIR)
  }

  /** The card of `file`: the new list, or the way out by hand when Orivon has no copy of it to keep. */
  item (file: BlockedFile): BlockedItem {
    return blockedItem(file, this.#moved.get(file), this.#cannotCopy.get(file) ?? noCopyCause(join(this.#folder, file)))
  }

  /** Where `file` is now: under its new name once it was moved. */
  pathOf (file: BlockedFile): string {
    return join(this.#folder, this.#moved.get(file) ?? file)
  }

  /** The first press: what a new list costs is shown, and the second press within `ARM_WINDOW_MS` does it. False when there is nothing to confirm: the file was moved, or cannot be copied. */
  arm (file: BlockedFile, at: number): boolean {
    this.#armed = undefined
    if (this.#moved.has(file) || this.item(file).confirm === undefined) return false
    this.#armed = { file, at }
    return true
  }

  /** Cancel: the second press that follows is not one. */
  disarm (): void {
    this.#armed = undefined
  }

  /** The second press. A press no first press preceded, one that came too late, and one that came before a person could have read the cost (`ARM_MIN_MS`) move nothing and use the first press up. A file already moved answers the name it was moved to. */
  start (file: BlockedFile, at: number): NewListResult {
    const armed = this.#armed
    this.#armed = undefined
    const earlier = this.#moved.get(file)
    if (earlier !== undefined) return { ok: true, movedTo: earlier }
    if (armed?.file !== file || at - armed.at > ARM_WINDOW_MS || at - armed.at < ARM_MIN_MS) return { ok: false, reason: 'not-armed', detail: 'Press "Start with a new list…" first, read what it does, and then confirm.' }
    const done = setAsideList(this.#userData, file, at)
    noteSetAside(file, done)
    if (done.ok) this.#moved.set(file, done.movedTo)
    else if (done.reason === 'no-copy') this.#cannotCopy.set(file, done.cause)
    return done
  }

  /** The files set aside in the profile folder, by this run or an earlier start, each with its copy. */
  asideFiles (): SetAsideFile[] {
    return setAsideFilesIn(this.#userData, this.#copies)
  }

  /** Where the set-aside file `name` is, when it is one the folder holds. */
  asidePath (name: string): string | undefined {
    return this.asideFiles().some((each) => each.name === name) ? join(this.#folder, name) : undefined
  }
}

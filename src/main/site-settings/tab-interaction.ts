// When the person last clicked or pressed a key in each tab, and whether that
// input has already been spent on a window. Only input the browser process
// sees counts: a script's `dispatchEvent` never reaches it. Keyed weakly by
// the tab's webContents. No `electron` import: a tab is used only through `on`.

/** The two events of a tab's webContents this reads, typed as Electron emits them. */
export interface InputTab {
  on: ((event: 'input-event', listener: (event: unknown, input: { type: string }) => void) => unknown) &
  ((event: 'did-navigate', listener: () => void) => unknown)
}

export interface Interaction {
  readonly at: number | null
  readonly consumed: boolean
}

/** Input the person has to make on purpose; pointer movement, scrolling and key release are not. */
export const DELIBERATE_INPUT: ReadonlySet<string> = new Set(['mouseDown', 'pointerDown', 'touchStart', 'rawKeyDown', 'keyDown'])

/** `spender` is who spent the input, so a spend is given back by its own hand alone. */
interface Mark { at: number | null, consumed: boolean, spender: object | undefined }

export class TabInteraction<T extends InputTab & object> {
  private readonly marks = new WeakMap<T, Mark>()

  constructor (private readonly clock: () => number = Date.now) {}

  /** Starts listening to `tab`; calling it again does nothing. */
  watch (tab: T): void {
    if (this.marks.has(tab)) return
    const mark: Mark = { at: null, consumed: false, spender: undefined }
    this.marks.set(tab, mark)
    tab.on('input-event', (_event, input) => {
      if (!DELIBERATE_INPUT.has(input.type)) return
      mark.at = this.clock()
      mark.consumed = false
      mark.spender = undefined
    })
    // Input belongs to the document it was made on: a page reached by a click cannot spend the click that led to it.
    tab.on('did-navigate', () => {
      mark.at = null
      mark.consumed = false
      mark.spender = undefined
    })
  }

  read (tab: T): Interaction {
    const mark = this.marks.get(tab)
    return mark === undefined ? { at: null, consumed: false } : { at: mark.at, consumed: mark.consumed }
  }

  /**
   * The last input opened a window: the next open needs a new one. Returns what gives the input back, for a spend that led to nothing; it does so only
   * for the click it spent, and only while nothing has spent or replaced that click since.
   */
  consume (tab: T): () => void {
    const mark = this.marks.get(tab)
    if (mark === undefined || mark.consumed) return () => {}
    const spender = {}
    mark.consumed = true
    mark.spender = spender
    return () => {
      if (mark.spender !== spender) return
      mark.consumed = false
      mark.spender = undefined
    }
  }
}

// When the person last clicked or pressed a key in each tab, and whether that
// input has already been spent on a window. Only input the browser process
// sees counts: a script's `dispatchEvent` never reaches it. Keyed weakly by
// the tab's webContents. No `electron` import: a tab is used only through `on`.

/** What this reads of an input event of a tab's webContents: a key event names its key (`Escape`, `a`, `Shift`) and the modifiers held, though Electron's typings leave the key out. */
export interface PressInput {
  readonly type: string
  readonly key?: string
  readonly modifiers?: readonly string[]
}

/** The two events of a tab's webContents this reads, typed as Electron emits them. */
export interface InputTab {
  on: ((event: 'input-event', listener: (event: unknown, input: PressInput) => void) => unknown) &
  ((event: 'did-navigate', listener: () => void) => unknown)
}

export interface Interaction {
  readonly at: number | null
  readonly consumed: boolean
}

/**
 * Input the person has to make on purpose; pointer movement, scrolling and key release are not. A touch or a pen counts when it is lifted, as in
 * Chromium: one that turns into a scroll has not pressed anything, and a touch that has only started is not yet a press. A key counts through
 * `isDeliberate`, which leaves out the keys that are not one.
 */
export const DELIBERATE_INPUT: ReadonlySet<string> = new Set(['mouseDown', 'pointerUp', 'touchEnd', 'rawKeyDown', 'keyDown'])

/** Keys that press nothing: they only hold a modifier, or the browser takes them for its own (the function keys: reload, full screen, tools). */
const NOT_A_PRESS = /^(?:escape|esc|control|ctrl|shift|alt|altgraph|meta|command|cmd|super|os|hyper|fn|fnlock|capslock|numlock|scrolllock|f(?:[1-9]|1\d|2[0-4]))$/i
/** A key held with one of these is a shortcut of the browser or the system, never a press at the page. */
const SHORTCUT_MODIFIERS = new Set(['control', 'ctrl', 'alt', 'meta', 'command', 'cmd'])
const KEY_DOWN = new Set(['rawKeyDown', 'keyDown'])

/** Whether `input` is the person's own press at the page: a click, a lifted touch, or a key that is no Escape, no modifier alone, no function key and no shortcut. */
export function isDeliberate (input: PressInput): boolean {
  if (!DELIBERATE_INPUT.has(input.type)) return false
  if (!KEY_DOWN.has(input.type)) return true
  if (input.key !== undefined && NOT_A_PRESS.test(input.key)) return false
  return !(input.modifiers ?? []).some((modifier) => SHORTCUT_MODIFIERS.has(modifier.toLowerCase()))
}

/** One press. `spender` is who spent it, so a spend is given back by its own hand alone. */
interface Press { readonly at: number, spender: object | undefined }
/** `page` stands for the document on show, replaced as another commits. */
interface Mark { press: Press | undefined, page: object }

export class TabInteraction<T extends InputTab & object> {
  private readonly marks = new WeakMap<T, Mark>()

  constructor (private readonly clock: () => number = Date.now) {}

  /** Starts listening to `tab`; calling it again does nothing. */
  watch (tab: T): void {
    if (this.marks.has(tab)) return
    const mark: Mark = { press: undefined, page: {} }
    this.marks.set(tab, mark)
    tab.on('input-event', (_event, input) => {
      if (isDeliberate(input)) mark.press = { at: this.clock(), spender: undefined }
    })
    // Input belongs to the document it was made on: a page reached by a click cannot spend the click that led to it.
    tab.on('did-navigate', () => {
      mark.press = undefined
      mark.page = {}
    })
  }

  read (tab: T): Interaction {
    const press = this.marks.get(tab)?.press
    return { at: press?.at ?? null, consumed: press?.spender !== undefined }
  }

  /**
   * The last input opened a window: the next open needs a new one. Returns what gives the input back, for a spend that led to nothing; it does so only
   * for the click it spent, and only while nothing has spent or replaced that click since.
   */
  consume (tab: T): () => void {
    return this.hold(tab)() ?? (() => {})
  }

  /**
   * The last input, to be spent later: what it answers spends that very input and returns what gives it back, or undefined when something spent it
   * meanwhile or another document committed, so that two readers of one click never both have it. A click made since is left alone.
   */
  hold (tab: T): () => (() => void) | undefined {
    const mark = this.marks.get(tab)
    const { press, page } = mark ?? {}
    return () => {
      if (press === undefined || press.spender !== undefined || mark?.page !== page) return undefined
      const spender = {}
      press.spender = spender
      return () => { if (press.spender === spender) press.spender = undefined }
    }
  }
}
